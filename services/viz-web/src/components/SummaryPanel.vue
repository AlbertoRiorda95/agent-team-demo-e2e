<script setup lang="ts">
import { computed } from 'vue';
import type { TrajectoryComputed } from '@albertoriorda95/trajectory-proto';
import type { ExportFormat } from '../api/history';
import ExportActions from './ExportActions.vue';
import { endReasonLabel, num, shortId, timeOf } from '../viewer/format';

const props = withDefaults(
  defineProps<{ trajectory: TrajectoryComputed | null; other?: TrajectoryComputed | null; exportable?: boolean; busyCsv?: boolean; busyJson?: boolean; exportError?: string }>(),
  { other: null, exportable: false, busyCsv: false, busyJson: false, exportError: '' },
);
defineEmits<{ download: [format: ExportFormat] }>();
const dash = '—';
function rowsOf(t: TrajectoryComputed | null): Array<[string, string]> {
  if (!t) return [];
  const r = t.request;
  return [
    ['Launch', shortId(t.launchId)],
    ['Received', timeOf(t.acceptedAt)],
    ['Computed', timeOf(t.computedAt)],
    ['Mass', r ? `${num(r.massKg)} kg` : dash],
    ['Position', r?.position ? `${num(r.position.xM, 1)}, ${num(r.position.yM, 1)}, ${num(r.position.zM, 1)} m` : dash],
    ['Azimuth', r ? `${num(r.azimuthDeg, 1)} °` : dash],
    ['Elevation', r ? `${num(r.elevationDeg, 1)} °` : dash],
    ['Force', r ? `${num(r.forceN)} N` : dash],
    ['Burn duration', r ? `${num(r.burnDurationS)} s` : dash],
    ['End reason', endReasonLabel(t.endReason)],
    ['Flight time', `${num(t.flightTimeS)} s`],
    ['Range', `${num(t.rangeM)} m`],
    ['Max height', `${num(t.maxHeightM)} m`],
  ];
}
const rows = computed(() => rowsOf(props.trajectory));
// comparing: the same fields side by side, no difference column
const pairs = computed(() => {
  const b = rowsOf(props.other);
  return rows.value.map(([k, v], i): [string, string, string] => [k, v, b[i]?.[1] ?? dash]);
});
</script>

<template>
  <section
    class="panel"
    aria-labelledby="summary-h"
  >
    <h2 id="summary-h">
      Summary
    </h2>
    <p
      v-if="!trajectory"
      class="empty"
    >
      No trajectory
    </p>
    <div
      v-else-if="other"
      class="scroll"
      tabindex="0"
      role="region"
      aria-label="Summary of A and B"
    >
      <table>
        <thead>
          <tr>
            <th scope="col">
              Field
            </th>
            <th scope="col">
              <span
                class="swatch a"
                aria-hidden="true"
              />A
            </th>
            <th scope="col">
              <span
                class="swatch b"
                aria-hidden="true"
              />B
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="[k, a, b] in pairs"
            :key="k"
          >
            <th scope="row">
              {{ k }}
            </th>
            <td>{{ a }}</td>
            <td>{{ b }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <dl v-else>
      <template
        v-for="[k, v] in rows"
        :key="k"
      >
        <dt>{{ k }}</dt>
        <dd>{{ v }}</dd>
      </template>
    </dl>
    <ExportActions
      v-if="exportable && trajectory"
      :busy-csv="busyCsv"
      :busy-json="busyJson"
      :error="exportError"
      @download="$emit('download', $event)"
    />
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
  margin: 0 0 var(--space-2);
  font-size: var(--font-size-body);
}
.empty {
  margin: 0;
  color: var(--color-fg-muted);
}
dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: var(--space-1) var(--space-3);
  margin: 0;
}
.scroll {
  overflow-x: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
}
th {
  padding: var(--space-1) var(--space-2);
  color: var(--color-fg-muted);
  font-weight: normal;
  text-align: left;
}
thead th {
  border-bottom: 1px solid var(--color-border);
}
td {
  padding: var(--space-1) var(--space-2);
  font-family: var(--font-mono);
  text-align: right;
  white-space: nowrap;
}
.swatch {
  display: inline-block;
  width: var(--space-3);
  height: var(--space-3);
  margin-right: var(--space-2);
  border-radius: var(--radius-1);
}
.swatch.a {
  background: var(--color-accent);
}
.swatch.b {
  background: var(--color-compare);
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
