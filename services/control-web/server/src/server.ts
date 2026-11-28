// The control-web server put together: the heartbeat board fed by `status.*`,
// the cluster adapter, the HTTP app and the `status.control-web` heartbeat
// (docs/design/control-panel.md). main.ts runs it with NATS and the adapter
// of CONTROL_WEB_ADAPTER; the tests run it with fakes.
import { hostname } from 'node:os';
import type { FastifyInstance, FastifyServerOptions } from 'fastify';
import { buildApp } from './app.ts';
import { startHeartbeat } from './application/heartbeat.ts';
import type { Bus, ClusterAdapter, Clock, Logger } from './application/ports.ts';
import { receiveStatus } from './application/receive-status.ts';
import { Cluster, listServices, scaleService } from './application/services.ts';
import { HeartbeatBoard } from './domain/heartbeats.ts';

export interface ServerOptions {
  /** Builds the bus with the server's logger; undefined when NATS is not configured. */
  createBus: (logger: Logger) => Bus | undefined;
  /** Builds the cluster adapter with the server's logger. */
  createCluster: (logger: Logger) => ClusterAdapter;
  logger?: FastifyServerOptions['logger'];
  version: string;
  instance?: string;
  heartbeatIntervalMs?: number;
  /** How long an instance counts after its latest heartbeat (15 s by default). */
  instanceTimeoutMs?: number;
  clock?: Clock;
  /** The built UI served at `/` (main.ts passes `services/control-web/dist`). */
  uiDir?: string;
}

export interface Server {
  app: FastifyInstance;
  /** Stops the heartbeat, closes the bus and the HTTP server. */
  close(): Promise<void>;
}

export function createServer(options: ServerOptions): Server {
  const board = new HeartbeatBoard(options.instanceTimeoutMs);
  // `cluster` and `bus` are read by these callbacks only once the app answers requests
  const app = buildApp({
    logger: options.logger,
    uiDir: options.uiDir,
    services: {
      list: () => listServices({ board, cluster, bus, clock: options.clock })(),
      scale: (name, replicas) => scaleService({ cluster, logger: app.log })(name, replicas),
    },
  });
  const cluster = new Cluster(options.createCluster(app.log), app.log);
  const bus = options.createBus(app.log);

  let stopHeartbeat = () => {};
  if (bus === undefined) {
    app.log.error({}, 'NATS_URL is not set: every state is unknown');
  } else {
    bus.start(receiveStatus({ board, publisher: bus, logger: app.log, clock: options.clock }));
    stopHeartbeat = startHeartbeat({
      bus,
      adapterError: () => cluster.lastError,
      logger: app.log,
      instance: options.instance ?? hostname(),
      version: options.version,
      intervalMs: options.heartbeatIntervalMs,
      clock: options.clock,
    });
  }

  return {
    app,
    async close() {
      stopHeartbeat();
      await bus?.close();
      await app.close();
    },
  };
}
