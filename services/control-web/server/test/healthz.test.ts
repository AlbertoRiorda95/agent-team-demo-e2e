import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';

describe('GET /healthz', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = buildApp();
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('answers 200 {"status":"ok"} as server/openapi.yaml says', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('answers 404 with the error shape for an unknown route', async () => {
    const res = await app.inject({ method: 'GET', url: '/nope' });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      statusCode: 404,
      error: 'Not Found',
      message: 'Route GET /nope not found',
    });
  });

  it('answers 404 for a method the route does not have', async () => {
    const res = await app.inject({ method: 'POST', url: '/healthz' });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ statusCode: 404, error: 'Not Found' });
  });

  it('answers a problem body for an unknown route under /api', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/nope?x=1' });

    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.json()).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'Route GET /api/nope not found',
    });
  });
});

describe('the server over a real socket', () => {
  it('serves /healthz on a random port', async () => {
    const app = buildApp();
    try {
      const address = await app.listen({ host: '127.0.0.1', port: 0 });
      const res = await fetch(`${address}/healthz`);

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: 'ok' });
    } finally {
      await app.close();
    }
  });
});

describe('loadConfig', () => {
  it('defaults to port 5174, no NATS and the fake adapter', () => {
    expect(loadConfig({})).toEqual({
      host: '0.0.0.0',
      port: 5174,
      natsUrl: undefined,
      adapter: 'fake',
      kubeNamespace: undefined,
      storeConfigKey: undefined,
    });
  });

  it('reads CONTROL_WEB_PORT and NATS_URL', () => {
    const config = loadConfig({ CONTROL_WEB_PORT: '8080', NATS_URL: 'nats://nats:4222' });
    expect(config.port).toBe(8080);
    expect(config.natsUrl).toBe('nats://nats:4222');
  });

  it.each(['abc', '0', '70000', '80.5'])('rejects CONTROL_WEB_PORT=%s', (value) => {
    expect(() => loadConfig({ CONTROL_WEB_PORT: value })).toThrow(/CONTROL_WEB_PORT/);
  });

  it('reads the kubernetes adapter with its namespace', () => {
    const config = loadConfig({ CONTROL_WEB_ADAPTER: 'kubernetes', KUBE_NAMESPACE: 'trajectory' });
    expect(config.adapter).toBe('kubernetes');
    expect(config.kubeNamespace).toBe('trajectory');
  });

  it('rejects an unknown adapter', () => {
    expect(() => loadConfig({ CONTROL_WEB_ADAPTER: 'docker' })).toThrow(/CONTROL_WEB_ADAPTER/);
  });

  it.each([undefined, '', 'Bad_Name', '-x', 'a;rm'])('rejects KUBE_NAMESPACE=%s with the kubernetes adapter', (ns) => {
    expect(() => loadConfig({ CONTROL_WEB_ADAPTER: 'kubernetes', KUBE_NAMESPACE: ns })).toThrow(/KUBE_NAMESPACE/);
  });

  it('reads STORE_CONFIG_KEY as 32 bytes', () => {
    const key = randomBytes(32);
    expect(Buffer.from(loadConfig({ STORE_CONFIG_KEY: key.toString('base64') }).storeConfigKey!)).toEqual(key);
  });

  it.each(['not base64!', randomBytes(16).toString('base64'), randomBytes(33).toString('base64')])(
    'rejects a STORE_CONFIG_KEY that is not 32 bytes, without its value in the message',
    (value) => {
      expect(() => loadConfig({ STORE_CONFIG_KEY: value })).toThrow(/STORE_CONFIG_KEY must be the base64 of 32 bytes/);
      try {
        loadConfig({ STORE_CONFIG_KEY: value });
      } catch (error) {
        expect((error as Error).message).not.toContain(value);
      }
    },
  );
});
