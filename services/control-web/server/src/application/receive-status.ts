// Receiving `status.<service>` heartbeats: validated at the edge, then kept
// on the board. A heartbeat that does not decode or does not fit its subject
// is ignored, logged and reported on `pipeline.errors`.
import { create, fromBinary } from '@bufbuild/protobuf';
import { timestampDate, timestampNow } from '@bufbuild/protobuf/wkt';
import {
  PipelineErrorSchema,
  ServiceStatusSchema,
  ServiceStatus_State,
  type ServiceStatus,
} from '@albertoriorda95/trajectory-proto';
import type { Heartbeat, HeartbeatBoard, InstanceState } from '../domain/heartbeats.ts';
import { HEARTBEAT_SERVICES } from '../domain/services.ts';
import type { Bus, Clock, Logger, StatusHandler } from './ports.ts';

export const SERVICE_NAME = 'control-web';

const STATES: ReadonlyMap<ServiceStatus_State, InstanceState> = new Map([
  [ServiceStatus_State.OK, 'ok'],
  [ServiceStatus_State.DEGRADED, 'degraded'],
  [ServiceStatus_State.DOWN, 'down'],
]);

export interface ReceiveStatusDeps {
  board: HeartbeatBoard;
  publisher: Pick<Bus, 'publishPipelineError'>;
  logger: Logger;
  clock?: Clock;
}

class InvalidHeartbeat extends Error {}

/** The heartbeat of `data` on `subject`; throws InvalidHeartbeat. */
export function parseHeartbeat(subject: string, data: Uint8Array): Heartbeat {
  const service = subject.startsWith('status.') ? subject.slice('status.'.length) : '';
  if (!HEARTBEAT_SERVICES.includes(service)) throw new InvalidHeartbeat(`unknown status subject ${subject}`);
  let status: ServiceStatus;
  try {
    status = fromBinary(ServiceStatusSchema, data);
  } catch (error) {
    throw new InvalidHeartbeat(`the heartbeat does not decode: ${(error as Error).message}`);
  }
  if (status.service !== service) {
    throw new InvalidHeartbeat(`service "${status.service}" does not match the subject ${subject}`);
  }
  if (status.instance === '') throw new InvalidHeartbeat('the heartbeat has no instance');
  const state = STATES.get(status.state);
  if (state === undefined) throw new InvalidHeartbeat(`the heartbeat has no valid state (${status.state})`);
  return {
    service,
    instance: status.instance,
    state,
    detail: status.detail,
    version: status.version,
    // a config version never comes near 2^53
    configVersion: Number(status.configVersion),
    sentAt: status.sentAt === undefined ? undefined : timestampDate(status.sentAt),
  };
}

export function receiveStatus(deps: ReceiveStatusDeps): StatusHandler {
  const clock = deps.clock ?? (() => new Date());
  return async (subject, data) => {
    let heartbeat: Heartbeat;
    try {
      heartbeat = parseHeartbeat(subject, data);
    } catch (error) {
      if (!(error instanceof InvalidHeartbeat)) throw error;
      deps.logger.warn({ subject, reason: error.message }, 'heartbeat ignored');
      try {
        await deps.publisher.publishPipelineError(
          create(PipelineErrorSchema, {
            launchId: '',
            service: SERVICE_NAME,
            subject,
            message: error.message,
            occurredAt: timestampNow(),
          }),
        );
      } catch (publishError) {
        deps.logger.warn({ err: publishError }, 'cannot publish the pipeline error');
      }
      return;
    }
    deps.board.record(heartbeat, clock());
  };
}
