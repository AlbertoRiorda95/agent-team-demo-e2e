// The kubectl adapter with a fake `kubectl` first on PATH
// (docs/design/control-panel.md > Test seams: Kubernetes adapter): the
// arguments, the parsing, timeouts and errors. A real cluster is M6.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KUBECTL_TIMEOUT_MS, KubectlCluster } from '../src/adapters/kubectl-cluster.ts';
import { AdapterError, type Logger } from '../src/application/ports.ts';
import { createServer } from '../src/server.ts';
import { FakeBus } from './fakes.ts';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));

describe('KubectlCluster', () => {
  let dir: string;
  let log: string;
  const savedPath = process.env.PATH;
  const logged: { msg: string; obj: object }[] = [];
  const logger: Logger = {
    info: () => {},
    warn: () => {},
    error: (obj, msg) => logged.push({ obj, msg }),
  };

  function calls(): string[] {
    return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean);
  }

  function cluster(timeoutMs?: number): KubectlCluster {
    return new KubectlCluster({ namespace: 'trajectory', logger, timeoutMs });
  }

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'fake-kubectl-'));
    log = join(dir, 'calls.log');
    // the fake is found on the PATH, like the real one in the image
    process.env.PATH = `${FIXTURES}${delimiter}${savedPath ?? ''}`;
    process.env.FAKE_KUBECTL_LOG = log;
  });

  afterAll(() => {
    process.env.PATH = savedPath;
    delete process.env.FAKE_KUBECTL_LOG;
    delete process.env.FAKE_KUBECTL_MODE;
    delete process.env.FAKE_KUBECTL_OUTPUT;
    rmSync(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    writeFileSync(log, '');
    logged.length = 0;
    process.env.FAKE_KUBECTL_MODE = 'ok';
    process.env.FAKE_KUBECTL_OUTPUT = join(FIXTURES, 'kubectl-get.json');
  });

  it('times out after 5 s by default', () => {
    expect(KUBECTL_TIMEOUT_MS).toBe(5000);
  });

  it('reads the replicas of the deployments and statefulsets as JSON', async () => {
    const replicas = await cluster().listReplicas();

    expect(calls()).toEqual(['[get][deployments,statefulsets][-n][trajectory][-o][json]']);
    expect(Object.fromEntries(replicas)).toEqual({
      api: { ready: 1, desired: 1 },
      // Kubernetes omits a zero readyReplicas
      propagator: { ready: 0, desired: 0 },
      store: { ready: 0, desired: 1 },
      postgres: { ready: 1, desired: 1 },
    });
  });

  it('scales a deployment to 0 and to 1', async () => {
    await cluster().scale('propagator', 0);
    await cluster().scale('propagator', 1);

    expect(calls()).toEqual([
      '[scale][deployment/propagator][--replicas=0][-n][trajectory]',
      '[scale][deployment/propagator][--replicas=1][-n][trajectory]',
    ]);
  });

  it('reads the default-replicas annotation as is, and leaves it out when absent or not a string', async () => {
    process.env.FAKE_KUBECTL_OUTPUT = join(FIXTURES, 'kubectl-get-annotated.json');
    const replicas = await cluster().listReplicas();

    expect(Object.fromEntries(replicas)).toEqual({
      propagator: { ready: 0, desired: 0, defaultReplicasAnnotation: '2' },
      store: { ready: 0, desired: 0, defaultReplicasAnnotation: 'two' },
      api: { ready: 0, desired: 0 },
      'viz-web': { ready: 0, desired: 0 },
    });
  });

  it('scales a deployment to any non-negative count, and refuses an invalid one without running kubectl', async () => {
    await cluster().scale('propagator', 2);
    await expect(cluster().scale('propagator', -1)).rejects.toThrow(new AdapterError('invalid replica count'));
    await expect(cluster().scale('propagator', 1.5)).rejects.toThrow(new AdapterError('invalid replica count'));

    expect(calls()).toEqual(['[scale][deployment/propagator][--replicas=2][-n][trajectory]']);
  });

  it('starts each deployment at its default-replicas annotation, 1 when absent or invalid', async () => {
    process.env.FAKE_KUBECTL_OUTPUT = join(FIXTURES, 'kubectl-get-annotated.json');
    const server = createServer({
      createBus: () => new FakeBus(),
      createCluster: (l) => new KubectlCluster({ namespace: 'trajectory', logger: l }),
      version: '0.0.0-test',
      heartbeatIntervalMs: 3_600_000,
    });
    try {
      for (const name of ['propagator', 'store', 'api', 'viz-web']) {
        const res = await server.app.inject({ method: 'POST', url: `/api/services/${name}/start` });
        expect(res.statusCode).toBe(200);
        // the annotation never reaches the page
        expect(res.json()).toEqual({ name, replicas: { ready: 0, desired: 0 } });
      }
      expect(calls().filter((c) => c.startsWith('[scale]'))).toEqual([
        '[scale][deployment/propagator][--replicas=2][-n][trajectory]',
        '[scale][deployment/store][--replicas=1][-n][trajectory]',
        '[scale][deployment/api][--replicas=1][-n][trajectory]',
        '[scale][deployment/viz-web][--replicas=1][-n][trajectory]',
      ]);

      const list = await server.app.inject({ method: 'GET', url: '/api/services' });
      expect(list.body).not.toContain('defaultReplicas');
    } finally {
      await server.close();
    }
  });

  it('turns a non-zero exit into an AdapterError without kubectl stderr, and logs stderr', async () => {
    process.env.FAKE_KUBECTL_MODE = 'fail';
    const error = await cluster()
      .listReplicas()
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AdapterError);
    expect((error as Error).message).toBe('kubectl get exited with code 1');
    expect((error as Error).message).not.toContain('abc123');
    expect(JSON.stringify(logged)).toContain('Forbidden');
  });

  it('turns a hanging kubectl into an AdapterError at the timeout', async () => {
    process.env.FAKE_KUBECTL_MODE = 'hang';
    const startedAt = Date.now();
    const error = await cluster(300)
      .scale('api', 0)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AdapterError);
    expect((error as Error).message).toBe('kubectl timed out after 0.3 s');
    expect(Date.now() - startedAt).toBeLessThan(3000);
  });

  it('turns output that is not a list into an AdapterError', async () => {
    process.env.FAKE_KUBECTL_MODE = 'garbage';
    await expect(cluster().listReplicas()).rejects.toThrow(new AdapterError('kubectl answered with unexpected output'));
  });

  it('turns a missing kubectl into an AdapterError', async () => {
    const missing = new KubectlCluster({ namespace: 'trajectory', logger, kubectl: join(dir, 'no-kubectl') });
    await expect(missing.listReplicas()).rejects.toThrow(new AdapterError('kubectl is not installed'));
  });

  it('serves GET /api/services and the start/stop routes through kubectl', async () => {
    const server = createServer({
      createBus: () => new FakeBus(),
      createCluster: (l) => new KubectlCluster({ namespace: 'trajectory', logger: l }),
      version: '0.0.0-test',
      heartbeatIntervalMs: 3_600_000,
    });
    try {
      const list = await server.app.inject({ method: 'GET', url: '/api/services' });
      expect(list.statusCode).toBe(200);
      expect(list.json()).toMatchObject({ adapter: 'kubernetes', adapter_error: null });

      const stop = await server.app.inject({ method: 'POST', url: '/api/services/api/stop' });
      expect(stop.statusCode).toBe(200);
      expect(calls()).toContain('[scale][deployment/api][--replicas=0][-n][trajectory]');

      process.env.FAKE_KUBECTL_MODE = 'fail';
      const failed = await server.app.inject({ method: 'GET', url: '/api/services' });
      expect(failed.statusCode).toBe(200);
      expect(failed.json()).toMatchObject({ adapter_error: 'kubectl get exited with code 1' });
      expect(failed.body).not.toContain('abc123');

      const refused = await server.app.inject({ method: 'POST', url: '/api/services/api/start' });
      expect(refused.statusCode).toBe(502);
      expect(refused.body).not.toContain('abc123');
    } finally {
      await server.close();
    }
  });
});
