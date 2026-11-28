<script setup lang="ts">
import type { ServiceRow } from '../api/services';
import StateBadge from './StateBadge.vue';

export type Pending = 'starting' | 'stopping';

const props = defineProps<{
  rows: ServiceRow[] | null;
  loading: boolean;
  error: string | null;
  pending: Record<string, Pending>;
  actionsDisabled: boolean;
  now: number;
}>();
const emit = defineEmits<{ start: [name: string]; stop: [name: string]; retry: [] }>();

function replicas(row: ServiceRow): string {
  return row.replicas ? `${row.replicas.ready}/${row.replicas.desired}` : '—';
}

function age(row: ServiceRow): string {
  if (!row.last_heartbeat_at) return '—';
  const seconds = Math.max(0, Math.round((props.now - Date.parse(row.last_heartbeat_at)) / 1000));
  return `${seconds} s ago`;
}

function isStopped(row: ServiceRow): boolean {
  return row.replicas !== null && row.replicas.desired === 0;
}
</script>

<template>
  <section aria-labelledby="services-title">
    <h2 id="services-title">
      Services
    </h2>
    <div
      v-if="error && !rows"
      class="error"
      role="alert"
    >
      <p>{{ error }}</p>
      <button
        type="button"
        class="btn"
        @click="emit('retry')"
      >
        Retry
      </button>
    </div>
    <div
      v-else
      class="scroll"
      role="region"
      aria-label="Services table"
      tabindex="0"
    >
      <table :aria-busy="loading">
        <thead>
          <tr>
            <th scope="col">
              Service
            </th>
            <th scope="col">
              Replicas
            </th>
            <th scope="col">
              State
            </th>
            <th scope="col">
              Detail
            </th>
            <th scope="col">
              Version
            </th>
            <th scope="col">
              Config version
            </th>
            <th scope="col">
              Last heartbeat
            </th>
            <th scope="col">
              Action
            </th>
          </tr>
        </thead>
        <tbody
          v-if="loading && !rows"
          data-testid="skeleton"
        >
          <tr
            v-for="n in 8"
            :key="n"
            class="skeleton"
          >
            <td
              v-for="c in 8"
              :key="c"
            >
              <span
                class="bar"
                aria-hidden="true"
              />
            </td>
          </tr>
        </tbody>
        <tbody v-else>
          <tr
            v-for="row in rows"
            :key="row.name"
          >
            <th scope="row">
              {{ row.name }}
            </th>
            <td>{{ replicas(row) }}</td>
            <td><StateBadge :state="row.state" /></td>
            <td>{{ row.detail ?? '—' }}</td>
            <td>{{ row.version ?? '—' }}</td>
            <td>{{ row.config_version ?? '—' }}</td>
            <td>{{ age(row) }}</td>
            <td>
              <span
                v-if="!row.controllable"
                class="muted"
              >Read-only</span>
              <button
                v-else-if="pending[row.name]"
                type="button"
                class="btn"
                disabled
              >
                {{ pending[row.name] === 'starting' ? 'Starting…' : 'Stopping…' }}
              </button>
              <button
                v-else-if="isStopped(row)"
                type="button"
                class="btn btn-primary"
                :disabled="actionsDisabled"
                :aria-label="`Start ${row.name}`"
                @click="emit('start', row.name)"
              >
                Start
              </button>
              <button
                v-else
                type="button"
                class="btn btn-danger"
                :disabled="actionsDisabled || row.replicas === null"
                :aria-label="`Stop ${row.name}`"
                @click="emit('stop', row.name)"
              >
                Stop
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
h2 {
  margin: 0 0 var(--space-3);
  font-size: var(--font-size-body);
}

.scroll {
  overflow-x: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-1);
}

table {
  width: 100%;
  border-collapse: collapse;
  background: var(--color-surface);
}

th,
td {
  padding: var(--space-2) var(--space-3);
  text-align: left;
  white-space: nowrap;
  border-bottom: 1px solid var(--color-border);
}

thead th {
  color: var(--color-fg-muted);
  font-weight: normal;
}

tbody th {
  font-weight: normal;
}

.muted {
  color: var(--color-fg-muted);
}

.bar {
  display: block;
  height: var(--space-4);
  min-width: var(--space-5);
  background: var(--color-border);
  border-radius: var(--radius-1);
}

.error {
  padding: var(--space-4);
  border: 1px solid var(--color-danger);
  border-radius: var(--radius-1);
}

.error p {
  margin: 0 0 var(--space-3);
  color: var(--color-danger);
}
</style>
