import { ref, type Ref } from 'vue';
import type { TrajectoryComputed } from '@albertoriorda95/trajectory-proto';
import { fetchTrajectory } from '../api/history';
import { shortId } from './format';

export interface CompareApi {
  trajectory(id: string): Promise<TrajectoryComputed>;
}

const defaultApi: CompareApi = { trajectory: id => fetchTrajectory(id) };
const message = (e: unknown): string => (e instanceof Error ? e.message : 'Unexpected error');

export interface CompareState {
  /** The launch compared with A (B); '' when there is no comparison. */
  bId: Ref<string>;
  trajectory: Ref<TrajectoryComputed | null>;
  loading: Ref<boolean>;
  error: Ref<string>;
  /** Text for the polite live region. */
  announcement: Ref<string>;
  /** "Compare" on a row: B becomes this launch (replaces the previous B). */
  start(id: string): Promise<void>;
  /** Fetch B again after an error. */
  retry(): Promise<void>;
  /** "Stop comparing", or any end of the comparison. */
  stop(announce?: boolean): void;
}

/** The compared trajectory B: its own fetch with the same stale-response guard as the history selection. */
export function useCompareState(aId: () => string, api: CompareApi = defaultApi): CompareState {
  const bId = ref('');
  const trajectory = ref<TrajectoryComputed | null>(null);
  const loading = ref(false);
  const error = ref('');
  const announcement = ref('');
  let latest = 0;

  async function start(id: string): Promise<void> {
    const mine = ++latest;
    bId.value = id;
    trajectory.value = null;
    error.value = '';
    loading.value = true;
    announcement.value = `Loading launch ${shortId(id)} to compare`;
    try {
      const t = await api.trajectory(id);
      if (mine !== latest) return;
      trajectory.value = t;
      announcement.value = `Comparing ${shortId(aId())} with ${shortId(id)}`;
    } catch (e) {
      if (mine !== latest) return;
      error.value = message(e);
      announcement.value = `Could not load B: ${error.value}`;
    } finally {
      if (mine === latest) loading.value = false;
    }
  }

  const retry = (): Promise<void> => (bId.value ? start(bId.value) : Promise.resolve());

  function stop(announce = true): void {
    const was = bId.value !== '';
    latest++;
    bId.value = '';
    trajectory.value = null;
    error.value = '';
    loading.value = false;
    announcement.value = announce && was ? 'Comparison ended' : '';
  }

  return { bId, trajectory, loading, error, announcement, start, retry, stop };
}
