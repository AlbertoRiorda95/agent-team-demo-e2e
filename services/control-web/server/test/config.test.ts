// GET and PUT /api/config/{service} through Fastify `inject`, with a fake bus
// holding an in-memory CONFIG stream and a scripted service answering the
// ConfigSet (docs/design/control-panel.md > Test seams: Server).
import { createDecipheriv, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import {
  ConfigAppliedSchema,
  ConfigSetSchema,
  type ConfigApplied,
  type ConfigSet,
} from '@albertoriorda95/trajectory-proto';
import { AesGcmSealer } from '../src/adapters/aes-gcm-sealer.ts';
import { FakeCluster } from '../src/adapters/fake-cluster.ts';
import { createServer, type Server } from '../src/server.ts';
import { FakeBus } from './fakes.ts';

const KEY = randomBytes(32);
const APPLIED_AT = new Date('2026-11-28T10:00:00Z');

let server: Server | undefined;
let bus: FakeBus;
let logs: string[];

function start(options: { withBus?: boolean; sealer?: boolean; timeoutMs?: number } = {}): Server {
  bus = new FakeBus();
  logs = [];
  server = createServer({
    createBus: () => (options.withBus === false ? undefined : bus),
    createCluster: () => new FakeCluster(),
    version: '0.0.0-test',
    instance: 'cw-1',
    heartbeatIntervalMs: 3_600_000,
    sealer: options.sealer === false ? undefined : new AesGcmSealer(KEY),
    configTimeoutMs: options.timeoutMs ?? 200,
    // every log line, to check that no secret is in them
    logger: { level: 'trace', stream: { write: (line: string) => void logs.push(line) } },
  });
  return server;
}

afterEach(async () => {
  await server?.close();
  server = undefined;
});

type Payload = ConfigApplied['payload'];

function propagatorPayload(propagationTimeS: number, sampleStepS: number): Payload {
  return { case: 'propagator', value: { propagationTimeS, sampleStepS } } as Payload;
}

function applied(service: string, fields: Partial<Omit<ConfigApplied, 'payload'>> & { payload: Payload }): Uint8Array {
  return toBinary(
    ConfigAppliedSchema,
    create(ConfigAppliedSchema, {
      service,
      instance: 'pod-1',
      configVersion: 0n,
      ok: true,
      error: '',
      appliedAt: timestampFromDate(APPLIED_AT),
      ...fields,
    }),
  );
}

/** A service that applies every set (or refuses it with `refuse`), answering like propagator and store. */
function scriptService(options: { refuse?: string; silent?: boolean } = {}): ConfigSet[] {
  const received: ConfigSet[] = [];
  let inForceVersion = 0n;
  bus.onSet = (subject, data) => {
    const set = fromBinary(ConfigSetSchema, data);
    received.push(set);
    if (options.silent) return;
    const service = subject.split('.')[1]!;
    const ok = options.refuse === undefined;
    if (ok) inForceVersion = set.configVersion;
    // a refusal carries the version still in force
    const answer = applied(service, {
      configVersion: inForceVersion,
      ok,
      error: options.refuse ?? '',
      // write-only: a ConfigApplied never carries the sealed credentials
      payload:
        set.payload.case === 'store'
          ? ({ case: 'store', value: { ...set.payload.value, dbCredentialsSealed: new Uint8Array() } } as Payload)
          : (set.payload as Payload),
    });
    queueMicrotask(() => bus.deliverApplied(`config.${service}.applied`, answer));
  };
  return received;
}

async function get(service: string) {
  return server!.app.inject({ method: 'GET', url: `/api/config/${service}` });
}

async function put(service: string, values: unknown) {
  return server!.app.inject({ method: 'PUT', url: `/api/config/${service}`, payload: { values } });
}

function open(sealed: Uint8Array): { user: string; password: string } {
  const bytes = Buffer.from(sealed);
  const decipher = createDecipheriv('aes-256-gcm', KEY, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from('trajectory.v1.StoreConfig'));
  decipher.setAuthTag(bytes.subarray(bytes.length - 16));
  const plain = Buffer.concat([decipher.update(bytes.subarray(12, bytes.length - 16)), decipher.final()]);
  return JSON.parse(plain.toString('utf8')) as { user: string; password: string };
}

describe('GET /api/config/{service}', () => {
  it('shows the defaults and nothing in force when the service never answered', async () => {
    start();
    const res = await get('propagator');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      service: 'propagator',
      in_force: null,
      latest_set: null,
      instances: [],
      defaults: { propagation_time_s: 60, sample_step_s: 0.01 },
    });
    expect((await get('store')).json().defaults).toEqual({ table_prefix: '' });
    expect((await get('ros2-publisher')).json().defaults).toEqual({
      domain_id: null,
      static_peers: [],
      trajectory_topic: '/trajectory',
    });
  });

  it('shows the config in force from the latest ConfigApplied on the stream', async () => {
    start();
    bus.store(
      'config.propagator.applied',
      applied('propagator', {
        instance: 'prop-0',
        configVersion: 4n,
        payload: { case: 'propagator', value: { propagationTimeS: 120, sampleStepS: 0.05 } } as Payload,
      }),
    );
    const body = (await get('propagator')).json();
    expect(body.in_force).toEqual({
      config_version: 4,
      applied_at: APPLIED_AT.toISOString(),
      values: { propagation_time_s: 120, sample_step_s: 0.05 },
    });
    expect(body.instances).toEqual([
      { instance: 'prop-0', config_version: 4, ok: true, error: null, applied_at: APPLIED_AT.toISOString() },
    ]);
  });

  it('shows the latest set, without the store credentials', async () => {
    start();
    bus.store(
      'config.store.set',
      toBinary(
        ConfigSetSchema,
        create(ConfigSetSchema, {
          service: 'store',
          configVersion: 3n,
          payload: { case: 'store', value: { tablePrefix: 'demo_', dbCredentialsSealed: new Uint8Array([1, 2, 3]) } },
        }),
      ),
    );
    const res = await get('store');
    expect(res.json().latest_set).toEqual({ config_version: 3, values: { table_prefix: 'demo_' } });
    expect(res.body).not.toMatch(/sealed|password|user/);
  });

  it('keeps an unset ROS2 domain as null and 0 as 0', async () => {
    start();
    scriptService({ silent: true });
    await put('ros2-publisher', { domain_id: 0, static_peers: [], trajectory_topic: '/t' });
    expect((await get('ros2-publisher')).json().latest_set.values.domain_id).toBe(0);
    await put('ros2-publisher', { domain_id: null, static_peers: [], trajectory_topic: '/t' });
    expect((await get('ros2-publisher')).json().latest_set.values.domain_id).toBeNull();
  });

  it('answers 404 for a service without config, 503 when the bus is down', async () => {
    start();
    expect((await get('api')).statusCode).toBe(404);
    expect((await get('api')).headers['content-type']).toMatch(/application\/problem\+json/);
    bus.connected = false;
    const res = await get('propagator');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ status: 503, title: 'Service Unavailable' });
  });

  it('answers 503 when the CONFIG stream cannot be read', async () => {
    start();
    bus.failConfig = true;
    expect((await get('store')).statusCode).toBe(503);
  });

  it('answers 503 without NATS_URL', async () => {
    start({ withBus: false });
    expect((await get('propagator')).statusCode).toBe(503);
  });
});

describe('PUT /api/config/{service}', () => {
  it('sends the propagator config as version 1 and answers once it is applied', async () => {
    start();
    const received = scriptService();
    const res = await put('propagator', { propagation_time_s: 120, sample_step_s: 0.01 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ config_version: 1, applied: true });
    expect(bus.sent.map((s) => s.subject)).toEqual(['config.propagator.set']);
    expect(received[0]).toMatchObject({
      service: 'propagator',
      configVersion: 1n,
      payload: { case: 'propagator', value: { propagationTimeS: 120, sampleStepS: 0.01 } },
    });
    const body = (await get('propagator')).json();
    expect(body.in_force).toMatchObject({ config_version: 1, values: { propagation_time_s: 120, sample_step_s: 0.01 } });
    expect(body.latest_set).toEqual({ config_version: 1, values: { propagation_time_s: 120, sample_step_s: 0.01 } });
  });

  it('assigns the next version after the latest set and the latest applied', async () => {
    start();
    scriptService();
    expect((await put('propagator', { propagation_time_s: 10, sample_step_s: 0.1 })).json().config_version).toBe(1);
    expect((await put('propagator', { propagation_time_s: 20, sample_step_s: 0.1 })).json().config_version).toBe(2);
    // a service whose local file is ahead of the stream
    bus.deliverApplied(
      'config.propagator.applied',
      applied('propagator', { configVersion: 7n, payload: propagatorPayload(1, 0.1) }),
    );
    expect((await put('propagator', { propagation_time_s: 30, sample_step_s: 0.1 })).json().config_version).toBe(8);
  });

  it('answers 409 when another save changed the subject meanwhile', async () => {
    start();
    scriptService();
    const original = bus.publishExpecting.bind(bus);
    // another server replica publishes between the read and this publish
    bus.publishExpecting = async (subject, data, seq) => {
      bus.store(subject, data);
      return original(subject, data, seq);
    };
    const res = await put('propagator', { propagation_time_s: 10, sample_step_s: 0.1 });
    expect(res.statusCode).toBe(409);
    expect(res.json().detail).toBe('Config changed meanwhile, reload');
  });

  it('answers 409 with the service error when the service refuses the config', async () => {
    start();
    scriptService({ refuse: 'migration failed for prefix demo_' });
    const res = await put('store', { table_prefix: 'demo_' });
    expect(res.statusCode).toBe(409);
    expect(res.json().detail).toBe('store refused the config: migration failed for prefix demo_');
    const body = (await get('store')).json();
    expect(body.latest_set.config_version).toBe(1);
    expect(body.in_force.config_version).toBe(0);
    expect(body.instances[0]).toMatchObject({ ok: false, error: 'migration failed for prefix demo_' });
  });

  it('answers 504 when no ConfigApplied comes in time, and keeps the set as latest_set', async () => {
    start({ timeoutMs: 100 });
    scriptService({ silent: true });
    const values = { domain_id: 7, static_peers: ['10.0.0.2', 'peer-a.local'], trajectory_topic: '/demo/trajectory' };
    const res = await put('ros2-publisher', values);
    expect(res.statusCode).toBe(504);
    expect(res.json().detail).toBe('No confirmation from ros2-publisher within 0.1 s');
    const body = (await get('ros2-publisher')).json();
    expect(body.in_force).toBeNull();
    expect(body.latest_set).toEqual({ config_version: 1, values });
  });

  it('ignores a ConfigApplied of another version that is not a refusal', async () => {
    start({ timeoutMs: 100 });
    bus.onSet = () =>
      queueMicrotask(() =>
        bus.deliverApplied(
          'config.propagator.applied',
          // a restart announcing the old config in force
          applied('propagator', { configVersion: 0n, payload: propagatorPayload(60, 0.01) }),
        ),
      );
    expect((await put('propagator', { propagation_time_s: 10, sample_step_s: 0.1 })).statusCode).toBe(504);
  });

  it('seals the store credentials with STORE_CONFIG_KEY and never shows nor logs them', async () => {
    start();
    const received = scriptService();
    const res = await put('store', { table_prefix: 'demo_', db_user: 'writer', db_password: 's3cret-pw' });
    expect(res.statusCode).toBe(200);
    const payload = received[0]!.payload;
    expect(payload.case).toBe('store');
    const sealed = payload.case === 'store' ? payload.value.dbCredentialsSealed : new Uint8Array();
    expect(open(sealed)).toEqual({ user: 'writer', password: 's3cret-pw' });
    const raw = Buffer.from(bus.sent[0]!.data).toString('latin1');
    expect(raw).not.toContain('s3cret-pw');
    const view = await get('store');
    expect(view.body).not.toContain('s3cret-pw');
    expect(view.body).not.toContain('writer');
    expect(logs.join('\n')).not.toContain('s3cret-pw');
    expect(logs.join('\n')).not.toContain(KEY.toString('base64'));
  });

  it('sends empty sealed credentials for a prefix-only change', async () => {
    start({ sealer: false });
    const received = scriptService();
    expect((await put('store', { table_prefix: '' })).statusCode).toBe(200);
    const payload = received[0]!.payload;
    expect(payload.case === 'store' && payload.value.dbCredentialsSealed.length).toBe(0);
  });

  it('answers 503 for credentials without STORE_CONFIG_KEY, and sends nothing', async () => {
    start({ sealer: false });
    scriptService();
    const res = await put('store', { table_prefix: '', db_user: 'writer', db_password: 'pw' });
    expect(res.statusCode).toBe(503);
    expect(res.json().detail).toMatch(/STORE_CONFIG_KEY/);
    expect(bus.sent).toEqual([]);
  });

  it('answers 503 when the bus is down, and sends nothing', async () => {
    start();
    bus.connected = false;
    expect((await put('propagator', { propagation_time_s: 10, sample_step_s: 0.1 })).statusCode).toBe(503);
    expect(bus.sent).toEqual([]);
  });

  it('answers 404 for a service without config', async () => {
    start();
    expect((await put('nats', {})).statusCode).toBe(404);
  });

  it('refuses a cross-site PUT', async () => {
    start();
    const res = await server!.app.inject({
      method: 'PUT',
      url: '/api/config/propagator',
      headers: { origin: 'https://evil.example', host: 'localhost:5174' },
      payload: { values: { propagation_time_s: 10, sample_step_s: 0.1 } },
    });
    expect(res.statusCode).toBe(403);
  });

  describe('422 with every bad field', () => {
    async function errors(service: string, values: unknown) {
      start();
      scriptService();
      const res = await put(service, values);
      expect(res.statusCode).toBe(422);
      expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
      expect(bus.sent).toEqual([]);
      return (res.json() as { errors: { field: string; message: string }[] }).errors.map((e) => e.field);
    }

    it('propagator: ranges and the sample cap', async () => {
      expect(await errors('propagator', { propagation_time_s: 3601, sample_step_s: 0.0001 })).toEqual([
        '/values/propagation_time_s',
        '/values/sample_step_s',
      ]);
      expect(await errors('propagator', { propagation_time_s: 3600, sample_step_s: 0.01 })).toEqual(['/values/sample_step_s']);
      expect(await errors('propagator', { propagation_time_s: 0, sample_step_s: '0.1', extra: 1 })).toEqual([
        '/values/extra',
        '/values/propagation_time_s',
        '/values/sample_step_s',
      ]);
    });

    it('store: the prefix pattern and the credentials pair', async () => {
      expect(await errors('store', { table_prefix: 'Demo-', db_user: 'writer' })).toEqual([
        '/values/table_prefix',
        '/values/db_password',
      ]);
      expect(await errors('store', { table_prefix: 'a2345678901234567', db_user: '', db_password: 'x' })).toEqual([
        '/values/table_prefix',
        '/values/db_user',
      ]);
    });

    it('ros2-publisher: domain, peers and topic', async () => {
      expect(
        await errors('ros2-publisher', {
          domain_id: 233,
          static_peers: ['ok-host', '1.2.3.999', 'bad_host', 'a', 'b', 'c', 'd', 'e', 'f'],
          trajectory_topic: '/a__b',
        }),
      ).toEqual([
        '/values/domain_id',
        '/values/static_peers',
        '/values/static_peers/1',
        '/values/static_peers/2',
        '/values/trajectory_topic',
      ]);
      expect(await errors('ros2-publisher', { static_peers: 'x', trajectory_topic: `/${'a'.repeat(128)}` })).toEqual([
        '/values/domain_id',
        '/values/static_peers',
        '/values/trajectory_topic',
      ]);
      expect(await errors('ros2-publisher', { domain_id: 1.5, static_peers: [], trajectory_topic: 'relative' })).toEqual([
        '/values/domain_id',
        '/values/trajectory_topic',
      ]);
    });

    it('a body without values', async () => {
      start();
      const res = await server!.app.inject({ method: 'PUT', url: '/api/config/propagator', payload: { other: 1 } });
      expect(res.statusCode).toBe(422);
      expect(res.json().errors.map((e: { field: string }) => e.field)).toEqual(['/other', '/values']);
    });
  });
});

describe('config.*.applied from the wire', () => {
  it('ignores a ConfigApplied that does not fit its subject, and reports it', async () => {
    start();
    bus.deliverApplied('config.store.applied', new Uint8Array([0xff, 0xff]));
    bus.deliverApplied(
      'config.store.applied',
      applied('propagator', { payload: { case: 'propagator', value: { propagationTimeS: 1, sampleStepS: 0.1 } } as Payload }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(bus.errors.map((e) => e.subject)).toEqual(['config.store.applied', 'config.store.applied']);
    // the stream's latest is the bad one: GET logs and ignores it
    expect((await get('store')).json().instances).toEqual([]);
  });
});
