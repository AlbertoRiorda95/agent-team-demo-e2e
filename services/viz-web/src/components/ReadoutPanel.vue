<script setup lang="ts">
import { computed, useId } from 'vue';
import type { PlaybackState } from '../viewer/interpolate';
import { num, phaseLabel, shortId } from '../viewer/format';

const props = withDefaults(
  defineProps<{
    state?: PlaybackState;
    total: number;
    /** "A" or "B" when comparing: header "<tag> · <short id>" with its swatch. */
    tag?: 'A' | 'B';
    launchId?: string;
    /** The trajectory's own last time, when the shared clock is at or past it. */
    endedAt?: number | null;
    loading?: boolean;
    error?: string;
  }>(),
  { state: undefined, tag: undefined, launchId: '', endedAt: null, loading: false, error: '' },
);
const headingId = useId();
const title = computed(() => (props.tag ? `${props.tag} · ${shortId(props.launchId)}` : 'Readout'));
const dash = '—';
const speed = computed(() => (props.state ? Math.hypot(props.state.vx, props.state.vy, props.state.vz) : 0));
const where = computed(() => {
  const s = props.state;
  if (!s) return 'No sample';
  return s.between ? `between #${s.index} and #${s.index + 1} of ${props.total}` : `sample #${s.index} of ${props.total}`;
});
const rows = computed<Array<[string, string]>>(() => {
  const s = props.state;
  const f = (v: number | undefined, unit: string, d = 2) => (s && v !== undefined ? `${num(v, d)} ${unit}` : dash);
  return [
    ['t', f(s?.t, 's')],
    ['Position x (east)', f(s?.x, 'm')],
    ['Position y (north)', f(s?.y, 'm')],
    ['Position z (up)', f(s?.z, 'm')],
    ['Velocity vx', f(s?.vx, 'm/s')],
    ['Velocity vy', f(s?.vy, 'm/s')],
    ['Velocity vz', f(s?.vz, 'm/s')],
    ['Speed', s ? `${num(speed.value)} m/s` : dash],
    ['Height', f(s?.z, 'm')],
    ['Phase', s ? phaseLabel(s.phase) : dash],
  ];
});
</script>

<template>
  <section
    class="panel"
    :aria-labelledby="headingId"
    :aria-busy="loading"
    :data-testid="tag ? `readout-${tag}` : 'readout'"
  >
    <h2 :id="headingId">
      <span
        v-if="tag"
        class="swatch"
        :class="tag === 'B' ? 'b' : 'a'"
        aria-hidden="true"
      />{{ title }}
    </h2>
    <p
      v-if="loading"
      class="count"
    >
      Loading B…
    </p>
    <template v-else-if="error">
      <p class="error">
        Could not load B: {{ error }}
      </p>
    </template>
    <template v-else>
      <p class="count">
        {{ where }}
      </p>
      <p
        v-if="endedAt !== null"
        class="ended"
      >
        Ended at {{ num(endedAt) }} s
      </p>
    </template>
    <slot name="actions" />
    <dl v-if="!loading && !error">
      <template
        v-for="[k, v] in rows"
        :key="k"
      >
        <dt>{{ k }}</dt>
        <dd>{{ v }}</dd>
      </template>
    </dl>
  </section>
</template>

<style scoped>
.panel {
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
}
h2 {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0 0 var(--space-2);
  font-size: var(--font-size-body);
}
.swatch {
  width: var(--space-3);
  height: var(--space-3);
  border-radius: var(--radius-1);
}
.swatch.a {
  background: var(--color-accent);
}
.swatch.b {
  background: var(--color-compare);
}
.error {
  margin: 0 0 var(--space-2);
  color: var(--color-danger);
}
.ended {
  margin: 0 0 var(--space-2);
  color: var(--color-warning);
}
.count {
  margin: 0 0 var(--space-2);
  color: var(--color-fg-muted);
  font-family: var(--font-mono);
}
dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: var(--space-1) var(--space-3);
  margin: 0;
}
dt {
  color: var(--color-fg-muted);
}
dd {
  margin: 0;
  font-family: var(--font-mono);
  text-align: right;
}
</style>
