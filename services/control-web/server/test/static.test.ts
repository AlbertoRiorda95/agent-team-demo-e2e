// Serving the built UI at `/` (`@fastify/static`), next to the API routes.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';

describe('the built UI', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'control-web-dist-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Control panel</title>');
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('is served at /, and /api still answers problems', async () => {
    const app = buildApp({ uiDir: dir });
    try {
      const page = await app.inject({ method: 'GET', url: '/' });
      expect(page.statusCode).toBe(200);
      expect(page.headers['content-type']).toMatch(/^text\/html/);
      expect(page.body).toContain('Control panel');

      const missing = await app.inject({ method: 'GET', url: '/assets/nope.js' });
      expect(missing.statusCode).toBe(404);

      const api = await app.inject({ method: 'GET', url: '/api/nope' });
      expect(api.headers['content-type']).toMatch(/^application\/problem\+json/);
    } finally {
      await app.close();
    }
  });

  it('is not served when it is not built, and the server still starts', async () => {
    const app = buildApp({ uiDir: join(dir, 'missing') });
    try {
      expect((await app.inject({ method: 'GET', url: '/' })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
