// Test doubles of the ports (src/application/ports.ts) and a builder of
// `status.<service>` heartbeats.
import { create, toBinary } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import {
  ServiceStatusSchema,
  ServiceStatus_State,
  type PipelineError,
  type ServiceStatus,
} from '@albertoriorda95/trajectory-proto';
import {
  AdapterError,
  type Bus,
  type ClusterAdapter,
  type Logger,
  type Replicas,
  type StatusHandler,
} from '../src/application/ports.ts';

export const silentLogger: Logger = { info: () => {}, warn: () => {}, error: () => {} };

export class FakeBus implements Bus {
  onStatus: StatusHandler | undefined;
  connected = true;
  up = true;
  failPublish = false;
  readonly errors: PipelineError[] = [];
  readonly statuses: ServiceStatus[] = [];
  closed = false;

  start(onStatus: StatusHandler): void {
    this.onStatus = onStatus;
  }
  isConnected(): boolean {
    return this.connected;
  }
  isUp(): boolean {
    return this.connected && this.up;
  }
  async publishStatus(status: ServiceStatus): Promise<void> {
    if (this.failPublish) throw new Error('publish failed');
    this.statuses.push(status);
  }
  async publishPipelineError(error: PipelineError): Promise<void> {
    if (this.failPublish) throw new Error('publish failed');
    this.errors.push(error);
  }
  async close(): Promise<void> {
    this.closed = true;
  }

  /** Delivers one message of `status.*` as the subscription would. */
  async deliver(subject: string, data: Uint8Array): Promise<void> {
    if (this.onStatus === undefined) throw new Error('the bus is not started');
    await this.onStatus(subject, data);
  }
}

/** A cluster adapter that records the scales and can fail on demand. */
export class RecordingCluster implements ClusterAdapter {
  readonly kind = 'kubernetes' as const;
  readonly replicas = new Map<string, Replicas>();
  readonly scales: { name: string; replicas: number }[] = [];
  fail: string | undefined;

  constructor(initial: Record<string, Replicas> = {}) {
    for (const [name, r] of Object.entries(initial)) this.replicas.set(name, r);
  }

  async listReplicas(): Promise<Map<string, Replicas>> {
    if (this.fail !== undefined) throw new AdapterError(this.fail);
    return new Map(this.replicas);
  }
  async scale(name: string, replicas: 0 | 1): Promise<void> {
    if (this.fail !== undefined) throw new AdapterError(this.fail);
    this.scales.push({ name, replicas });
    this.replicas.set(name, { ready: this.replicas.get(name)?.ready ?? 0, desired: replicas });
  }
}

export interface HeartbeatFields {
  service?: string;
  instance?: string;
  state?: ServiceStatus_State;
  detail?: string;
  version?: string;
  configVersion?: bigint;
  sentAt?: Date;
}

/** A ServiceStatus, encoded; `ok`, instance `pod-1`, version 1.0.0 by default. */
export function heartbeat(service: string, fields: HeartbeatFields = {}): Uint8Array {
  return toBinary(
    ServiceStatusSchema,
    create(ServiceStatusSchema, {
      service: fields.service ?? service,
      instance: fields.instance ?? 'pod-1',
      state: fields.state ?? ServiceStatus_State.OK,
      detail: fields.detail ?? '',
      version: fields.version ?? '1.0.0',
      configVersion: fields.configVersion ?? 0n,
      sentAt: timestampFromDate(fields.sentAt ?? new Date('2026-11-28T10:00:00Z')),
    }),
  );
}

/** A clock the test moves by hand. */
export class ManualClock {
  now: Date;
  constructor(start = '2026-11-28T10:00:00Z') {
    this.now = new Date(start);
  }
  advance(ms: number): void {
    this.now = new Date(this.now.getTime() + ms);
  }
  readonly read = (): Date => this.now;
}
