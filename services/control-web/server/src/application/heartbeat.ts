// The `status.control-web` heartbeat (docs/design/control-panel.md > Data and
// API): a ServiceStatus every 5 s, `ok` while the `status.*` subscription is
// up, `degraded` while the last call to the cluster adapter failed; nothing
// is sent while the bus is disconnected.
import { create } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { ServiceStatusSchema, ServiceStatus_State } from '@albertoriorda95/trajectory-proto';
import type { Bus, Clock, Logger } from './ports.ts';
import { SERVICE_NAME } from './receive-status.ts';

export const HEARTBEAT_INTERVAL_MS = 5000;

export interface HeartbeatDeps {
  bus: Pick<Bus, 'isConnected' | 'isUp' | 'publishStatus'>;
  /** The error of the last call to the cluster adapter; undefined when it answered. */
  adapterError: () => string | undefined;
  logger: Logger;
  instance: string;
  version: string;
  intervalMs?: number;
  clock?: Clock;
}

/** Sends one heartbeat now when it can; never throws. */
export async function sendHeartbeat(deps: HeartbeatDeps): Promise<void> {
  if (!deps.bus.isConnected()) return;
  const subscribed = deps.bus.isUp();
  const adapterError = deps.adapterError();
  let state = ServiceStatus_State.OK;
  let detail = '';
  if (!subscribed) {
    state = ServiceStatus_State.DEGRADED;
    detail = 'the status.* subscription is down';
  } else if (adapterError !== undefined) {
    state = ServiceStatus_State.DEGRADED;
    detail = `cluster adapter: ${adapterError}`;
  }
  const status = create(ServiceStatusSchema, {
    service: SERVICE_NAME,
    instance: deps.instance,
    state,
    detail,
    version: deps.version,
    configVersion: 0n,
    sentAt: timestampFromDate((deps.clock ?? (() => new Date()))()),
  });
  try {
    await deps.bus.publishStatus(status);
  } catch (error) {
    deps.logger.warn({ err: error }, 'cannot publish the heartbeat');
  }
}

/** Starts the heartbeat (a first one right away); returns the function that stops it. */
export function startHeartbeat(deps: HeartbeatDeps): () => void {
  const timer = setInterval(() => void sendHeartbeat(deps), deps.intervalMs ?? HEARTBEAT_INTERVAL_MS);
  void sendHeartbeat(deps);
  return () => clearInterval(timer);
}
