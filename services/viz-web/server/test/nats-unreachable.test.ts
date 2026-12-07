// NATS unreachable at start-up (docs/design/foundations.md: structured JSON
// error, retry with backoff; issue #204). Runs the real entry point,
// src/main.ts, as a child process with NATS_URL on a local port where nothing
// listens: every failed attempt writes one JSON error line, and SIGTERM ends
// the process with exit code 0 although NATS was never reachable.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const UNREACHABLE = 'NATS is unreachable, retrying';

interface Run {
  code: number | null;
  signal: NodeJS.Signals | null;
  entries: Record<string, unknown>[];
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => resolve(typeof address === 'object' && address !== null ? address.port : 0));
    });
  });
}

/** Runs main.ts and sends one SIGTERM once `attempts` unreachable lines are out. */
async function runUntilUnreachable(attempts: number): Promise<Run> {
  const [httpPort, natsPort] = [await freePort(), await freePort()];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN], {
      env: {
        PATH: process.env.PATH ?? '',
        LOG_LEVEL: 'info',
        VIZ_WEB_SERVER_PORT: String(httpPort),
        NATS_URL: `nats://127.0.0.1:${natsPort}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let stopped = false;
    // a hang on SIGTERM ends as a SIGKILL: code null, the test fails
    const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
    const collect = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      const seen = output.split(UNREACHABLE).length - 1;
      if (!stopped && seen >= attempts) {
        stopped = true;
        child.kill('SIGTERM');
      }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.once('error', reject);
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      const entries = output
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => parseLine(line));
      resolve({ code, signal, entries });
    });
  });
}

/** One JSON object per line; a line that is not JSON is kept as `raw`, and fails the checks below. */
function parseLine(line: string): Record<string, unknown> {
  try {
    return JSON.parse(line) as Record<string, unknown>;
  } catch {
    return { raw: line };
  }
}

describe('NATS unreachable at start-up', () => {
  it('writes one structured JSON error line for every failed connection attempt', async () => {
    const run = await runUntilUnreachable(2);

    expect(run.entries.filter((entry) => 'raw' in entry)).toEqual([]);
    const unreachable = run.entries.filter((entry) => entry.msg === UNREACHABLE);
    expect(unreachable.length).toBeGreaterThanOrEqual(2);
    for (const entry of unreachable) {
      expect(entry).toMatchObject({ level: 50, retry_in_ms: expect.any(Number), err: expect.any(Object) });
    }
  }, 20_000);

  it('stops retrying and exits with code 0 on SIGTERM', async () => {
    const run = await runUntilUnreachable(1);

    expect(run.signal).toBeNull();
    expect(run.code).toBe(0);
    expect(run.entries).toContainEqual(expect.objectContaining({ level: 30, msg: 'shutting down' }));
  }, 20_000);
});
