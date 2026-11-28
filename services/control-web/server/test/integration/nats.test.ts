// The control-web server against a real NATS (Testcontainers) with the
// streams of proto/nats/streams/ (docs/design/control-panel.md > Test seams:
// Integration): heartbeats from the wire, the status.control-web heartbeat,
// the PipelineError of a bad heartbeat, a NATS outage and the reconnection.
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { connect, type NatsConnection } from '@nats-io/transport-node';
import { jetstreamManager, type StreamConfig } from '@nats-io/jetstream';
import { fromBinary } from '@bufbuild/protobuf';
import {
  PIPELINE_ERRORS,
  PipelineErrorSchema,
  ServiceStatusSchema,
  ServiceStatus_State,
  statusSubject,
  type PipelineError,
  type ServiceStatus,
} from '@albertoriorda95/trajectory-proto';
import { FakeCluster } from '../../src/adapters/fake-cluster.ts';
import { NatsBus } from '../../src/adapters/nats-bus.ts';
import { createServer, type Server } from '../../src/server.ts';
import { heartbeat } from '../fakes.ts';
import { freePort, waitFor } from './helpers.ts';

const STREAMS_DIR = new URL('../../../../../proto/nats/streams/', import.meta.url);

interface Row {
  name: string;
  state: string;
  detail: string | null;
  instances: { instance: string }[];
}
interface Status {
  bus: string;
  services: Row[];
}

describe('control-web server on a real NATS', () => {
  let container: StartedTestContainer;
  let natsUrl: string;
  let client: NatsConnection;
  let server: Server;
  let baseUrl: string;
  const errors: PipelineError[] = [];
  const ownStatuses: ServiceStatus[] = [];

  async function status(): Promise<Status> {
    const response = await fetch(`${baseUrl}/api/services`);
    expect(response.status).toBe(200);
    return (await response.json()) as Status;
  }

  async function rowWhen(name: string, accept: (row: Row, s: Status) => boolean, what: string): Promise<Row> {
    return waitFor(
      async () => {
        const s = await status();
        const row = s.services.find((r) => r.name === name);
        return row !== undefined && accept(row, s) ? row : undefined;
      },
      10_000,
      what,
    );
  }

  beforeAll(async () => {
    const port = await freePort();
    container = await new GenericContainer('nats:2-alpine')
      .withCommand(['-js'])
      // a fixed host port, so that the container keeps it across a docker stop/start
      .withExposedPorts({ container: 4222, host: port })
      .withWaitStrategy(Wait.forLogMessage(/Server is ready/))
      .start();
    natsUrl = `nats://127.0.0.1:${port}`;
    client = await connect({ servers: natsUrl, maxReconnectAttempts: -1, reconnectTimeWait: 250 });

    const jsm = await jetstreamManager(client);
    for (const file of readdirSync(STREAMS_DIR).filter((name) => name.endsWith('.json'))) {
      const config = JSON.parse(readFileSync(new URL(file, STREAMS_DIR), 'utf8')) as StreamConfig;
      await jsm.streams.add(config);
    }

    const errorSub = client.subscribe(PIPELINE_ERRORS);
    void (async () => {
      for await (const message of errorSub) errors.push(fromBinary(PipelineErrorSchema, message.data));
    })();
    const statusSub = client.subscribe(statusSubject('control-web'));
    void (async () => {
      for await (const message of statusSub) ownStatuses.push(fromBinary(ServiceStatusSchema, message.data));
    })();
    await client.flush();

    server = createServer({
      createBus: (logger) => new NatsBus({ url: natsUrl, logger, reconnectTimeWaitMs: 250 }),
      createCluster: () => new FakeCluster(),
      version: '0.0.0-test',
      instance: 'integration',
      heartbeatIntervalMs: 500,
    });
    baseUrl = await server.app.listen({ host: '127.0.0.1', port: 0 });
  }, 120_000);

  afterAll(async () => {
    await server?.close();
    await client?.close();
    await container?.stop();
  });

  it('shows a heartbeat sent on status.<service>', async () => {
    await rowWhen('nats', (_row, s) => s.bus === 'connected', 'the server to connect');
    client.publish(
      statusSubject('propagator'),
      heartbeat('propagator', { instance: 'prop-0', state: ServiceStatus_State.DEGRADED, detail: 'warming up' }),
    );
    const row = await rowWhen('propagator', (r) => r.state === 'degraded', 'propagator to be degraded');
    expect(row.detail).toBe('warming up');
    expect(row.instances.map((i) => i.instance)).toEqual(['prop-0']);
  }, 20_000);

  it('sends its own heartbeat on status.control-web and shows it in its row', async () => {
    const own = await waitFor(() => ownStatuses[0], 5000, 'a status.control-web heartbeat');
    expect(own.service).toBe('control-web');
    expect(own.instance).toBe('integration');
    expect(own.state).toBe(ServiceStatus_State.OK);
    await rowWhen('control-web', (r) => r.state === 'ok', 'the control-web row to be ok');
  }, 20_000);

  it('reports a heartbeat that does not decode on pipeline.errors', async () => {
    client.publish(statusSubject('store'), new Uint8Array([0xff, 0xff, 0xff]));
    const error = await waitFor(
      () => errors.find((e) => e.subject === 'status.store'),
      5000,
      'a PipelineError for status.store',
    );
    expect(error.service).toBe('control-web');
    expect(error.message).toMatch(/does not decode/);
  }, 20_000);

  it('shows the bus disconnected while NATS is down, and recovers', async () => {
    await container.stop({ remove: false, timeout: 1000 });
    try {
      const nats = await rowWhen('nats', (_row, s) => s.bus === 'disconnected', 'the bus to be disconnected');
      expect(nats.state).toBe('down');
      const s = await status();
      expect(s.services.find((r) => r.name === 'propagator')?.state).toBe('unknown');
      expect((await fetch(`${baseUrl}/healthz`)).status).toBe(200);
    } finally {
      await container.restart();
    }
    await rowWhen('nats', (r, s) => s.bus === 'connected' && r.state === 'ok', 'the bus to reconnect');
    ownStatuses.length = 0;
    await waitFor(() => ownStatuses[0], 5000, 'a heartbeat after the reconnection');
    client.publish(statusSubject('api'), heartbeat('api'));
    await rowWhen('api', (r) => r.state === 'ok', 'api to be ok after the reconnection');
  }, 60_000);
});
