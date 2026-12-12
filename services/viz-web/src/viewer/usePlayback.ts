import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue';
import type { Sample } from '@albertoriorda95/trajectory-proto';
import { interpolateAt } from './interpolate';
import { advance, sharedTLast, stepTimeBoth } from './playback';

const NONE: readonly Sample[] = [];

/**
 * Playback of a sample list: t, speed, play/pause/rewind/seek, the interpolated state.
 * With `other` (the compared trajectory B) there is one clock for both: it runs to
 * the longer flight and the shorter one holds its last sample.
 */
export function usePlayback(samples: Ref<readonly Sample[]>, other?: Ref<readonly Sample[]>) {
  const second = computed(() => other?.value ?? NONE);
  const t = ref(0);
  const playing = ref(false);
  const tLast = computed(() => sharedTLast(samples.value, second.value));
  const speed = ref(1);
  const state = computed(() => interpolateAt(samples.value, t.value));
  const stateB = computed(() => interpolateAt(second.value, t.value));
  const index = computed(() => state.value?.index ?? 0);
  const indexB = computed(() => stateB.value?.index ?? 0);
  const canPlay = computed(() => samples.value.length > 1 || second.value.length > 1);
  let raf = 0;
  let last = 0;

  function frame(now: number): void {
    const r = advance(t.value, (now - last) / 1000, tLast.value, speed.value);
    last = now;
    t.value = r.t;
    if (r.ended) {
      playing.value = false;
      return;
    }
    raf = requestAnimationFrame(frame);
  }
  function play(): void {
    if (!canPlay.value) return;
    if (t.value >= tLast.value) t.value = 0;
    playing.value = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function pause(): void {
    playing.value = false;
    cancelAnimationFrame(raf);
  }
  function seek(v: number): void {
    t.value = Math.min(Math.max(0, v), tLast.value);
  }
  const stepSeconds = (d: number): void => seek(t.value + d);
  const rewind = (): void => seek(0);
  const step = (d: number): void => seek(stepTimeBoth(samples.value, second.value, t.value, d));
  const edge = (end: boolean): void => seek(end ? tLast.value : 0);

  // a new trajectory is shown paused at t = 0; ending the comparison keeps t (clamped)
  watch([samples, second], ([s, o], [ps, po]) => {
    pause();
    t.value = s === ps && o.length === 0 && po.length > 0 ? Math.min(t.value, tLast.value) : 0;
  });
  onBeforeUnmount(pause);

  return { t, tLast, index, indexB, state, stateB, speed, playing, canPlay, play, pause, seek, rewind, step, stepSeconds, edge };
}
