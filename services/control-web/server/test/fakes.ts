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
  BusUnavailable,
  VersionConflict,
  type AppliedHandler,
  type Bus,
  type ClusterAdapter,
  type Logger,
  type StatusHandler,
  type Workload,
  type StoredMessage,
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

  // the CONFIG stream, in memory: the latest message per subject
  readonly config = new Map<string, StoredMessage>();
  readonly sent: { subject: string; data: Uint8Array }[] = [];
  readonly #appliedHandlers = new Set<AppliedHandler>();
  #seq = 0;
  /** Makes the CONFIG stream fail (as a missing stream would). */
  failConfig = false;
  /** Called after each ConfigSet is stored: the scripted service. */
  onSet: ((subject: string, data: Uint8Array) => void) | undefined;

  async lastMessage(subject: string): Promise<StoredMessage | undefined> {
    if (!this.connected || this.failConfig) throw new BusUnavailable('the CONFIG stream is not there');
    return this.config.get(subject);
  }
  async publishExpecting(subject: string, data: Uint8Array, lastSubjectSequence: number): Promise<void> {
    if (!this.connected || this.failConfig) throw new BusUnavailable('the CONFIG stream is not there');
    if ((this.config.get(subject)?.seq ?? 0) !== lastSubjectSequence) throw new VersionConflict('wrong last sequence');
    this.store(subject, data);
    this.sent.push({ subject, data });
    this.onSet?.(subject, data);
  }
  onApplied(handler: AppliedHandler): () => void {
    this.#appliedHandlers.add(handler);
    return () => {
      this.#appliedHandlers.delete(handler);
    };
  }

  /** Puts a message on the in-memory CONFIG stream, as another publisher would. */
  store(subject: string, data: Uint8Array): void {
    this.#seq += 1;
    this.config.set(subject, { seq: this.#seq, data });
  }

  /** A service's ConfigApplied: stored on CONFIG and delivered to the subscription. */
  deliverApplied(subject: string, data: Uint8Array): void {
    this.store(subject, data);
    for (const handler of this.#appliedHandlers) handler(subject, data);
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
  readonly replicas = new Map<string, Workload>();
  readonly scales: { name: string; replicas: number }[] = [];
  fail: string | undefined;

  constructor(initial: Record<string, Workload> = {}) {
    for (const [name, r] of Object.entries(initial)) this.replicas.set(name, r);
  }

  async listReplicas(): Promise<Map<string, Workload>> {
    if (this.fail !== undefined) throw new AdapterError(this.fail);
    return new Map([...this.replicas].map(([name, w]) => [name, { ...w }]));
  }
  async scale(name: string, replicas: number): Promise<void> {
    if (this.fail !== undefined) throw new AdapterError(this.fail);
    this.scales.push({ name, replicas });
    const before = this.replicas.get(name);
    this.replicas.set(name, { ...before, ready: before?.ready ?? 0, desired: replicas });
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
