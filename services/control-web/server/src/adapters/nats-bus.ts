// The NATS adapter of the bus port (application/ports.ts), with nats.js v3.
// - `status.*` is core NATS (proto/README.md > Streams): one plain
//   subscription, which nats.js sets up again after a reconnect.
// - The heartbeat goes out on core NATS, a PipelineError through JetStream
//   (acknowledged by the ERRORS stream).
// - `config.*.applied` is a second plain subscription (the CONFIG stream keeps
//   the messages, but a live answer is all a save waits for); the latest
//   message of a subject is read from the stream, and a ConfigSet is published
//   through JetStream with the expected last sequence of its subject.
// - The server never crashes because NATS is down: the connection is retried
//   for ever.
import { connect, type NatsConnection, type Subscription } from '@nats-io/transport-node';
import {
  JetStreamApiCodes,
  JetStreamApiError,
  jetstream,
  jetstreamManager,
  type JetStreamManager,
} from '@nats-io/jetstream';
import { toBinary } from '@bufbuild/protobuf';
import {
  PIPELINE_ERRORS,
  PipelineErrorSchema,
  ServiceStatusSchema,
  statusSubject,
  type PipelineError,
  type ServiceStatus,
} from '@albertoriorda95/trajectory-proto';
import {
  BusUnavailable,
  VersionConflict,
  type AppliedHandler,
  type Bus,
  type Logger,
  type StatusHandler,
  type StoredMessage,
} from '../application/ports.ts';

export const STATUS_WILDCARD = 'status.*';
export const APPLIED_WILDCARD = 'config.*.applied';
export const CONFIG_STREAM = 'CONFIG';

export interface NatsBusOptions {
  /** NATS_URL, for example nats://nats:4222. */
  url: string;
  logger: Logger;
  /** Connection name shown by the NATS server. */
  name?: string;
  /** Time between two reconnect attempts, in ms. */
  reconnectTimeWaitMs?: number;
}

export class NatsBus implements Bus {
  readonly #options: Required<NatsBusOptions>;
  readonly #log: Logger;
  #nc: NatsConnection | undefined;
  #connecting: Promise<NatsConnection> | undefined;
  #subscription: Subscription | undefined;
  #jsm: Promise<JetStreamManager> | undefined;
  readonly #appliedHandlers = new Set<AppliedHandler>();
  #connected = false;
  #closed = false;
  #started = false;

  constructor(options: NatsBusOptions) {
    this.#options = { name: 'control-web', reconnectTimeWaitMs: 1000, ...options };
    this.#log = options.logger;
  }

  start(onStatus: StatusHandler): void {
    if (this.#started) throw new Error('the bus is already started');
    this.#started = true;
    void this.#run(onStatus);
  }

  isConnected(): boolean {
    return !this.#closed && this.#connected;
  }

  isUp(): boolean {
    return this.isConnected() && this.#subscription !== undefined && !this.#subscription.isClosed();
  }

  async publishStatus(status: ServiceStatus): Promise<void> {
    this.#requireConnection().publish(statusSubject('control-web'), toBinary(ServiceStatusSchema, status));
  }

  async publishPipelineError(error: PipelineError): Promise<void> {
    await jetstream(this.#requireConnection()).publish(PIPELINE_ERRORS, toBinary(PipelineErrorSchema, error));
  }

  onApplied(handler: AppliedHandler): () => void {
    this.#appliedHandlers.add(handler);
    return () => {
      this.#appliedHandlers.delete(handler);
    };
  }

  async lastMessage(subject: string): Promise<StoredMessage | undefined> {
    const nc = this.#configConnection();
    try {
      this.#jsm ??= jetstreamManager(nc, { checkAPI: false });
      const message = await (await this.#jsm).streams.getMessage(CONFIG_STREAM, { last_by_subj: subject });
      return message === null ? undefined : { seq: message.seq, data: message.data };
    } catch (error) {
      this.#jsm = undefined;
      this.#log.error({ err: error, subject }, 'cannot read the CONFIG stream');
      throw new BusUnavailable(`cannot read the ${CONFIG_STREAM} stream`);
    }
  }

  async publishExpecting(subject: string, data: Uint8Array, lastSubjectSequence: number): Promise<void> {
    const nc = this.#configConnection();
    try {
      await jetstream(nc).publish(subject, data, { expect: { lastSubjectSequence } });
    } catch (error) {
      if (error instanceof JetStreamApiError && error.code === JetStreamApiCodes.StreamWrongLastSequence) {
        throw new VersionConflict(`the latest message of ${subject} is not ${lastSubjectSequence}`);
      }
      this.#log.error({ err: error, subject }, 'cannot send on the CONFIG stream');
      throw new BusUnavailable(`cannot send on the ${CONFIG_STREAM} stream`);
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    const nc = this.#nc ?? (await this.#connecting?.catch(() => undefined));
    if (nc !== undefined && !nc.isClosed()) await nc.close();
  }

  #configConnection(): NatsConnection {
    if (this.#nc === undefined || !this.isConnected()) throw new BusUnavailable('the message bus is disconnected');
    return this.#nc;
  }

  #requireConnection(): NatsConnection {
    if (this.#nc === undefined || !this.isConnected()) throw new Error('NATS is not connected');
    return this.#nc;
  }

  async #run(onStatus: StatusHandler): Promise<void> {
    let nc: NatsConnection;
    try {
      this.#connecting = connect({
        servers: this.#options.url,
        name: this.#options.name,
        waitOnFirstConnect: true, // retry the first connection too
        maxReconnectAttempts: -1,
        reconnectTimeWait: this.#options.reconnectTimeWaitMs,
      });
      nc = await this.#connecting;
    } catch (error) {
      if (!this.#closed) this.#log.error({ err: error }, 'cannot connect to NATS');
      return;
    }
    if (this.#closed) {
      await nc.close();
      return;
    }
    this.#nc = nc;
    this.#connected = true;
    this.#log.info({ server: nc.getServer() }, 'connected to NATS');
    void this.#watchConnection(nc);
    nc.subscribe(APPLIED_WILDCARD, {
      callback: (error, message) => {
        if (error !== null) {
          this.#log.error({ err: error }, `the ${APPLIED_WILDCARD} subscription failed`);
          return;
        }
        for (const handler of this.#appliedHandlers) {
          try {
            handler(message.subject, message.data);
          } catch (handlerError) {
            this.#log.error({ err: handlerError, subject: message.subject }, 'a ConfigApplied could not be handled');
          }
        }
      },
    });
    this.#log.info({ subject: APPLIED_WILDCARD }, `subscribed to ${APPLIED_WILDCARD}`);
    const subscription = nc.subscribe(STATUS_WILDCARD);
    this.#subscription = subscription;
    this.#log.info({ subject: STATUS_WILDCARD }, `subscribed to ${STATUS_WILDCARD}`);
    for await (const message of subscription) {
      try {
        await onStatus(message.subject, message.data);
      } catch (error) {
        this.#log.error({ err: error, subject: message.subject }, 'a heartbeat could not be handled');
      }
    }
  }

  async #watchConnection(nc: NatsConnection): Promise<void> {
    for await (const status of nc.status()) {
      switch (status.type) {
        case 'disconnect':
          this.#log.warn({ server: status.server }, 'disconnected from NATS');
          this.#connected = false;
          break;
        case 'reconnect':
          this.#log.info({ server: status.server }, 'reconnected to NATS');
          this.#connected = true;
          break;
        default:
          break;
      }
    }
  }
}
