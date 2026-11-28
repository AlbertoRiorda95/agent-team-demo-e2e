// The heartbeat board (docs/design/control-panel.md > User flows, 2): the
// latest heartbeat of each instance of each service, and the state of a
// service: the worst among the instances heard in the last 15 s
// (`down` > `degraded` > `ok`), `unknown` when none.

export const INSTANCE_TIMEOUT_MS = 15_000;

export type InstanceState = 'ok' | 'degraded' | 'down';

/** One heartbeat, already decoded and validated. */
export interface Heartbeat {
  service: string;
  instance: string;
  state: InstanceState;
  detail: string;
  version: string;
  configVersion: number;
  /** The instance's own clock; undefined when the heartbeat had none. */
  sentAt: Date | undefined;
}

export interface InstanceView extends Heartbeat {
  /** When the server received it (the server's clock). */
  receivedAt: Date;
}

export interface HeartbeatView {
  state: InstanceState | 'unknown';
  /** The worst live instance; undefined when none. */
  worst: InstanceView | undefined;
  /** The latest heartbeat ever received for the service, also after it expired. */
  lastReceivedAt: Date | undefined;
  /** The live instances, by instance name. */
  instances: InstanceView[];
}

const SEVERITY: Record<InstanceState, number> = { ok: 0, degraded: 1, down: 2 };

export class HeartbeatBoard {
  readonly #instances = new Map<string, Map<string, InstanceView>>();
  readonly #lastReceived = new Map<string, Date>();
  readonly #timeoutMs: number;

  constructor(timeoutMs: number = INSTANCE_TIMEOUT_MS) {
    this.#timeoutMs = timeoutMs;
  }

  record(heartbeat: Heartbeat, receivedAt: Date): void {
    let instances = this.#instances.get(heartbeat.service);
    if (instances === undefined) {
      instances = new Map();
      this.#instances.set(heartbeat.service, instances);
    }
    instances.set(heartbeat.instance, { ...heartbeat, receivedAt });
    this.#lastReceived.set(heartbeat.service, receivedAt);
  }

  view(service: string, now: Date): HeartbeatView {
    const instances = this.#instances.get(service);
    const live: InstanceView[] = [];
    if (instances !== undefined) {
      for (const [name, instance] of instances) {
        if (now.getTime() - instance.receivedAt.getTime() < this.#timeoutMs) {
          live.push(instance);
        } else {
          // an expired instance never comes back without a new heartbeat
          instances.delete(name);
        }
      }
    }
    live.sort((a, b) => a.instance.localeCompare(b.instance));
    let worst: InstanceView | undefined;
    for (const instance of live) {
      if (worst === undefined || SEVERITY[instance.state] > SEVERITY[worst.state]) worst = instance;
    }
    return {
      state: worst?.state ?? 'unknown',
      worst,
      lastReceivedAt: this.#lastReceived.get(service),
      instances: live,
    };
  }
}
