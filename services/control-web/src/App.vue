<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  ApiError,
  listServices,
  startService,
  stopService,
  type ServicesStatus,
} from './api/services';
import AppHeader from './components/AppHeader.vue';
import ConfirmDialog from './components/ConfirmDialog.vue';
import ConfigCard from './components/ConfigCard.vue';
import ServicesTable, { type Pending } from './components/ServicesTable.vue';

const REFRESH_MS = 5000;

const status = ref<ServicesStatus | null>(null);
const loading = ref(true);
const error = ref<string | null>(null);
const now = ref(Date.now());
const pending = ref<Record<string, Pending>>({});
const announcement = ref('');

const confirming = ref<{ name: string; action: 'start' | 'stop' } | null>(null);
const submitting = ref(false);
const dialogError = ref<string | null>(null);
let opener: HTMLElement | null = null;
let timer: ReturnType<typeof setInterval> | undefined;

const CONFIG_SERVICES = ['propagator', 'store', 'ros2-publisher'] as const;
function readyOf(name: string): number | null {
  return status.value?.services.find((s) => s.name === name)?.replicas?.ready ?? null;
}

const adapterFailed = computed(() => status.value?.adapter_error != null);
const bannerText = computed(() => {
  if (!status.value) return null;
  const parts: string[] = [];
  if (status.value.bus === 'disconnected') parts.push('Message bus disconnected: states are unknown.');
  if (status.value.adapter_error) parts.push(`Cluster unavailable: ${status.value.adapter_error}. Start and Stop are disabled.`);
  return parts.length ? parts.join(' ') : null;
});

function settlePending(data: ServicesStatus): void {
  const next: Record<string, Pending> = {};
  for (const [name, kind] of Object.entries(pending.value)) {
    const row = data.services.find((s) => s.name === name);
    if (!row?.replicas) continue; // adapter failed: stop waiting
    const done =
      kind === 'stopping' ? row.replicas.ready === 0 : row.replicas.ready >= 1 && row.state !== 'unknown';
    if (!done) next[name] = kind;
  }
  pending.value = next;
}

async function refresh(): Promise<void> {
  try {
    const data = await listServices();
    status.value = data;
    now.value = Date.now();
    settlePending(data);
    error.value = null;
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not load the services';
    if (status.value) announcement.value = `Refresh failed: ${error.value}`;
  } finally {
    loading.value = false;
  }
}

function retry(): void {
  loading.value = true;
  error.value = null;
  void refresh();
}

function ask(name: string, action: 'start' | 'stop'): void {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  dialogError.value = null;
  confirming.value = { name, action };
}

function close(): void {
  confirming.value = null;
  submitting.value = false;
  opener?.focus();
}

async function confirm(): Promise<void> {
  const target = confirming.value;
  if (!target) return;
  submitting.value = true;
  dialogError.value = null;
  try {
    await (target.action === 'stop' ? stopService(target.name) : startService(target.name));
    pending.value = { ...pending.value, [target.name]: target.action === 'stop' ? 'stopping' : 'starting' };
    announcement.value = `${target.action === 'stop' ? 'Stopping' : 'Starting'} ${target.name}`;
    close();
    await refresh();
  } catch (e) {
    submitting.value = false;
    dialogError.value = e instanceof ApiError ? e.message : 'The request failed';
  }
}

onMounted(() => {
  void refresh();
  timer = setInterval(() => void refresh(), REFRESH_MS);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <main class="page">
    <AppHeader
      :bus="status?.bus ?? null"
      :adapter="status?.adapter ?? null"
    />
    <p
      v-if="bannerText"
      class="banner"
      role="status"
    >
      {{ bannerText }}
    </p>
    <p
      v-if="error && status"
      class="banner"
      role="status"
    >
      Could not refresh: {{ error }}
    </p>
    <ServicesTable
      :rows="status?.services ?? null"
      :loading="loading"
      :error="error"
      :pending="pending"
      :actions-disabled="adapterFailed"
      :now="now"
      @start="(n) => ask(n, 'start')"
      @stop="(n) => ask(n, 'stop')"
      @retry="retry"
    />
    <section
      class="configs"
      aria-labelledby="configs-title"
    >
      <h2 id="configs-title">
        Config
      </h2>
      <div class="grid">
        <ConfigCard
          v-for="svc in CONFIG_SERVICES"
          :key="svc"
          :service="svc"
          :ready="readyOf(svc)"
        />
      </div>
    </section>
    <ConfirmDialog
      v-if="confirming"
      :title="confirming.action === 'stop' ? `Stop ${confirming.name}?` : `Start ${confirming.name}?`"
      :message="
        confirming.action === 'stop'
          ? `Stop ${confirming.name}? Launches wait in JetStream until it is started again.`
          : `Start ${confirming.name}? It is scaled to 1 replica.`
      "
      :confirm-label="confirming.action === 'stop' ? 'Stop' : 'Start'"
      :danger="confirming.action === 'stop'"
      :submitting="submitting"
      :error="dialogError"
      @confirm="confirm"
      @cancel="close"
    />
    <div
      class="sr-only"
      role="status"
      aria-live="polite"
    >
      {{ announcement }}
    </div>
  </main>
</template>

<style scoped>
.page {
  padding: var(--space-5) var(--space-4);
}

.configs {
  margin-top: var(--space-5);
}

.configs h2 {
  margin: 0 0 var(--space-3);
  font-size: var(--font-size-body);
}

.grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--space-4);
}

@media (min-width: 1100px) {
  .grid {
    grid-template-columns: repeat(3, 1fr);
  }
}

.banner {
  margin: 0 0 var(--space-4);
  padding: var(--space-3);
  border: 1px solid var(--color-warning);
  border-radius: var(--radius-1);
  color: var(--color-warning);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
