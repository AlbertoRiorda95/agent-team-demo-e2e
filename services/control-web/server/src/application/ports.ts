// The ports of the control-web server's use cases: what they need from the
// outside. The NATS adapter (adapters/nats-bus.ts) implements the bus, the
// fake (adapters/fake-cluster.ts) and kubectl (adapters/kubectl-cluster.ts)
// adapters the cluster; the tests use fakes.
import type { PipelineError, ServiceStatus } from '@albertoriorda95/trajectory-proto';

/** Ready and desired replicas of a deployment or statefulset. */
export interface Replicas {
  ready: number;
  desired: number;
}

/**
 * A deployment or statefulset as the cluster adapter reads it: its replicas
 * and the raw value of its `trajectory.local/default-replicas` annotation
 * (undefined when absent); `defaultReplicaCount` (domain/services.ts) reads it.
 */
export interface Workload extends Replicas {
  defaultReplicasAnnotation?: string;
}

/** The cluster cannot be read or changed (unreachable, forbidden, kubectl error or timeout). */
export class AdapterError extends Error {}

/** Where the services run: Kubernetes, or a fake one kept in memory. */
export interface ClusterAdapter {
  readonly kind: 'kubernetes' | 'fake';
  /** The replicas of every deployment and statefulset, by name. Throws AdapterError. */
  listReplicas(): Promise<Map<string, Workload>>;
  /** Scales the deployment of that name to `replicas` (a non-negative integer). Throws AdapterError. */
  scale(name: string, replicas: number): Promise<void>;
}

/** Receives one message of `status.*`: its subject and its payload (binary Protobuf). */
export type StatusHandler = (subject: string, data: Uint8Array) => Promise<void>;

/** Receives one message of `config.*.applied`: its subject and its payload (binary Protobuf). */
export type AppliedHandler = (subject: string, data: Uint8Array) => void;

/** The latest message of a subject on the `CONFIG` stream. */
export interface StoredMessage {
  /** Its stream sequence. */
  seq: number;
  data: Uint8Array;
}

/** NATS or the `CONFIG` stream cannot be used now (503). */
export class BusUnavailable extends Error {}

/** The subject has another latest message than the one expected (the optimistic check, 409). */
export class VersionConflict extends Error {}

/** The config part of the bus: the `CONFIG` stream (proto/README.md > Streams). */
export interface ConfigBus {
  /** True while the NATS connection is up. */
  isConnected(): boolean;
  /** The latest message of `subject` on `CONFIG`; undefined when none. Throws BusUnavailable. */
  lastMessage(subject: string): Promise<StoredMessage | undefined>;
  /**
   * Publishes on `subject` (stream `CONFIG`) only if the latest message of the
   * subject has the stream sequence `lastSubjectSequence` (0: none). Throws
   * VersionConflict or BusUnavailable.
   */
  publishExpecting(subject: string, data: Uint8Array, lastSubjectSequence: number): Promise<void>;
  /** Calls `handler` for every `config.*.applied` message until the returned function is called. */
  onApplied(handler: AppliedHandler): () => void;
}

/** Seals the store's database credentials (proto/README.md > Store config). */
export interface CredentialSealer {
  /** nonce || ciphertext || tag. */
  seal(credentials: { user: string; password: string }): Uint8Array<ArrayBuffer>;
}

/** The message bus of the server. */
export interface Bus extends ConfigBus {
  /** Subscribes to `status.*` in the background; returns at once. Call once. */
  start(onStatus: StatusHandler): void;
  /** True while the NATS connection is up. */
  isConnected(): boolean;
  /** True while connected and subscribed to `status.*`. */
  isUp(): boolean;
  /** On `status.control-web` (core NATS). */
  publishStatus(status: ServiceStatus): Promise<void>;
  /** On `pipeline.errors`. */
  publishPipelineError(error: PipelineError): Promise<void>;
  /** Unsubscribes and closes the connection. */
  close(): Promise<void>;
}

/** The subset of the pino logger the use cases use. */
export interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export type Clock = () => Date;
