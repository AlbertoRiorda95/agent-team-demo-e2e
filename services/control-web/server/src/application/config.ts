// The use cases of the config cards (docs/design/control-panel.md > User flows
// 5-7): read the config of a service (in force, latest set, instances,
// defaults) and save a new one: validate, assign the next version with an
// optimistic check on the `CONFIG` stream, seal the store credentials, send the
// ConfigSet and wait for the ConfigApplied of that version.
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { timestampDate, timestampNow } from '@bufbuild/protobuf/wkt';
import {
  ConfigAppliedSchema,
  ConfigSetSchema,
  PipelineErrorSchema,
  PropagatorConfigSchema,
  Ros2PublisherConfigSchema,
  StoreConfigSchema,
  configAppliedSubject,
  configSetSubject,
  type ConfigApplied,
  type ConfigSet,
} from '@albertoriorda95/trajectory-proto';
import {
  AppliedBoard,
  CONFIGURABLE_SERVICES,
  DEFAULTS,
  inForce,
  isConfigurable,
  validateUpdate,
  type AppliedReport,
  type ConfigUpdate,
  type ConfigValues,
  type ConfigurableService,
  type FieldError,
} from '../domain/config.ts';
import { BusUnavailable, type AppliedHandler, type Bus, type ConfigBus, type CredentialSealer, type Logger } from './ports.ts';
import { SERVICE_NAME } from './receive-status.ts';

/** How long a save waits for the ConfigApplied of its version. */
export const CONFIG_APPLIED_TIMEOUT_MS = 5000;

/** Not one of the configurable services (404). */
export class UnknownConfigService extends Error {}
/** The update has bad fields (422). */
export class InvalidConfig extends Error {
  readonly errors: FieldError[];
  constructor(errors: FieldError[]) {
    super('the config is not valid');
    this.errors = errors;
  }
}
/** The service answered the set with ok = false (409). */
export class ConfigRefused extends Error {}
/** No ConfigApplied of the version in time (504). */
export class NoConfirmation extends Error {}
/** STORE_CONFIG_KEY is not set: credentials cannot be sealed (503). */
export class SealingUnavailable extends Error {}

export interface InForceView {
  configVersion: number;
  appliedAt: Date;
  values: ConfigValues;
}

export interface LatestSetView {
  configVersion: number;
  values: ConfigValues;
}

export interface ServiceConfigView {
  service: ConfigurableService;
  inForce: InForceView | null;
  latestSet: LatestSetView | null;
  instances: AppliedReport[];
  defaults: ConfigValues;
}

export interface ConfigSaved {
  configVersion: number;
  applied: boolean;
}

export interface ConfigDeps {
  bus: ConfigBus | undefined;
  board: AppliedBoard;
  /** Undefined when STORE_CONFIG_KEY is not set. */
  sealer: CredentialSealer | undefined;
  logger: Logger;
  timeoutMs?: number;
}

class InvalidApplied extends Error {}

const MEMBERS = { propagator: 'propagator', store: 'store', 'ros2-publisher': 'ros2Publisher' } as const;

function valuesOf(service: ConfigurableService, payload: ConfigSet['payload'] | ConfigApplied['payload']): ConfigValues | undefined {
  if (payload.case !== MEMBERS[service]) return undefined;
  switch (payload.case) {
    case 'propagator':
      return { propagation_time_s: payload.value.propagationTimeS, sample_step_s: payload.value.sampleStepS };
    case 'store':
      // write-only: the sealed credentials never leave the server
      return { table_prefix: payload.value.tablePrefix };
    case 'ros2Publisher':
      return {
        domain_id: payload.value.domainId ?? null,
        static_peers: [...payload.value.staticPeers],
        trajectory_topic: payload.value.trajectoryTopic,
      };
    default:
      return undefined;
  }
}

/** The report of `data` on `subject`; throws InvalidApplied. */
export function parseApplied(subject: string, data: Uint8Array): AppliedReport {
  const match = /^config\.([a-z0-9-]+)\.applied$/.exec(subject);
  const service = match?.[1] ?? '';
  if (!isConfigurable(service)) throw new InvalidApplied(`unknown config subject ${subject}`);
  let applied: ConfigApplied;
  try {
    applied = fromBinary(ConfigAppliedSchema, data);
  } catch (error) {
    throw new InvalidApplied(`the ConfigApplied does not decode: ${(error as Error).message}`);
  }
  if (applied.service !== service) {
    throw new InvalidApplied(`service "${applied.service}" does not match the subject ${subject}`);
  }
  if (applied.instance === '') throw new InvalidApplied('the ConfigApplied has no instance');
  if (applied.appliedAt === undefined) throw new InvalidApplied('the ConfigApplied has no applied_at');
  const values = valuesOf(service, applied.payload);
  if (values === undefined) throw new InvalidApplied(`the ConfigApplied has no ${service} payload`);
  return {
    service,
    instance: applied.instance,
    // a config version never comes near 2^53
    configVersion: Number(applied.configVersion),
    ok: applied.ok,
    error: applied.ok ? '' : applied.error,
    appliedAt: timestampDate(applied.appliedAt),
    values,
  };
}

/**
 * Receives `config.*.applied`: a valid report goes on the board, an invalid one
 * is ignored, logged and reported on `pipeline.errors`.
 */
export function receiveApplied(deps: {
  board: AppliedBoard;
  publisher: Pick<Bus, 'publishPipelineError'>;
  logger: Logger;
}): AppliedHandler {
  return (subject, data) => {
    let report: AppliedReport;
    try {
      report = parseApplied(subject, data);
    } catch (error) {
      if (!(error instanceof InvalidApplied)) throw error;
      deps.logger.warn({ subject, reason: error.message }, 'ConfigApplied ignored');
      deps.publisher
        .publishPipelineError(
          create(PipelineErrorSchema, {
            launchId: '',
            service: SERVICE_NAME,
            subject,
            message: error.message,
            occurredAt: timestampNow(),
          }),
        )
        .catch((publishError: unknown) => deps.logger.warn({ err: publishError }, 'cannot publish the pipeline error'));
      return;
    }
    deps.board.record(report);
  };
}

function requireBus(bus: ConfigBus | undefined): ConfigBus {
  if (bus === undefined || !bus.isConnected()) throw new BusUnavailable('the message bus is disconnected');
  return bus;
}

function service(name: string): ConfigurableService {
  if (!isConfigurable(name)) {
    throw new UnknownConfigService(`no configurable service named "${name}" (${CONFIGURABLE_SERVICES.join(', ')})`);
  }
  return name;
}

interface LatestSet {
  seq: number;
  /** Undefined when the latest message does not decode. */
  set: ConfigSet | undefined;
}

async function latestSet(bus: ConfigBus, name: ConfigurableService, logger: Logger): Promise<LatestSet | undefined> {
  const message = await bus.lastMessage(configSetSubject(name));
  if (message === undefined) return undefined;
  try {
    return { seq: message.seq, set: fromBinary(ConfigSetSchema, message.data) };
  } catch (error) {
    logger.warn({ service: name, seq: message.seq, err: error }, 'the latest ConfigSet on CONFIG does not decode');
    return { seq: message.seq, set: undefined };
  }
}

/** Puts the latest ConfigApplied of the stream on the board (a server started after it was sent). */
async function loadLatestApplied(deps: ConfigDeps, bus: ConfigBus, name: ConfigurableService): Promise<void> {
  const message = await bus.lastMessage(configAppliedSubject(name));
  if (message === undefined) return;
  try {
    deps.board.record(parseApplied(configAppliedSubject(name), message.data));
  } catch (error) {
    if (!(error instanceof InvalidApplied)) throw error;
    deps.logger.warn({ service: name, reason: error.message }, 'the latest ConfigApplied on CONFIG is not valid');
  }
}

export function getConfig(deps: ConfigDeps): (name: string) => Promise<ServiceConfigView> {
  return async (name) => {
    const configurable = service(name);
    const bus = requireBus(deps.bus);
    const set = await latestSet(bus, configurable, deps.logger);
    await loadLatestApplied(deps, bus, configurable);
    const instances = deps.board.reports(configurable);
    const current = inForce(instances);
    const setValues = set?.set === undefined ? undefined : valuesOf(configurable, set.set.payload);
    return {
      service: configurable,
      inForce:
        current === undefined
          ? null
          : { configVersion: current.configVersion, appliedAt: current.appliedAt, values: current.values },
      latestSet:
        set?.set === undefined || setValues === undefined
          ? null
          : { configVersion: Number(set.set.configVersion), values: setValues },
      instances,
      defaults: DEFAULTS[configurable],
    };
  };
}

function payloadOf(update: ConfigUpdate, sealer: CredentialSealer | undefined): ConfigSet['payload'] {
  switch (update.service) {
    case 'propagator':
      return {
        case: 'propagator',
        value: create(PropagatorConfigSchema, {
          propagationTimeS: update.values.propagation_time_s,
          sampleStepS: update.values.sample_step_s,
        }),
      };
    case 'store': {
      let sealed: Uint8Array<ArrayBuffer> = new Uint8Array();
      if (update.credentials !== undefined) {
        if (sealer === undefined) {
          throw new SealingUnavailable('STORE_CONFIG_KEY is not set: the database credentials cannot be sent');
        }
        sealed = sealer.seal(update.credentials);
      }
      return {
        case: 'store',
        value: create(StoreConfigSchema, { tablePrefix: update.values.table_prefix, dbCredentialsSealed: sealed }),
      };
    }
    case 'ros2-publisher':
      return {
        case: 'ros2Publisher',
        value: create(Ros2PublisherConfigSchema, {
          ...(update.values.domain_id === null ? {} : { domainId: update.values.domain_id }),
          staticPeers: update.values.static_peers,
          trajectoryTopic: update.values.trajectory_topic,
        }),
      };
  }
}

type Answer = { ok: true } | { ok: false; error: string };

/**
 * Waits for the answer to the set of `version`: a ConfigApplied of that
 * version, or a refusal sent after the set (a service answers a refusal with
 * the version still in force, which is lower).
 */
function waitForAnswer(
  bus: ConfigBus,
  name: ConfigurableService,
  version: number,
  timeoutMs: number,
): { answer: Promise<Answer | undefined>; cancel: () => void } {
  const subject = configAppliedSubject(name);
  let stop = () => {};
  const answer = new Promise<Answer | undefined>((resolve) => {
    const timer = setTimeout(() => {
      stop();
      resolve(undefined);
    }, timeoutMs);
    const unsubscribe = bus.onApplied((received, data) => {
      if (received !== subject) return;
      let report: AppliedReport;
      try {
        report = parseApplied(received, data);
      } catch {
        return; // logged by receiveApplied
      }
      if (report.configVersion === version || (!report.ok && report.configVersion < version)) {
        stop();
        resolve(report.ok ? { ok: true } : { ok: false, error: report.error || 'refused without a reason' });
      }
    });
    stop = () => {
      clearTimeout(timer);
      unsubscribe();
    };
  });
  return { answer, cancel: () => stop() };
}

export function putConfig(deps: ConfigDeps): (name: string, body: unknown) => Promise<ConfigSaved> {
  const timeoutMs = deps.timeoutMs ?? CONFIG_APPLIED_TIMEOUT_MS;
  return async (name, body) => {
    const configurable = service(name);
    const result = validateUpdate(configurable, body);
    if (!result.ok) throw new InvalidConfig(result.errors);
    const { update } = result;
    const payload = payloadOf(update, deps.sealer);
    const bus = requireBus(deps.bus);

    // the next version: above every version seen, so that a service never
    // refuses it as stale (its local file may be ahead of the stream)
    const set = await latestSet(bus, configurable, deps.logger);
    await loadLatestApplied(deps, bus, configurable);
    const seen = [Number(set?.set?.configVersion ?? 0n), ...deps.board.reports(configurable).map((r) => r.configVersion)];
    const version = Math.max(...seen) + 1;
    const data = toBinary(
      ConfigSetSchema,
      create(ConfigSetSchema, { service: configurable, configVersion: BigInt(version), payload }),
    );

    // listening before sending: the answer can come before publish returns
    const wait = waitForAnswer(bus, configurable, version, timeoutMs);
    try {
      await bus.publishExpecting(configSetSubject(configurable), data, set?.seq ?? 0);
    } catch (error) {
      wait.cancel();
      throw error;
    }
    deps.logger.info(
      {
        service: configurable,
        config_version: version,
        ...(update.service === 'store' ? { credentials: update.credentials !== undefined } : {}),
      },
      'config sent',
    );

    const answer = await wait.answer;
    if (answer === undefined) {
      deps.logger.warn({ service: configurable, config_version: version }, 'no ConfigApplied in time');
      throw new NoConfirmation(`No confirmation from ${configurable} within ${timeoutMs / 1000} s`);
    }
    if (!answer.ok) {
      deps.logger.warn({ service: configurable, config_version: version, error: answer.error }, 'config refused');
      throw new ConfigRefused(`${configurable} refused the config: ${answer.error}`);
    }
    deps.logger.info({ service: configurable, config_version: version }, 'config applied');
    return { configVersion: version, applied: true };
  };
}
