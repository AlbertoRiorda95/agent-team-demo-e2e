// The fixed list of the services table (docs/design/control-panel.md > Data
// and API): five controllable pipeline services and three read-only rows.
// The Kubernetes object of each has the service's name (an M6 item).

export type Monitoring =
  /** The state comes from the `status.<service>` heartbeats. */
  | 'heartbeat'
  /** The state is the server's own NATS connection. */
  | 'bus'
  /** Replicas only, state `not_monitored`. */
  | 'none';

export interface ServiceDefinition {
  readonly name: string;
  /** Start/Stop allowed (scales the deployment of the same name). */
  readonly controllable: boolean;
  readonly monitoring: Monitoring;
}

export const SERVICES: readonly ServiceDefinition[] = [
  { name: 'api', controllable: true, monitoring: 'heartbeat' },
  { name: 'propagator', controllable: true, monitoring: 'heartbeat' },
  { name: 'store', controllable: true, monitoring: 'heartbeat' },
  { name: 'ros2-publisher', controllable: true, monitoring: 'heartbeat' },
  { name: 'viz-web', controllable: true, monitoring: 'heartbeat' },
  // stopping control-web would kill the page
  { name: 'control-web', controllable: false, monitoring: 'heartbeat' },
  { name: 'postgres', controllable: false, monitoring: 'none' },
  { name: 'nats', controllable: false, monitoring: 'bus' },
];

/** The annotation of a deployment that holds its default replica count (docs/design/kubernetes-deployment.md). */
export const DEFAULT_REPLICAS_ANNOTATION = 'trajectory.local/default-replicas';

/** The largest default replica count accepted from the annotation; above it the annotation is invalid. */
export const MAX_DEFAULT_REPLICAS = 100;

/**
 * The replica count Start scales to: the annotation when it is a positive
 * decimal integer up to MAX_DEFAULT_REPLICAS, else 1 (absent or invalid).
 */
export function defaultReplicaCount(annotation: string | undefined): number {
  if (annotation === undefined || !/^[1-9][0-9]*$/.test(annotation.trim())) return 1;
  const count = Number(annotation.trim());
  return count <= MAX_DEFAULT_REPLICAS ? count : 1;
}

/** The service of that name; undefined when it is not one of the eight. */
export function findService(name: string): ServiceDefinition | undefined {
  return SERVICES.find((service) => service.name === name);
}

/** The services that send a heartbeat. */
export const HEARTBEAT_SERVICES: readonly string[] = SERVICES.filter((s) => s.monitoring === 'heartbeat').map(
  (s) => s.name,
);
