// GET /api/services and POST /api/services/{name}/start|stop through Fastify
// `inject`, with a fake bus and the fake or a recording cluster adapter
// (docs/design/control-panel.md > Test seams: Server).
import { afterEach, describe, expect, it } from 'vitest';
import { ServiceStatus_State } from '@albertoriorda95/trajectory-proto';
import { FakeCluster } from '../src/adapters/fake-cluster.ts';
import type { ClusterAdapter } from '../src/application/ports.ts';
import { createServer, type Server } from '../src/server.ts';
import { FakeBus, ManualClock, RecordingCluster, heartbeat } from './fakes.ts';

const NAMES = ['api', 'propagator', 'store', 'ros2-publisher', 'viz-web', 'control-web', 'postgres', 'nats'];

interface Row {
  name: string;
  controllable: boolean;
  replicas: { ready: number; desired: number } | null;
  state: string;
  detail: string | null;
  version: string | null;
  config_version: number | null;
  last_heartbeat_at: string | null;
  instances: {
    instance: string;
    state: string;
    detail: string;
    version: string;
    config_version: number;
    sent_at: string | null;
  }[];
}
interface Status {
  bus: string;
  adapter: string;
  adapter_error: string | null;
  services: Row[];
}

let server: Server | undefined;
let bus: FakeBus;
let clock: ManualClock;

function start(cluster: ClusterAdapter = new FakeCluster(), withBus = true): Server {
  bus = new FakeBus();
  clock = new ManualClock();
  server = createServer({
    createBus: () => (withBus ? bus : undefined),
    createCluster: () => cluster,
    version: '0.0.0-test',
    instance: 'cw-1',
    clock: clock.read,
    // no timer in these tests: the heartbeat has its own tests
    heartbeatIntervalMs: 3_600_000,
  });
  return server;
}

async function status(): Promise<Status> {
  const res = await server!.app.inject({ method: 'GET', url: '/api/services' });
  expect(res.statusCode).toBe(200);
  return res.json() as Status;
}

function rowOf(s: Status, name: string): Row {
  const row = s.services.find((r) => r.name === name);
  if (row === undefined) throw new Error(`no row ${name}`);
  return row;
}

afterEach(async () => {
  await server?.close();
  server = undefined;
});

describe('GET /api/services', () => {
  it('lists the eight services in order, with the fake adapter and nothing heard yet', async () => {
    start();
    const s = await status();

    expect(s.bus).toBe('connected');
    expect(s.adapter).toBe('fake');
    expect(s.adapter_error).toBeNull();
    expect(s.services.map((r) => r.name)).toEqual(NAMES);
    expect(s.services.filter((r) => r.controllable).map((r) => r.name)).toEqual([
      'api',
      'propagator',
      'store',
      'ros2-publisher',
      'viz-web',
    ]);
    expect(rowOf(s, 'api')).toEqual({
      name: 'api',
      controllable: true,
      replicas: { ready: 1, desired: 1 },
      state: 'unknown',
      detail: null,
      version: null,
      config_version: null,
      last_heartbeat_at: null,
      instances: [],
    });
    expect(rowOf(s, 'postgres')).toMatchObject({ state: 'not_monitored', replicas: { ready: 1, desired: 1 } });
    expect(rowOf(s, 'nats')).toMatchObject({ state: 'ok', detail: 'connected', controllable: false });
  });

  it('shows the latest heartbeat of an instance', async () => {
    start();
    await bus.deliver(
      'status.propagator',
      heartbeat('propagator', { detail: 'all good', version: '2.1.0', configVersion: 3n }),
    );
    clock.advance(2000);
    const row = rowOf(await status(), 'propagator');

    expect(row).toMatchObject({
      state: 'ok',
      detail: 'all good',
      version: '2.1.0',
      config_version: 3,
      last_heartbeat_at: '2026-11-28T10:00:00.000Z',
    });
    expect(row.instances).toEqual([
      {
        instance: 'pod-1',
        state: 'ok',
        detail: 'all good',
        version: '2.1.0',
        config_version: 3,
        sent_at: '2026-11-28T10:00:00.000Z',
      },
    ]);
  });

  it('takes the worst state among the instances (down > degraded > ok) and its details', async () => {
    start();
    await bus.deliver('status.store', heartbeat('store', { instance: 'a', state: ServiceStatus_State.OK }));
    await bus.deliver(
      'status.store',
      heartbeat('store', { instance: 'b', state: ServiceStatus_State.DEGRADED, detail: 'slow db', version: '9' }),
    );
    let row = rowOf(await status(), 'store');
    expect(row.state).toBe('degraded');
    expect(row.detail).toBe('slow db');
    expect(row.version).toBe('9');

    await bus.deliver('status.store', heartbeat('store', { instance: 'c', state: ServiceStatus_State.DOWN, detail: 'no db' }));
    row = rowOf(await status(), 'store');
    expect(row.state).toBe('down');
    expect(row.detail).toBe('no db');
    expect(row.instances.map((i) => i.instance)).toEqual(['a', 'b', 'c']);
  });

  it('keeps only the latest heartbeat of each instance', async () => {
    start();
    await bus.deliver('status.api', heartbeat('api', { state: ServiceStatus_State.DOWN }));
    await bus.deliver('status.api', heartbeat('api', { state: ServiceStatus_State.OK }));
    const row = rowOf(await status(), 'api');
    expect(row.state).toBe('ok');
    expect(row.instances).toHaveLength(1);
  });

  it('forgets an instance 15 s after its latest heartbeat: unknown, with the age still there', async () => {
    start();
    await bus.deliver('status.viz-web', heartbeat('viz-web', { instance: 'old', state: ServiceStatus_State.DOWN }));
    clock.advance(10_000);
    await bus.deliver('status.viz-web', heartbeat('viz-web', { instance: 'new' }));
    clock.advance(4999);
    expect(rowOf(await status(), 'viz-web').state).toBe('down');

    // `old` is now 15 s old: only `new` counts
    clock.advance(1);
    let row = rowOf(await status(), 'viz-web');
    expect(row.state).toBe('ok');
    expect(row.instances.map((i) => i.instance)).toEqual(['new']);

    clock.advance(10_000);
    row = rowOf(await status(), 'viz-web');
    expect(row).toMatchObject({ state: 'unknown', detail: null, instances: [] });
    expect(row.last_heartbeat_at).toBe('2026-11-28T10:00:10.000Z');
  });

  it('shows every heartbeat state unknown and nats down while the bus is disconnected', async () => {
    start();
    await bus.deliver('status.api', heartbeat('api'));
    bus.connected = false;
    const s = await status();

    expect(s.bus).toBe('disconnected');
    expect(rowOf(s, 'api')).toMatchObject({ state: 'unknown', instances: [], replicas: { ready: 1, desired: 1 } });
    expect(rowOf(s, 'nats')).toMatchObject({ state: 'down', detail: 'disconnected' });
    expect(rowOf(s, 'postgres').state).toBe('not_monitored');
  });

  it('answers without NATS configured: disconnected, every heartbeat state unknown', async () => {
    start(new FakeCluster(), false);
    const s = await status();
    expect(s.bus).toBe('disconnected');
    expect(s.services.filter((r) => r.state === 'unknown')).toHaveLength(6);
  });

  it('still answers with the heartbeats, null replicas and an adapter_error when the adapter fails', async () => {
    const cluster = new RecordingCluster({ api: { ready: 1, desired: 1 } });
    cluster.fail = 'kubectl timed out after 5 s';
    start(cluster);
    await bus.deliver('status.api', heartbeat('api'));
    const s = await status();

    expect(s.adapter).toBe('kubernetes');
    expect(s.adapter_error).toBe('kubectl timed out after 5 s');
    expect(s.services.every((r) => r.replicas === null)).toBe(true);
    expect(rowOf(s, 'api').state).toBe('ok');
  });

  it('shows null replicas for a service the cluster does not have', async () => {
    start(new RecordingCluster({ api: { ready: 0, desired: 1 } }));
    const s = await status();
    expect(rowOf(s, 'api').replicas).toEqual({ ready: 0, desired: 1 });
    expect(rowOf(s, 'store').replicas).toBeNull();
    expect(s.adapter_error).toBeNull();
  });

  it('ignores, logs and reports a heartbeat that does not decode or does not fit its subject', async () => {
    start();
    await bus.deliver('status.api', new Uint8Array([0xff, 0xff, 0xff]));
    await bus.deliver('status.api', heartbeat('store'));
    await bus.deliver('status.api', heartbeat('api', { instance: '' }));
    await bus.deliver('status.api', heartbeat('api', { state: ServiceStatus_State.UNSPECIFIED }));
    await bus.deliver('status.nope', heartbeat('nope'));

    expect(rowOf(await status(), 'api').state).toBe('unknown');
    expect(bus.errors.map((e) => e.subject)).toEqual([
      'status.api',
      'status.api',
      'status.api',
      'status.api',
      'status.nope',
    ]);
    expect(bus.errors.every((e) => e.service === 'control-web' && e.launchId === '')).toBe(true);
    expect(bus.errors[0]?.message).toMatch(/does not decode/);
    expect(bus.errors[1]?.message).toMatch(/does not match/);
    expect(bus.errors[2]?.message).toMatch(/no instance/);
    expect(bus.errors[3]?.message).toMatch(/no valid state/);
    expect(bus.errors[4]?.message).toMatch(/unknown status subject/);
  });

  it('does not fail when the pipeline error cannot go out', async () => {
    start();
    bus.failPublish = true;
    await expect(bus.deliver('status.api', new Uint8Array([0xff]))).resolves.toBeUndefined();
  });
});

describe('POST /api/services/{name}/start and /stop', () => {
  it('stops and starts a service with the fake adapter: 0/0 at the next read, then 1/1', async () => {
    start();
    const res = await server!.app.inject({ method: 'POST', url: '/api/services/propagator/stop' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ name: 'propagator', replicas: { ready: 0, desired: 0 } });
    expect(rowOf(await status(), 'propagator').replicas).toEqual({ ready: 0, desired: 0 });

    const started = await server!.app.inject({ method: 'POST', url: '/api/services/propagator/start' });
    expect(started.statusCode).toBe(200);
    expect(started.json()).toEqual({ name: 'propagator', replicas: { ready: 1, desired: 1 } });
  });

  it('scales the deployment to 0 and 1, and does nothing when it is already there', async () => {
    const cluster = new RecordingCluster({ store: { ready: 1, desired: 1 } });
    start(cluster);

    expect((await server!.app.inject({ method: 'POST', url: '/api/services/store/start' })).statusCode).toBe(200);
    expect(cluster.scales).toEqual([]);

    const res = await server!.app.inject({ method: 'POST', url: '/api/services/store/stop' });
    expect(res.statusCode).toBe(200);
    // the pod is still terminating: ready 1, desired 0
    expect(res.json()).toEqual({ name: 'store', replicas: { ready: 1, desired: 0 } });
    expect(cluster.scales).toEqual([{ name: 'store', replicas: 0 }]);

    await server!.app.inject({ method: 'POST', url: '/api/services/store/stop' });
    expect(cluster.scales).toHaveLength(1);
  });

  it('starts a service at the default-replicas annotation of its deployment, and stops it at 0', async () => {
    const cluster = new RecordingCluster({
      propagator: { ready: 0, desired: 0, defaultReplicasAnnotation: '2' },
      store: { ready: 2, desired: 2, defaultReplicasAnnotation: '2' },
    });
    start(cluster);

    const started = await server!.app.inject({ method: 'POST', url: '/api/services/propagator/start' });
    expect(started.statusCode).toBe(200);
    expect(started.json()).toEqual({ name: 'propagator', replicas: { ready: 0, desired: 2 } });
    // already at its default: nothing changes
    await server!.app.inject({ method: 'POST', url: '/api/services/store/start' });
    await server!.app.inject({ method: 'POST', url: '/api/services/store/stop' });

    expect(cluster.scales).toEqual([
      { name: 'propagator', replicas: 2 },
      { name: 'store', replicas: 0 },
    ]);
  });

  it.each(['0', '-2', '1.5', 'two', '', '101'])(
    'starts a service at 1 when the annotation is invalid (%j)',
    async (annotation) => {
      const cluster = new RecordingCluster({ api: { ready: 0, desired: 0, defaultReplicasAnnotation: annotation } });
      start(cluster);
      const res = await server!.app.inject({ method: 'POST', url: '/api/services/api/start' });
      expect(res.statusCode).toBe(200);
      expect(cluster.scales).toEqual([{ name: 'api', replicas: 1 }]);
    },
  );

  it.each(['control-web', 'postgres', 'nats'])('answers 409 for the read-only %s', async (name) => {
    const cluster = new RecordingCluster();
    start(cluster);
    for (const action of ['start', 'stop']) {
      const res = await server!.app.inject({ method: 'POST', url: `/api/services/${name}/${action}` });
      expect(res.statusCode).toBe(409);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(res.json()).toEqual({
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        detail: `${name} is read-only: it cannot be started or stopped`,
      });
    }
    expect(cluster.scales).toEqual([]);
  });

  it('answers 404 with a problem body for an unknown service', async () => {
    start();
    const res = await server!.app.inject({ method: 'POST', url: '/api/services/coredns/stop' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.json()).toMatchObject({ status: 404, title: 'Not Found', detail: 'no service named "coredns"' });
  });

  it('answers 502 with a problem body when the adapter fails', async () => {
    const cluster = new RecordingCluster({ api: { ready: 1, desired: 1 } });
    cluster.fail = 'kubectl scale exited with code 1';
    start(cluster);
    const res = await server!.app.inject({ method: 'POST', url: '/api/services/api/stop' });

    expect(res.statusCode).toBe(502);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.json()).toEqual({
      type: 'about:blank',
      title: 'Bad Gateway',
      status: 502,
      detail: 'the cluster adapter failed: kubectl scale exited with code 1',
    });
  });

  it('answers 502 for an adapter that throws something unexpected, without its message', async () => {
    const cluster: ClusterAdapter = {
      kind: 'kubernetes',
      listReplicas: async () => {
        throw new Error('secret internals');
      },
      scale: async () => {},
    };
    start(cluster);
    const res = await server!.app.inject({ method: 'POST', url: '/api/services/api/start' });
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain('secret internals');
  });

  it('answers 403 to a page of another site and scales nothing (no CSRF)', async () => {
    const cluster = new RecordingCluster({ api: { ready: 1, desired: 1 } });
    start(cluster);
    for (const origin of ['https://evil.example', 'null']) {
      const res = await server!.app.inject({
        method: 'POST',
        url: '/api/services/api/stop',
        headers: { origin, host: 'localhost:3002' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(res.json()).toMatchObject({ status: 403, detail: 'cross-site requests are refused' });
    }
    expect(cluster.scales).toEqual([]);

    const same = await server!.app.inject({
      method: 'POST',
      url: '/api/services/api/stop',
      headers: { origin: 'http://localhost:3002', host: 'localhost:3002' },
    });
    expect(same.statusCode).toBe(200);
    expect(cluster.scales).toEqual([{ name: 'api', replicas: 0 }]);
    // a GET from another site is harmless: it changes nothing
    const read = await server!.app.inject({
      method: 'GET',
      url: '/api/services',
      headers: { origin: 'https://evil.example', host: 'localhost:3002' },
    });
    expect(read.statusCode).toBe(200);
  });

  it('answers 404 with a problem body for GET on the start route', async () => {
    start();
    const res = await server!.app.inject({ method: 'GET', url: '/api/services/api/start' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
  });
});
