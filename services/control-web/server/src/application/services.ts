// The use cases of the services table: list the eight services with their
// replicas and heartbeat state, start and stop the controllable ones
// (docs/design/control-panel.md > User flows 2-4).
import type { HeartbeatBoard, InstanceView } from '../domain/heartbeats.ts';
import { SERVICES, defaultReplicaCount, findService, type ServiceDefinition } from '../domain/services.ts';
import {
  AdapterError,
  type Bus,
  type ClusterAdapter,
  type Clock,
  type Logger,
  type Replicas,
  type Workload,
} from './ports.ts';

export type ServiceState = 'ok' | 'degraded' | 'down' | 'unknown' | 'not_monitored';

export interface ServiceRow {
  name: string;
  controllable: boolean;
  replicas: Replicas | null;
  state: ServiceState;
  detail: string | null;
  version: string | null;
  configVersion: number | null;
  lastHeartbeatAt: Date | null;
  instances: InstanceView[];
}

export interface ServicesStatus {
  bus: 'connected' | 'disconnected';
  adapter: ClusterAdapter['kind'];
  adapterError: string | null;
  services: ServiceRow[];
}

export interface ScaleResult {
  name: string;
  replicas: Replicas | null;
}

/** Not one of the eight services (404). */
export class UnknownService extends Error {}
/** A read-only service (409). */
export class ReadOnlyService extends Error {}

/** The cluster adapter, remembering whether its last call failed (for the heartbeat). */
export class Cluster {
  readonly #adapter: ClusterAdapter;
  readonly #logger: Logger;
  #lastError: string | undefined;

  constructor(adapter: ClusterAdapter, logger: Logger) {
    this.#adapter = adapter;
    this.#logger = logger;
  }

  get kind(): ClusterAdapter['kind'] {
    return this.#adapter.kind;
  }

  /** The error of the last call; undefined when it answered. */
  get lastError(): string | undefined {
    return this.#lastError;
  }

  listReplicas(): Promise<Map<string, Workload>> {
    return this.#track(() => this.#adapter.listReplicas());
  }

  scale(name: string, replicas: number): Promise<void> {
    return this.#track(() => this.#adapter.scale(name, replicas));
  }

  async #track<T>(call: () => Promise<T>): Promise<T> {
    try {
      const result = await call();
      this.#lastError = undefined;
      return result;
    } catch (error) {
      const adapterError = error instanceof AdapterError ? error : new AdapterError('the cluster adapter failed');
      if (!(error instanceof AdapterError)) this.#logger.error({ err: error }, 'the cluster adapter failed');
      this.#lastError = adapterError.message;
      throw adapterError;
    }
  }
}

export interface ServicesDeps {
  board: HeartbeatBoard;
  cluster: Cluster;
  bus: Pick<Bus, 'isConnected'> | undefined;
  clock?: Clock;
}

export function listServices(deps: ServicesDeps): () => Promise<ServicesStatus> {
  const clock = deps.clock ?? (() => new Date());
  return async () => {
    let replicas: Map<string, Workload> | undefined;
    let adapterError: string | null = null;
    try {
      // PERF: one kubectl call per request (every 5 s per open page).
      replicas = await deps.cluster.listReplicas();
    } catch (error) {
      adapterError = (error as AdapterError).message;
    }
    const connected = deps.bus?.isConnected() ?? false;
    const now = clock();
    return {
      bus: connected ? 'connected' : 'disconnected',
      adapter: deps.cluster.kind,
      adapterError,
      services: SERVICES.map((service) =>
        row(service, replicasOf(replicas?.get(service.name)), connected, deps.board, now),
      ),
    };
  };
}

function row(
  service: ServiceDefinition,
  replicas: Replicas | null,
  connected: boolean,
  board: HeartbeatBoard,
  now: Date,
): ServiceRow {
  const base = { name: service.name, controllable: service.controllable, replicas };
  const none = { detail: null, version: null, configVersion: null, lastHeartbeatAt: null, instances: [] };
  switch (service.monitoring) {
    case 'none':
      return { ...base, ...none, state: 'not_monitored' };
    case 'bus':
      return { ...base, ...none, state: connected ? 'ok' : 'down', detail: connected ? 'connected' : 'disconnected' };
    case 'heartbeat': {
      const view = board.view(service.name, now);
      const lastHeartbeatAt = view.lastReceivedAt ?? null;
      // without the bus nothing is heard: the board would only show stale data
      if (!connected || view.worst === undefined) {
        return { ...base, ...none, state: 'unknown', lastHeartbeatAt };
      }
      return {
        ...base,
        state: view.state,
        detail: view.worst.detail,
        version: view.worst.version,
        configVersion: view.worst.configVersion,
        lastHeartbeatAt,
        instances: view.instances,
      };
    }
  }
}

/** Only the ready and desired counts: the annotation stays inside the server. */
function replicasOf(workload: Workload | undefined): Replicas | null {
  return workload === undefined ? null : { ready: workload.ready, desired: workload.desired };
}

export type ScaleAction = 'start' | 'stop';

export interface ControlDeps {
  cluster: Cluster;
  logger: Logger;
}

/**
 * Stop scales a controllable service to 0, Start to the default replica count
 * of its deployment (the `trajectory.local/default-replicas` annotation, 1
 * when absent or invalid); nothing changes when it is already there.
 */
export function scaleService(deps: ControlDeps): (name: string, action: ScaleAction) => Promise<ScaleResult> {
  return async (name, action) => {
    const service = findService(name);
    if (service === undefined) throw new UnknownService(`no service named "${name}"`);
    if (!service.controllable) throw new ReadOnlyService(`${name} is read-only: it cannot be started or stopped`);
    const before = (await deps.cluster.listReplicas()).get(name);
    const target = action === 'stop' ? 0 : defaultReplicaCount(before?.defaultReplicasAnnotation);
    if (before?.desired !== target) {
      await deps.cluster.scale(name, target);
      deps.logger.info({ service: name, replicas: target }, action === 'stop' ? 'service stopped' : 'service started');
    }
    let after: Replicas | null = null;
    try {
      after = replicasOf((await deps.cluster.listReplicas()).get(name));
    } catch {
      // scaled; only the read-back failed
    }
    return { name, replicas: after };
  };
}
