import type { components } from './schema';

export type ServicesStatus = components['schemas']['ServicesStatus'];
export type ServiceRow = components['schemas']['ServiceRow'];
export type ServiceState = components['schemas']['ServiceState'];
export type ScaleResult = components['schemas']['ScaleResult'];

/** An API error: the `detail` (or `title`) of the problem body when there is one. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(0, 'The control panel server is unreachable');
  }
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as Partial<components['schemas']['Problem']>;
      message = body.detail || body.title || message;
    } catch {
      // not a JSON body: keep the generic message
    }
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as T;
}

export function listServices(): Promise<ServicesStatus> {
  return request<ServicesStatus>('/api/services');
}

export function startService(name: string): Promise<ScaleResult> {
  return request<ScaleResult>(`/api/services/${encodeURIComponent(name)}/start`, { method: 'POST' });
}

export function stopService(name: string): Promise<ScaleResult> {
  return request<ScaleResult>(`/api/services/${encodeURIComponent(name)}/stop`, { method: 'POST' });
}
