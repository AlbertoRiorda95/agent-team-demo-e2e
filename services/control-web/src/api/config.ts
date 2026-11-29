import type { components } from './schema';
import { ApiError } from './services';

export type ConfigService = components['schemas']['ConfigurableService'];
export type ServiceConfig = components['schemas']['ServiceConfig'];
export type ConfigSaved = components['schemas']['ConfigSaved'];
export type PropagatorValues = components['schemas']['PropagatorValues'];
export type StoreValues = components['schemas']['StoreValues'];
export type StoreUpdate = components['schemas']['StoreUpdate'];
export type Ros2PublisherValues = components['schemas']['Ros2PublisherValues'];
export type ConfigUpdateValues = PropagatorValues | StoreUpdate | Ros2PublisherValues;

/** A save that failed: the status decides the state shown by the card. */
export class SaveError extends ApiError {
  readonly fields: Record<string, string>;
  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(status, message);
    this.name = 'SaveError';
    this.fields = fields;
  }
}

export async function getConfig(service: ConfigService): Promise<ServiceConfig> {
  let res: Response;
  try {
    res = await fetch(`/api/config/${service}`);
  } catch {
    throw new ApiError(0, 'The control panel server is unreachable');
  }
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as Partial<components['schemas']['Problem']>;
      message = body.detail || body.title || message;
    } catch {
      // keep the generic message
    }
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as ServiceConfig;
}

export async function putConfig(service: ConfigService, values: ConfigUpdateValues): Promise<ConfigSaved> {
  let res: Response;
  try {
    res = await fetch(`/api/config/${service}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ values }),
    });
  } catch {
    throw new SaveError(0, 'The control panel server is unreachable');
  }
  if (res.ok) return (await res.json()) as ConfigSaved;
  let message = `Request failed (${res.status})`;
  const fields: Record<string, string> = {};
  try {
    const body = (await res.json()) as Partial<components['schemas']['ValidationProblem']>;
    message = body.detail || body.title || message;
    for (const e of body.errors ?? []) fields[e.field.replace(/^\/values\//, '')] = e.message;
  } catch {
    // not JSON
  }
  throw new SaveError(res.status, message, fields);
}
