// The Fastify application of the control-web server, without listening:
// server.ts wires it to the bus and the cluster adapter and main.ts starts it;
// the tests drive it through `inject` or a random port. Routes follow
// server/openapi.yaml.
import { existsSync } from 'node:fs';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import fastifyStatic from '@fastify/static';
import { sendProblem } from './http/problem.ts';
import { registerConfigRoutes, type ConfigRoutes } from './http/config-routes.ts';
import { registerServiceRoutes, type ServiceRoutes } from './http/service-routes.ts';

export interface Health {
  status: 'ok';
}

export interface AppOptions {
  /** The use cases behind `/api/services`; the routes are not there without them. */
  services?: ServiceRoutes;
  /** The use cases behind `/api/config/{service}`; the routes are not there without them. */
  config?: ConfigRoutes;
  /** The built UI (`services/control-web/dist`), served at `/`; not served when the folder does not exist. */
  uiDir?: string;
  /** Fastify logger option: JSON logs in production, off in the tests. */
  logger?: FastifyServerOptions['logger'];
}

const healthSchema = {
  response: {
    200: {
      type: 'object',
      required: ['status'],
      additionalProperties: false,
      properties: { status: { type: 'string', enum: ['ok'] } },
    },
  },
} as const;

/**
 * True when a browser sent the request from another site. The API has no
 * authentication (one user, inside minikube), so a page on another site must
 * not be able to start or stop services with a plain cross-site POST (CSRF).
 * Requests without an Origin header (curl, the probes) pass.
 */
function isCrossSite(origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined) return false;
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isApi(url: string): boolean {
  return url === '/api' || url.startsWith('/api/') || url.startsWith('/api?');
}

export function buildApp(options: AppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });

  // Liveness for the Kubernetes probes: the process is up and serving.
  app.get('/healthz', { schema: healthSchema }, async (): Promise<Health> => ({ status: 'ok' }));

  app.addHook('onRequest', async (request, reply) => {
    if (!UNSAFE_METHODS.has(request.method) || !isApi(request.url)) return;
    if (isCrossSite(request.headers.origin, request.headers.host)) {
      request.log.warn({ origin: request.headers.origin, url: request.url }, 'cross-site request refused');
      return sendProblem(reply, 403, 'cross-site requests are refused');
    }
  });

  if (options.services !== undefined) registerServiceRoutes(app, options.services);
  if (options.config !== undefined) registerConfigRoutes(app, options.config);

  if (options.uiDir !== undefined) {
    if (existsSync(options.uiDir)) {
      void app.register(fastifyStatic, { root: options.uiDir, prefix: '/' });
    } else {
      app.log.warn({ ui_dir: options.uiDir }, 'the UI is not built: / is not served');
    }
  }

  app.setNotFoundHandler((request, reply) => {
    const message = `Route ${request.method} ${request.url.split('?')[0]} not found`;
    if (isApi(request.url)) return sendProblem(reply, 404, message);
    return reply.code(404).send({ statusCode: 404, error: 'Not Found', message });
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode !== undefined && error.statusCode >= 400 ? error.statusCode : 500;
    if (status >= 500) request.log.error({ err: error }, 'request failed');
    if (isApi(request.url)) {
      return sendProblem(reply, status, status >= 500 ? 'internal error, see the server log' : error.message);
    }
    return reply.code(status).send({
      statusCode: status,
      error: status >= 500 ? 'Internal Server Error' : error.name,
      message: status >= 500 ? 'internal error' : error.message,
    });
  });

  return app;
}
