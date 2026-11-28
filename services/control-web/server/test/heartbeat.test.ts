// The status.control-web heartbeat with a fake bus.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { timestampDate } from '@bufbuild/protobuf/wkt';
import { ServiceStatus_State } from '@albertoriorda95/trajectory-proto';
import { sendHeartbeat, startHeartbeat, type HeartbeatDeps } from '../src/application/heartbeat.ts';
import { createServer } from '../src/server.ts';
import { FakeBus, RecordingCluster, silentLogger } from './fakes.ts';

function deps(bus: FakeBus, overrides: Partial<HeartbeatDeps> = {}): HeartbeatDeps {
  return {
    bus,
    adapterError: () => undefined,
    logger: silentLogger,
    instance: 'pod-1',
    version: '1.2.3',
    clock: () => new Date('2026-11-28T10:00:00Z'),
    ...overrides,
  };
}

describe('status.control-web heartbeat', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports ok while subscribed and the adapter answers', async () => {
    const bus = new FakeBus();
    await sendHeartbeat(deps(bus));
    expect(bus.statuses).toHaveLength(1);
    const [status] = bus.statuses;
    expect(status?.service).toBe('control-web');
    expect(status?.instance).toBe('pod-1');
    expect(status?.version).toBe('1.2.3');
    expect(status?.state).toBe(ServiceStatus_State.OK);
    expect(status?.detail).toBe('');
    expect(status?.configVersion).toBe(0n);
    expect(timestampDate(status!.sentAt!).toISOString()).toBe('2026-11-28T10:00:00.000Z');
  });

  it('reports degraded while the status.* subscription is down', async () => {
    const bus = new FakeBus();
    bus.up = false;
    await sendHeartbeat(deps(bus));
    expect(bus.statuses[0]?.state).toBe(ServiceStatus_State.DEGRADED);
    expect(bus.statuses[0]?.detail).toMatch(/status\.\*/);
  });

  it('reports degraded while the last adapter call failed', async () => {
    const bus = new FakeBus();
    await sendHeartbeat(deps(bus, { adapterError: () => 'kubectl timed out after 5 s' }));
    expect(bus.statuses[0]?.state).toBe(ServiceStatus_State.DEGRADED);
    expect(bus.statuses[0]?.detail).toBe('cluster adapter: kubectl timed out after 5 s');
  });

  it('sends nothing while disconnected, and does not throw when sending fails', async () => {
    const bus = new FakeBus();
    bus.connected = false;
    await sendHeartbeat(deps(bus));
    expect(bus.statuses).toEqual([]);

    bus.connected = true;
    bus.failPublish = true;
    await expect(sendHeartbeat(deps(bus))).resolves.toBeUndefined();
  });

  it('sends one right away and then one every 5 s until stopped', async () => {
    vi.useFakeTimers();
    const bus = new FakeBus();
    const stop = startHeartbeat(deps(bus));
    await vi.advanceTimersByTimeAsync(0);
    expect(bus.statuses).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4999);
    expect(bus.statuses).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(bus.statuses).toHaveLength(2);
    stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(bus.statuses).toHaveLength(2);
  });

  it('follows the adapter state in the running server', async () => {
    const bus = new FakeBus();
    const cluster = new RecordingCluster();
    cluster.fail = 'kubectl get exited with code 1';
    vi.useFakeTimers();
    const server = createServer({
      createBus: () => bus,
      createCluster: () => cluster,
      version: '0.0.0-test',
      instance: 'cw-1',
    });
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(bus.statuses[0]?.state).toBe(ServiceStatus_State.OK);

      await server.app.inject({ method: 'GET', url: '/api/services' });
      await vi.advanceTimersByTimeAsync(5000);
      expect(bus.statuses[1]?.state).toBe(ServiceStatus_State.DEGRADED);

      cluster.fail = undefined;
      await server.app.inject({ method: 'GET', url: '/api/services' });
      await vi.advanceTimersByTimeAsync(5000);
      expect(bus.statuses[2]?.state).toBe(ServiceStatus_State.OK);
    } finally {
      await server.close();
    }
    expect(bus.closed).toBe(true);
  });
});
