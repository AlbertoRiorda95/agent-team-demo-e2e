// RFC 9457 problem details, the error shape of every route under `/api`
// (server/openapi.yaml > Problem).
import { STATUS_CODES } from 'node:http';
import type { FastifyReply } from 'fastify';

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
}

export function problem(status: number, detail?: string): Problem {
  return { type: 'about:blank', title: STATUS_CODES[status] ?? 'Error', status, ...(detail ? { detail } : {}) };
}

/** Sends a problem; `extra` adds members (the `errors` of a ValidationProblem). */
export function sendProblem(
  reply: FastifyReply,
  status: number,
  detail?: string,
  extra: Record<string, unknown> = {},
): FastifyReply {
  return reply
    .code(status)
    .type('application/problem+json')
    .send({ ...problem(status, detail), ...extra });
}
