// `GET /api/services` and `POST /api/services/{name}/start|stop`
// (server/openapi.yaml).
import type { FastifyInstance } from 'fastify';
import { AdapterError } from '../application/ports.ts';
import {
  ReadOnlyService,
  UnknownService,
  type ScaleResult,
  type ServiceRow,
  type ServicesStatus,
} from '../application/services.ts';
import { sendProblem } from './problem.ts';

export interface ServiceRoutes {
  list: () => Promise<ServicesStatus>;
  scale: (name: string, replicas: 0 | 1) => Promise<ScaleResult>;
}

const nameParams = {
  type: 'object',
  required: ['name'],
  properties: { name: { type: 'string', maxLength: 64 } },
} as const;

function toJson(row: ServiceRow) {
  return {
    name: row.name,
    controllable: row.controllable,
    replicas: row.replicas,
    state: row.state,
    detail: row.detail,
    version: row.version,
    config_version: row.configVersion,
    last_heartbeat_at: row.lastHeartbeatAt?.toISOString() ?? null,
    instances: row.instances.map((instance) => ({
      instance: instance.instance,
      state: instance.state,
      detail: instance.detail,
      version: instance.version,
      config_version: instance.configVersion,
      sent_at: instance.sentAt?.toISOString() ?? null,
    })),
  };
}

export function registerServiceRoutes(app: FastifyInstance, routes: ServiceRoutes): void {
  app.get('/api/services', async () => {
    const status = await routes.list();
    return {
      bus: status.bus,
      adapter: status.adapter,
      adapter_error: status.adapterError,
      services: status.services.map(toJson),
    };
  });

  for (const [action, replicas] of [
    ['start', 1],
    ['stop', 0],
  ] as const) {
    app.post<{ Params: { name: string } }>(
      `/api/services/:name/${action}`,
      { schema: { params: nameParams } },
      async (request, reply) => {
        try {
          return await routes.scale(request.params.name, replicas);
        } catch (error) {
          if (error instanceof UnknownService) return sendProblem(reply, 404, error.message);
          if (error instanceof ReadOnlyService) return sendProblem(reply, 409, error.message);
          if (error instanceof AdapterError) return sendProblem(reply, 502, `the cluster adapter failed: ${error.message}`);
          throw error;
        }
      },
    );
  }
}
