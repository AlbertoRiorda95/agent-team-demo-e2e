// The configs of the three configurable services (docs/design/control-panel.md
// > Data and API, proto/README.md > Config payloads): their values as the API
// shows them, the validation of an update (every bad field, as a JSON pointer)
// and the version-0 defaults. No credentials ever appear in ConfigValues.

export const CONFIGURABLE_SERVICES = ['propagator', 'store', 'ros2-publisher'] as const;
export type ConfigurableService = (typeof CONFIGURABLE_SERVICES)[number];

export function isConfigurable(name: string): name is ConfigurableService {
  return (CONFIGURABLE_SERVICES as readonly string[]).includes(name);
}

export interface PropagatorValues {
  propagation_time_s: number;
  sample_step_s: number;
}

export interface StoreValues {
  table_prefix: string;
}

export interface Ros2PublisherValues {
  /** null: no ROS2 network. */
  domain_id: number | null;
  static_peers: string[];
  trajectory_topic: string;
}

/** What GET shows: never credentials. */
export type ConfigValues = PropagatorValues | StoreValues | Ros2PublisherValues;

export interface DbCredentials {
  user: string;
  password: string;
}

/** A validated update of one service. */
export type ConfigUpdate =
  | { service: 'propagator'; values: PropagatorValues }
  | { service: 'store'; values: StoreValues; credentials: DbCredentials | undefined }
  | { service: 'ros2-publisher'; values: Ros2PublisherValues };

export interface FieldError {
  /** JSON pointer into the request body, for example /values/sample_step_s. */
  field: string;
  message: string;
}

/** The version-0 defaults, from the spec of each service. */
export const DEFAULTS: { [S in ConfigurableService]: ConfigValues } = {
  // docs/design/propagation.md
  propagator: { propagation_time_s: 60, sample_step_s: 0.01 },
  // docs/design/persistence.md: no prefix
  store: { table_prefix: '' },
  // proto/README.md > Ros2-publisher config; the publisher may take domain_id and
  // static_peers from its own environment, which only it knows
  'ros2-publisher': { domain_id: null, static_peers: [], trajectory_topic: '/trajectory' },
};

export const MAX_PROPAGATION_TIME_S = 3600;
export const MIN_SAMPLE_STEP_S = 0.001;
export const MAX_SAMPLE_STEP_S = 1;
export const MAX_SAMPLES = 100_000;
export const MAX_DOMAIN_ID = 232;
export const MAX_STATIC_PEERS = 8;
export const MAX_TOPIC_LENGTH = 128;

const TABLE_PREFIX = /^([a-z][a-z0-9_]{0,15})?$/;
const TOPIC = /^(\/[a-z][a-z0-9_]*)+$/;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** A hostname (RFC 1123) or an IPv4 address; digits and dots only must be a valid IPv4. */
export function isHostOrIpv4(value: string): boolean {
  if (/^[\d.]+$/.test(value)) return IPV4.test(value);
  if (value.length === 0 || value.length > 253) return false;
  return value.split('.').every((label) => HOST_LABEL.test(label));
}

function unknownFields(
  object: Record<string, unknown>,
  allowed: readonly string[],
  pointer: string,
  errors: FieldError[],
): void {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) errors.push({ field: `${pointer}/${key}`, message: 'unknown field' });
  }
}

function validatePropagator(values: Record<string, unknown>, errors: FieldError[]): PropagatorValues {
  unknownFields(values, ['propagation_time_s', 'sample_step_s'], '/values', errors);
  const time = values.propagation_time_s;
  const step = values.sample_step_s;
  let timeOk = false;
  let stepOk = false;
  if (!isFiniteNumber(time)) {
    errors.push({ field: '/values/propagation_time_s', message: 'must be a number' });
  } else if (time <= 0 || time > MAX_PROPAGATION_TIME_S) {
    errors.push({ field: '/values/propagation_time_s', message: `must be in (0, ${MAX_PROPAGATION_TIME_S}] s` });
  } else {
    timeOk = true;
  }
  if (!isFiniteNumber(step)) {
    errors.push({ field: '/values/sample_step_s', message: 'must be a number' });
  } else if (step < MIN_SAMPLE_STEP_S || step > MAX_SAMPLE_STEP_S) {
    errors.push({ field: '/values/sample_step_s', message: `must be in [${MIN_SAMPLE_STEP_S}, ${MAX_SAMPLE_STEP_S}] s` });
  } else {
    stepOk = true;
  }
  if (timeOk && stepOk && (time as number) / (step as number) > MAX_SAMPLES) {
    errors.push({
      field: '/values/sample_step_s',
      message: `propagation_time_s / sample_step_s must be at most ${MAX_SAMPLES} samples`,
    });
  }
  return { propagation_time_s: time as number, sample_step_s: step as number };
}

function validateStore(
  values: Record<string, unknown>,
  errors: FieldError[],
): { values: StoreValues; credentials: DbCredentials | undefined } {
  unknownFields(values, ['table_prefix', 'db_user', 'db_password'], '/values', errors);
  const prefix = values.table_prefix;
  if (typeof prefix !== 'string') {
    errors.push({ field: '/values/table_prefix', message: 'must be a string' });
  } else if (!TABLE_PREFIX.test(prefix)) {
    errors.push({
      field: '/values/table_prefix',
      message: 'must be empty, or a lowercase letter then up to 15 lowercase letters, digits or _',
    });
  }
  const { db_user: user, db_password: password } = values;
  let credentials: DbCredentials | undefined;
  if (user === undefined && password === undefined) {
    credentials = undefined;
  } else {
    let ok = true;
    for (const [field, value] of [
      ['db_user', user],
      ['db_password', password],
    ] as const) {
      if (value === undefined) {
        errors.push({ field: `/values/${field}`, message: 'db_user and db_password go together: give both or neither' });
        ok = false;
      } else if (typeof value !== 'string' || value.length === 0) {
        errors.push({ field: `/values/${field}`, message: 'must be a non-empty string' });
        ok = false;
      }
    }
    if (ok) credentials = { user: user as string, password: password as string };
  }
  return { values: { table_prefix: prefix as string }, credentials };
}

function validateRos2Publisher(values: Record<string, unknown>, errors: FieldError[]): Ros2PublisherValues {
  unknownFields(values, ['domain_id', 'static_peers', 'trajectory_topic'], '/values', errors);
  const domain = values.domain_id;
  if (domain === undefined) {
    errors.push({ field: '/values/domain_id', message: 'is required (null for no ROS2 network)' });
  } else if (domain !== null && (!Number.isInteger(domain) || (domain as number) < 0 || (domain as number) > MAX_DOMAIN_ID)) {
    errors.push({ field: '/values/domain_id', message: `must be null or an integer in [0, ${MAX_DOMAIN_ID}]` });
  }
  const peers = values.static_peers;
  if (!Array.isArray(peers)) {
    errors.push({ field: '/values/static_peers', message: 'must be an array of hostnames or IPv4 addresses' });
  } else {
    if (peers.length > MAX_STATIC_PEERS) {
      errors.push({ field: '/values/static_peers', message: `must have at most ${MAX_STATIC_PEERS} entries` });
    }
    // the entries of a list that is far too long are not checked one by one (a short answer)
    peers.slice(0, MAX_STATIC_PEERS * 2).forEach((peer: unknown, index) => {
      if (typeof peer !== 'string' || !isHostOrIpv4(peer)) {
        errors.push({ field: `/values/static_peers/${index}`, message: 'must be a hostname or an IPv4 address' });
      }
    });
  }
  const topic = values.trajectory_topic;
  if (typeof topic !== 'string') {
    errors.push({ field: '/values/trajectory_topic', message: 'must be a string' });
  } else if (topic.length > MAX_TOPIC_LENGTH || !TOPIC.test(topic) || topic.includes('__')) {
    errors.push({
      field: '/values/trajectory_topic',
      message: `must be an absolute ROS2 name (/a/b_c, lowercase), at most ${MAX_TOPIC_LENGTH} characters, without __`,
    });
  }
  return {
    domain_id: (domain ?? null) as number | null,
    static_peers: Array.isArray(peers) ? (peers as string[]) : [],
    trajectory_topic: topic as string,
  };
}

/** The validated update of `body` for `service`, or every bad field. */
export function validateUpdate(
  service: ConfigurableService,
  body: unknown,
): { ok: true; update: ConfigUpdate } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  if (!isObject(body)) return { ok: false, errors: [{ field: '', message: 'must be an object {values}' }] };
  unknownFields(body, ['values'], '', errors);
  const values = body.values;
  if (!isObject(values)) {
    errors.push({ field: '/values', message: 'must be an object' });
    return { ok: false, errors };
  }
  let update: ConfigUpdate;
  switch (service) {
    case 'propagator':
      update = { service, values: validatePropagator(values, errors) };
      break;
    case 'store':
      update = { service, ...validateStore(values, errors) };
      break;
    case 'ros2-publisher':
      update = { service, values: validateRos2Publisher(values, errors) };
      break;
  }
  return errors.length === 0 ? { ok: true, update } : { ok: false, errors };
}

/** One ConfigApplied of one instance, decoded and validated. */
export interface AppliedReport {
  service: ConfigurableService;
  instance: string;
  configVersion: number;
  ok: boolean;
  /** Empty when ok. */
  error: string;
  appliedAt: Date;
  /** The config in force on the instance (also when it refused a set). */
  values: ConfigValues;
}

/** The latest ConfigApplied of each instance of each service. */
export class AppliedBoard {
  readonly #reports = new Map<ConfigurableService, Map<string, AppliedReport>>();

  /** Keeps `report` unless the board has a later one of the same instance. */
  record(report: AppliedReport): void {
    let instances = this.#reports.get(report.service);
    if (instances === undefined) {
      instances = new Map();
      this.#reports.set(report.service, instances);
    }
    const known = instances.get(report.instance);
    if (known === undefined || known.appliedAt.getTime() <= report.appliedAt.getTime()) {
      instances.set(report.instance, report);
    }
  }

  /** The reports of the service, by instance name. */
  reports(service: ConfigurableService): AppliedReport[] {
    return [...(this.#reports.get(service)?.values() ?? [])].sort((a, b) => a.instance.localeCompare(b.instance));
  }
}

/**
 * The config in force: the report with the highest version, the latest one on a
 * tie. A refusal counts too: it carries the config still in force
 * (proto/README.md > Config payloads).
 */
export function inForce(reports: readonly AppliedReport[]): AppliedReport | undefined {
  let best: AppliedReport | undefined;
  for (const report of reports) {
    if (
      best === undefined ||
      report.configVersion > best.configVersion ||
      (report.configVersion === best.configVersion && report.appliedAt.getTime() > best.appliedAt.getTime())
    ) {
      best = report;
    }
  }
  return best;
}
