// `GET` and `PUT /api/config/{service}` (server/openapi.yaml).
import type { FastifyInstance, FastifyReply } from 'fastify';
import { BusUnavailable, VersionConflict } from '../application/ports.ts';
import {
  ConfigRefused,
  InvalidConfig,
  NoConfirmation,
  SealingUnavailable,
  UnknownConfigService,
  type ConfigSaved,
  type ServiceConfigView,
} from '../application/config.ts';
import { sendProblem } from './problem.ts';

export interface ConfigRoutes {
  get: (service: string) => Promise<ServiceConfigView>;
  put: (service: string, body: unknown) => Promise<ConfigSaved>;
}

const serviceParams = {
  type: 'object',
  required: ['service'],
  properties: { service: { type: 'string', maxLength: 64 } },
} as const;

function toJson(view: ServiceConfigView) {
  return {
    service: view.service,
    in_force:
      view.inForce === null
        ? null
        : {
            config_version: view.inForce.configVersion,
            applied_at: view.inForce.appliedAt.toISOString(),
            values: view.inForce.values,
          },
    latest_set:
      view.latestSet === null ? null : { config_version: view.latestSet.configVersion, values: view.latestSet.values },
    instances: view.instances.map((report) => ({
      instance: report.instance,
      config_version: report.configVersion,
      ok: report.ok,
      error: report.ok ? null : report.error,
      applied_at: report.appliedAt.toISOString(),
    })),
    defaults: view.defaults,
  };
}

/** The problem of a known error; undefined for an unexpected one (the error handler answers 500). */
function knownProblem(reply: FastifyReply, error: unknown): FastifyReply | undefined {
  if (error instanceof UnknownConfigService) return sendProblem(reply, 404, error.message);
  if (error instanceof InvalidConfig) return sendProblem(reply, 422, error.message, { errors: error.errors });
  if (error instanceof VersionConflict) return sendProblem(reply, 409, 'Config changed meanwhile, reload');
  if (error instanceof ConfigRefused) return sendProblem(reply, 409, error.message);
  if (error instanceof BusUnavailable) return sendProblem(reply, 503, `Message bus unavailable: ${error.message}`);
  if (error instanceof SealingUnavailable) return sendProblem(reply, 503, error.message);
  if (error instanceof NoConfirmation) return sendProblem(reply, 504, error.message);
  return undefined;
}

export function registerConfigRoutes(app: FastifyInstance, routes: ConfigRoutes): void {
  app.get<{ Params: { service: string } }>(
    '/api/config/:service',
    { schema: { params: serviceParams } },
    async (request, reply) => {
      try {
        return toJson(await routes.get(request.params.service));
      } catch (error) {
        const sent = knownProblem(reply, error);
        if (sent === undefined) throw error;
        return sent;
      }
    },
  );

  app.put<{ Params: { service: string }; Body: unknown }>(
    '/api/config/:service',
    { schema: { params: serviceParams } },
    async (request, reply) => {
      try {
        const saved = await routes.put(request.params.service, request.body);
        return { config_version: saved.configVersion, applied: saved.applied };
      } catch (error) {
        const sent = knownProblem(reply, error);
        if (sent === undefined) throw error;
        return sent;
      }
    },
  );
}
