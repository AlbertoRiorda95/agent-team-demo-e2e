// The config routes against a real NATS (Testcontainers) with the streams of
// proto/nats/streams/ and a scripted service answering `config.*.set`
// (docs/design/control-panel.md > Test seams: Integration): the subjects, the
// optimistic version check on CONFIG, the wait for ConfigApplied, the 504 and
// the config read back from the stream by a new server.
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { connect, type NatsConnection, type Subscription } from '@nats-io/transport-node';
import { jetstreamManager, type StreamConfig } from '@nats-io/jetstream';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { timestampNow } from '@bufbuild/protobuf/wkt';
import { ConfigAppliedSchema, ConfigSetSchema, type ConfigSet } from '@albertoriorda95/trajectory-proto';
import { AesGcmSealer } from '../../src/adapters/aes-gcm-sealer.ts';
import { FakeCluster } from '../../src/adapters/fake-cluster.ts';
import { NatsBus } from '../../src/adapters/nats-bus.ts';
import { VersionConflict } from '../../src/application/ports.ts';
import { createServer, type Server } from '../../src/server.ts';
import { silentLogger } from '../fakes.ts';
import { freePort } from './helpers.ts';

const STREAMS_DIR = new URL('../../../../../proto/nats/streams/', import.meta.url);

describe('config routes on a real NATS', () => {
  let container: StartedTestContainer;
  let natsUrl: string;
  let client: NatsConnection;
  let service: Subscription;
  const received: ConfigSet[] = [];
  let refuse: string | undefined;

  async function startServer(): Promise<{ server: Server; baseUrl: string }> {
    const server = createServer({
      createBus: (logger) => new NatsBus({ url: natsUrl, logger, reconnectTimeWaitMs: 250 }),
      createCluster: () => new FakeCluster(),
      version: '0.0.0-test',
      instance: 'integration',
      heartbeatIntervalMs: 3_600_000,
      sealer: new AesGcmSealer(new Uint8Array(32).fill(7)),
      configTimeoutMs: 1500,
    });
    const baseUrl = await server.app.listen({ host: '127.0.0.1', port: 0 });
    // wait for the NATS connection
    for (let i = 0; i < 100; i += 1) {
      const res = await fetch(`${baseUrl}/api/config/propagator`);
      if (res.status === 200) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return { server, baseUrl };
  }

  async function put(baseUrl: string, name: string, values: unknown): Promise<Response> {
    return fetch(`${baseUrl}/api/config/${name}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ values }),
    });
  }

  beforeAll(async () => {
    const port = await freePort();
    container = await new GenericContainer('nats:2-alpine')
      .withCommand(['-js'])
      .withExposedPorts({ container: 4222, host: port })
      .withWaitStrategy(Wait.forLogMessage(/Server is ready/))
      .start();
    natsUrl = `nats://127.0.0.1:${port}`;
    client = await connect({ servers: natsUrl });
    const jsm = await jetstreamManager(client);
    for (const file of readdirSync(STREAMS_DIR).filter((name) => name.endsWith('.json'))) {
      await jsm.streams.add(JSON.parse(readFileSync(new URL(file, STREAMS_DIR), 'utf8')) as StreamConfig);
    }

    // the scripted propagator and store: apply every set (or refuse it), answer on
    // config.<service>.applied with the config in force; ros2-publisher never answers (M4)
    const inForce = new Map<string, bigint>();
    service = client.subscribe('config.*.set', {
      callback: (_error, message) => {
        const set = fromBinary(ConfigSetSchema, message.data);
        received.push(set);
        if (set.service === 'ros2-publisher') return;
        if (refuse === undefined) inForce.set(set.service, set.configVersion);
        const payload =
          set.payload.case === 'store'
            ? { case: 'store' as const, value: { ...set.payload.value, dbCredentialsSealed: new Uint8Array() } }
            : set.payload;
        client.publish(
          `config.${set.service}.applied`,
          toBinary(
            ConfigAppliedSchema,
            create(ConfigAppliedSchema, {
              service: set.service,
              instance: `${set.service}-0`,
              configVersion: inForce.get(set.service) ?? 0n,
              ok: refuse === undefined,
              error: refuse ?? '',
              appliedAt: timestampNow(),
              payload,
            }),
          ),
        );
      },
    });
    await client.flush();
  }, 120_000);

  afterAll(async () => {
    service?.unsubscribe();
    await client?.close();
    await container?.stop();
  });

  it('sends a ConfigSet on config.propagator.set and answers once it is applied', async () => {
    const { server, baseUrl } = await startServer();
    try {
      const first = await put(baseUrl, 'propagator', { propagation_time_s: 120, sample_step_s: 0.01 });
      expect(first.status).toBe(200);
      expect(await first.json()).toEqual({ config_version: 1, applied: true });
      expect(received.at(-1)).toMatchObject({ service: 'propagator', configVersion: 1n });
      const second = await put(baseUrl, 'propagator', { propagation_time_s: 90, sample_step_s: 0.01 });
      expect(await second.json()).toEqual({ config_version: 2, applied: true });

      const view = (await (await fetch(`${baseUrl}/api/config/propagator`)).json()) as Record<string, unknown>;
      expect(view.in_force).toMatchObject({ config_version: 2, values: { propagation_time_s: 90, sample_step_s: 0.01 } });
      expect(view.latest_set).toEqual({ config_version: 2, values: { propagation_time_s: 90, sample_step_s: 0.01 } });
    } finally {
      await server.close();
    }
  }, 30_000);

  it('reads the config back from the CONFIG stream after a restart of the server', async () => {
    const { server, baseUrl } = await startServer();
    try {
      const view = (await (await fetch(`${baseUrl}/api/config/propagator`)).json()) as Record<string, unknown>;
      expect(view.in_force).toMatchObject({ config_version: 2 });
      expect(view.instances).toEqual([expect.objectContaining({ instance: 'propagator-0', config_version: 2, ok: true })]);
      const third = (await (await put(baseUrl, 'propagator', { propagation_time_s: 60, sample_step_s: 0.01 })).json()) as {
        config_version: number;
      };
      expect(third.config_version).toBe(3);
    } finally {
      await server.close();
    }
  }, 30_000);

  it('answers 409 with the error of a refused store config', async () => {
    const { server, baseUrl } = await startServer();
    refuse = 'cannot connect with the new credentials';
    try {
      const res = await put(baseUrl, 'store', { table_prefix: 'demo_', db_user: 'writer', db_password: 'pw' });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { detail: string }).detail).toBe(
        'store refused the config: cannot connect with the new credentials',
      );
      const set = received.at(-1)!;
      expect(set.payload.case === 'store' && set.payload.value.dbCredentialsSealed.length).toBeGreaterThan(28);
    } finally {
      refuse = undefined;
      await server.close();
    }
  }, 30_000);

  it('answers 504 for ros2-publisher (no answer until M5) and keeps the set as latest_set', async () => {
    const { server, baseUrl } = await startServer();
    try {
      const values = { domain_id: 0, static_peers: ['10.0.0.5'], trajectory_topic: '/trajectory' };
      const res = await put(baseUrl, 'ros2-publisher', values);
      expect(res.status).toBe(504);
      expect(received.at(-1)).toMatchObject({
        service: 'ros2-publisher',
        configVersion: 1n,
        payload: { case: 'ros2Publisher', value: { domainId: 0, staticPeers: ['10.0.0.5'], trajectoryTopic: '/trajectory' } },
      });
      const view = (await (await fetch(`${baseUrl}/api/config/ros2-publisher`)).json()) as Record<string, unknown>;
      expect(view.in_force).toBeNull();
      expect(view.latest_set).toEqual({ config_version: 1, values });
    } finally {
      await server.close();
    }
  }, 30_000);

  it('publishes only when the expected last sequence of the subject matches (the optimistic check)', async () => {
    const bus = new NatsBus({ url: natsUrl, logger: silentLogger });
    bus.start(async () => {});
    try {
      for (let i = 0; i < 100 && !bus.isConnected(); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
      const subject = 'config.store.set';
      const latest = await bus.lastMessage(subject);
      expect(latest).toBeDefined();
      // nothing on a fresh subject: 0 is expected
      await expect(bus.publishExpecting('config.viz-web.set', new Uint8Array([1]), 0)).resolves.toBeUndefined();
      await expect(bus.publishExpecting('config.viz-web.set', new Uint8Array([2]), 0)).rejects.toBeInstanceOf(VersionConflict);
      await expect(bus.publishExpecting(subject, new Uint8Array([3]), latest!.seq - 1)).rejects.toBeInstanceOf(
        VersionConflict,
      );
      await expect(bus.publishExpecting(subject, new Uint8Array([4]), latest!.seq)).resolves.toBeUndefined();
    } finally {
      await bus.close();
    }
  }, 30_000);
});
