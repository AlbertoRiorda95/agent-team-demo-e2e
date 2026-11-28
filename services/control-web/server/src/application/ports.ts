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

/** The cluster cannot be read or changed (unreachable, forbidden, kubectl error or timeout). */
export class AdapterError extends Error {}

/** Where the services run: Kubernetes, or a fake one kept in memory. */
export interface ClusterAdapter {
  readonly kind: 'kubernetes' | 'fake';
  /** The replicas of every deployment and statefulset, by name. Throws AdapterError. */
  listReplicas(): Promise<Map<string, Replicas>>;
  /** Scales the deployment of that name. Throws AdapterError. */
  scale(name: string, replicas: 0 | 1): Promise<void>;
}

/** Receives one message of `status.*`: its subject and its payload (binary Protobuf). */
export type StatusHandler = (subject: string, data: Uint8Array) => Promise<void>;

/** The message bus of the server. */
export interface Bus {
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
