// VR-36: the server writes its logs as structured JSON, one object per line,
// on stdout and stderr alike (docs/verification/README.md; the start-up error
// of docs/design/foundations.md). Runs the real entry point, src/main.ts, as a
// child process: the logger options and the start-up error path are main.ts's.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));

interface Run {
  code: number | null;
  lines: string[];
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

/** Runs main.ts; stops it with SIGTERM once a line contains `stopAt` (if given). */
async function runMain(env: Record<string, string>, stopAt?: string): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN], {
      // only what the test sets: no NATS_URL nor CONTROL_WEB_ADAPTER from the runner: the fake adapter
      env: { PATH: process.env.PATH ?? '', LOG_LEVEL: 'info', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let stopped = false;
    const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
    const collect = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      // one SIGTERM only: main.ts handles the first one (process.once)
      if (!stopped && stopAt !== undefined && output.includes(stopAt)) {
        stopped = true;
        child.kill('SIGTERM');
      }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.once('error', reject);
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code, lines: output.split('\n').filter((line) => line !== '') });
    });
  });
}

/** Each line parses alone as one JSON object (not an array, not a scalar). */
function parseEach(lines: string[]): Record<string, unknown>[] {
  return lines.map((line) => {
    const value: unknown = JSON.parse(line);
    expect(value, line).toBeTypeOf('object');
    expect(value, line).not.toBeNull();
    expect(Array.isArray(value), line).toBe(false);
    return value as Record<string, unknown>;
  });
}

describe('JSON-lines logs (VR-36)', () => {
  it('writes every line of a normal run, info and error alike, as one JSON object', async () => {
    const port = await freePort();
    const run = await runMain({ CONTROL_WEB_PORT: String(port) }, 'Server listening');

    expect(run.lines.length).toBeGreaterThan(0);
    const entries = parseEach(run.lines);
    // a normal line (info, 30) and an error line (50): NATS_URL is unset
    expect(entries).toContainEqual(expect.objectContaining({ level: 30, msg: expect.stringContaining('listening') }));
    expect(entries).toContainEqual(
      expect.objectContaining({ level: 50, msg: 'NATS_URL is not set: every state is unknown' }),
    );
    expect(run.code).toBe(0);
  }, 20_000);

  it('writes an invalid configuration at start-up as one JSON error line and exits 1', async () => {
    const run = await runMain({ CONTROL_WEB_PORT: 'abc' });

    expect(run.code).toBe(1);
    expect(run.lines).toHaveLength(1);
    expect(parseEach(run.lines)[0]).toMatchObject({
      level: 60,
      msg: 'CONTROL_WEB_PORT must be an integer between 1 and 65535, got "abc"',
    });
  }, 20_000);
});
