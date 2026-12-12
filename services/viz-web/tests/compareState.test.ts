import { create } from '@bufbuild/protobuf';
import { SampleSchema, TrajectoryComputedSchema, type Sample, type TrajectoryComputed } from '@albertoriorda95/trajectory-proto';
import { expect, test } from 'vitest';
import { HistoryError } from '../src/api/history';
import { useCompareState, type CompareApi } from '../src/viewer/compareState';
import { interpolateAt } from '../src/viewer/interpolate';
import { burnEndOf, sharedTLast, stepTimeBoth } from '../src/viewer/playback';

const traj = (id: string): TrajectoryComputed => create(TrajectoryComputedSchema, { launchId: id });
const samplesAt = (...ts: number[]): Sample[] => ts.map((tS, seq) => create(SampleSchema, { seq, tS, xM: tS * 10 }));

function deferred() {
  const pending = new Map<string, { ok(t: TrajectoryComputed): void; fail(e: Error): void }>();
  const api: CompareApi = {
    trajectory: id =>
      new Promise((ok, fail) => {
        pending.set(id, { ok: t => ok(t), fail });
      }),
  };
  return { api, pending };
}

test('start loads B, announces the pair and keeps the id', async () => {
  const { api, pending } = deferred();
  const c = useCompareState(() => 'aaaaaaaa-1', api);
  const p = c.start('bbbbbbbb-2');
  expect(c.loading.value).toBe(true);
  expect(c.bId.value).toBe('bbbbbbbb-2');
  pending.get('bbbbbbbb-2')?.ok(traj('bbbbbbbb-2'));
  await p;
  expect(c.loading.value).toBe(false);
  expect(c.trajectory.value?.launchId).toBe('bbbbbbbb-2');
  expect(c.announcement.value).toBe('Comparing aaaaaaaa with bbbbbbbb');
});

test('rapid Compare: only the last response becomes B', async () => {
  const { api, pending } = deferred();
  const c = useCompareState(() => 'a', api);
  const first = c.start('b1');
  const second = c.start('b2');
  pending.get('b2')?.ok(traj('b2'));
  await second;
  pending.get('b1')?.ok(traj('b1'));
  await first;
  expect(c.bId.value).toBe('b2');
  expect(c.trajectory.value?.launchId).toBe('b2');
});

test('an error shows the detail, Retry fetches again, stop clears and announces', async () => {
  let fail = true;
  const c = useCompareState(
    () => 'a',
    {
      trajectory: async id => {
        if (fail) throw new HistoryError('No stored launch', 404);
        return traj(id);
      },
    },
  );
  await c.start('b');
  expect(c.error.value).toBe('No stored launch');
  expect(c.announcement.value).toBe('Could not load B: No stored launch');
  fail = false;
  await c.retry();
  expect(c.error.value).toBe('');
  expect(c.trajectory.value?.launchId).toBe('b');
  c.stop();
  expect(c.bId.value).toBe('');
  expect(c.trajectory.value).toBeNull();
  expect(c.announcement.value).toBe('Comparison ended');
});

test('stop drops a response still in flight', async () => {
  const { api, pending } = deferred();
  const c = useCompareState(() => 'a', api);
  const p = c.start('b');
  c.stop();
  pending.get('b')?.ok(traj('b'));
  await p;
  expect(c.trajectory.value).toBeNull();
  expect(c.bId.value).toBe('');
});

test('the shared clock runs to the longer flight, the shorter one is held at its end', () => {
  const a = samplesAt(0, 1, 2);
  const b = samplesAt(0, 2, 4, 6);
  expect(sharedTLast(a, b)).toBe(6);
  expect(sharedTLast(b, a)).toBe(6);
  expect(sharedTLast(a, [])).toBe(2);
  expect(interpolateAt(a, 3)?.x).toBe(20);
  expect(interpolateAt(a, 3)?.t).toBe(2);
  expect(interpolateAt(b, 3)?.x).toBe(30);
  expect(interpolateAt(b, 3)?.between).toBe(true);
});

test('stepping on the shared clock goes to the nearest sample of either trajectory', () => {
  const a = samplesAt(0, 1, 2);
  const b = samplesAt(0, 1.5, 4);
  expect(stepTimeBoth(a, b, 0, 1)).toBe(1);
  expect(stepTimeBoth(a, b, 1, 1)).toBe(1.5);
  expect(stepTimeBoth(a, b, 2, 1)).toBe(4);
  expect(stepTimeBoth(a, b, 4, 1)).toBe(4);
  expect(stepTimeBoth(a, b, 1.5, -1)).toBe(1);
  expect(stepTimeBoth(a, b, 0, -1)).toBe(0);
  expect(stepTimeBoth(a, [], 1, 1)).toBe(2);
});

test('the burn end is the first non-burn sample or the end', () => {
  const s = samplesAt(0, 1, 2);
  expect(burnEndOf(s, 99, 2)).toBe(0);
  expect(burnEndOf(s, 0, 7)).toBe(7);
  expect(burnEndOf([], 1, 7)).toBe(7);
});
