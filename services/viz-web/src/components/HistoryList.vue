<script setup lang="ts">
import type { LaunchRow } from '../api/history';
import { endReasonShort, num, receivedLabel, shortId } from '../viewer/format';

const props = defineProps<{
  rows: readonly LaunchRow[];
  loading: boolean;
  loadingMore: boolean;
  error: string;
  hasMore: boolean;
  selectedId: string;
  /** A is loaded: the rows offer "Compare". */
  canCompare?: boolean;
  /** The launch compared with A (B), '' when there is none. */
  compareId?: string;
}>();
const emit = defineEmits<{ select: [id: string]; retry: []; more: []; compare: [id: string] }>();

const timeOf = (iso: string): string => receivedLabel(iso).slice(11, 19);
const nameOf = (r: LaunchRow): string => `launch ${shortId(r.launchId)} received ${timeOf(r.receivedAt)}`;

/** Focus the row of a launch (after "Stop comparing"). */
function focusRow(id: string): void {
  document.querySelector<HTMLElement>(`[data-launch-id="${CSS.escape(id)}"]`)?.focus();
}
defineExpose({ focusRow });

function compare(id: string): void {
  if (id !== props.compareId) emit('compare', id);
}
</script>

<template>
  <section
    class="panel"
    aria-labelledby="history-h"
    :aria-busy="loading || loadingMore"
  >
    <h2 id="history-h">
      History
    </h2>
    <div
      v-if="loading"
      class="skeleton"
      data-testid="history-loading"
    >
      <p class="muted">
        Loading the history…
      </p>
      <span
        v-for="n in 4"
        :key="n"
        class="bar"
        aria-hidden="true"
      />
    </div>
    <div
      v-else-if="error && rows.length === 0"
      role="alert"
    >
      <p class="error">
        {{ error }}
      </p>
      <button
        type="button"
        @click="emit('retry')"
      >
        Retry
      </button>
    </div>
    <p
      v-else-if="rows.length === 0"
      class="muted"
    >
      No stored launches yet
    </p>
    <template v-else>
      <div class="scroll">
        <table>
          <caption class="sr-only">
            Stored launches, newest first
          </caption>
          <thead>
            <tr>
              <th scope="col">
                Received at
              </th>
              <th scope="col">
                Mass
              </th>
              <th scope="col">
                Force
              </th>
              <th scope="col">
                Elevation
              </th>
              <th scope="col">
                Azimuth
              </th>
              <th scope="col">
                Burn
              </th>
              <th scope="col">
                Flight time
              </th>
              <th scope="col">
                Range
              </th>
              <th scope="col">
                Max height
              </th>
              <th scope="col">
                End reason
              </th>
              <th
                v-if="canCompare"
                scope="col"
              >
                Compare
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="r in rows"
              :key="r.launchId"
              :aria-selected="r.launchId === selectedId"
              :data-launch-id="r.launchId"
              tabindex="0"
              @click="emit('select', r.launchId)"
              @keydown.enter.prevent="emit('select', r.launchId)"
              @keydown.space.prevent="emit('select', r.launchId)"
            >
              <td>{{ receivedLabel(r.receivedAt) }}</td>
              <td>{{ num(r.request.massKg) }} kg</td>
              <td>{{ num(r.request.forceN) }} N</td>
              <td>{{ num(r.request.elevationDeg, 1) }} °</td>
              <td>{{ num(r.request.azimuthDeg, 1) }} °</td>
              <td>{{ num(r.request.burnDurationS) }} s</td>
              <td>{{ num(r.flightTimeS) }} s</td>
              <td>{{ num(r.rangeM) }} m</td>
              <td>{{ num(r.maxHeightM) }} m</td>
              <td>{{ endReasonShort(r.endReason) }}</td>
              <td v-if="canCompare">
                <span
                  v-if="r.launchId === selectedId && compareId"
                  class="tag"
                ><span
                  class="swatch a"
                  aria-hidden="true"
                />A</span>
                <template v-else-if="r.launchId !== selectedId">
                  <span
                    v-if="r.launchId === compareId"
                    class="tag"
                  ><span
                    class="swatch b"
                    aria-hidden="true"
                  />B</span>
                  <button
                    type="button"
                    class="compare"
                    :aria-disabled="r.launchId === compareId ? 'true' : undefined"
                    :aria-label="(r.launchId === compareId ? 'Comparing with ' : 'Compare with ') + nameOf(r)"
                    @click.stop="compare(r.launchId)"
                    @keydown.enter.stop
                    @keydown.space.stop
                  >
                    {{ r.launchId === compareId ? 'Comparing' : 'Compare' }}
                  </button>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div
        v-if="error"
        role="alert"
      >
        <p class="error">
          {{ error }}
        </p>
      </div>
      <button
        v-if="hasMore"
        type="button"
        class="more"
        :disabled="loadingMore"
        @click="emit('more')"
      >
        {{ loadingMore ? 'Loading…' : 'Load more' }}
      </button>
    </template>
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
.muted {
  margin: 0;
  color: var(--color-fg-muted);
}
.error {
  margin: 0 0 var(--space-2);
  color: var(--color-danger);
}
.scroll {
  overflow: auto;
  max-height: 24rem;
}
table {
  border-collapse: collapse;
  width: 100%;
  font-family: var(--font-mono);
  white-space: nowrap;
}
th,
td {
  padding: var(--space-2) var(--space-3);
  text-align: left;
}
th {
  color: var(--color-fg-muted);
  border-bottom: 1px solid var(--color-border);
}
tbody tr {
  cursor: pointer;
  min-height: 44px;
}
tbody tr td {
  height: 44px;
}
tbody tr[aria-selected='true'] {
  background: var(--color-bg);
  outline: 1px solid var(--color-accent);
}
.tag {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  margin-right: var(--space-2);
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
.compare[aria-disabled='true'] {
  color: var(--color-fg-muted);
  cursor: default;
}
.more {
  margin-top: var(--space-3);
}
.skeleton {
  display: grid;
  gap: var(--space-2);
}
.bar {
  height: var(--space-5);
  border-radius: var(--radius-1);
  background: var(--color-border);
}
</style>
