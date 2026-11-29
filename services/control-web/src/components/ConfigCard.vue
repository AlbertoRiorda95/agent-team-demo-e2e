<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  getConfig,
  putConfig,
  SaveError,
  type ConfigService,
  type ConfigUpdateValues,
  type Ros2PublisherValues,
  type PropagatorValues,
  type ServiceConfig,
  type StoreValues,
} from '../api/config';
import {
  parsePeers,
  validatePropagator,
  validateRos2,
  validateStore,
  type Errors,
} from '../validation';
import ConfirmDialog from './ConfirmDialog.vue';

const props = defineProps<{
  service: ConfigService;
  /** Ready replicas of the service; null while unknown (the table is loading or the adapter failed). */
  ready: number | null;
}>();

const TITLES: Record<ConfigService, string> = {
  propagator: 'Propagator config',
  store: 'Store config',
  'ros2-publisher': 'ROS2 publisher config',
};

type Result =
  | { kind: 'applied'; version: number }
  | { kind: 'refused'; message: string }
  | { kind: 'conflict'; message: string }
  | { kind: 'noconfirm'; message: string }
  | { kind: 'error'; message: string };

const loading = ref(true);
const loadError = ref<string | null>(null);
const config = ref<ServiceConfig | null>(null);
const saving = ref(false);
const result = ref<Result | null>(null);
const serverErrors = ref<Errors>({});
const confirmingPrefix = ref(false);
const saveButton = ref<HTMLButtonElement | null>(null);

// form state, as text so a half-typed number is not lost
const propagationTime = ref('');
const sampleStep = ref('');
const tablePrefix = ref('');
const dbUser = ref('');
const dbPassword = ref('');
const network = ref<'none' | 'domain'>('none');
const domainId = ref('');
const staticPeers = ref('');
const trajectoryTopic = ref('');

const inForce = computed(() => config.value?.in_force ?? null);
const shown = computed(() => (inForce.value?.values ?? config.value?.defaults) as Record<string, unknown> | undefined);
const version = computed(() => inForce.value?.config_version ?? 0);
const latestSet = computed(() => config.value?.latest_set ?? null);
const sentNotConfirmed = computed(() => latestSet.value !== null && latestSet.value.config_version > version.value);
const stopped = computed(() => props.ready === 0);
const prefixInForce = computed(() => String((shown.value as Partial<StoreValues> | undefined)?.table_prefix ?? ''));

const appliedAt = computed(() => {
  const at = inForce.value?.applied_at;
  return at ? new Date(at).toLocaleTimeString('en-GB', { hour12: false }) : null;
});

function fill(values: Record<string, unknown> | undefined): void {
  if (!values) return;
  if (props.service === 'propagator') {
    const v = values as unknown as PropagatorValues;
    propagationTime.value = String(v.propagation_time_s);
    sampleStep.value = String(v.sample_step_s);
  } else if (props.service === 'store') {
    tablePrefix.value = String((values as unknown as StoreValues).table_prefix ?? '');
    dbUser.value = '';
    dbPassword.value = '';
  } else {
    const v = values as unknown as Ros2PublisherValues;
    network.value = v.domain_id === null ? 'none' : 'domain';
    domainId.value = v.domain_id === null ? '' : String(v.domain_id);
    staticPeers.value = v.static_peers.join('\n');
    trajectoryTopic.value = v.trajectory_topic;
  }
}

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = null;
  try {
    config.value = await getConfig(props.service);
    fill(shown.value);
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : 'Could not load the config';
  } finally {
    loading.value = false;
  }
}

const clientErrors = computed<Errors>(() => {
  if (props.service === 'propagator') return validatePropagator(propagationTime.value, sampleStep.value);
  if (props.service === 'store') return validateStore(tablePrefix.value, dbUser.value, dbPassword.value);
  return validateRos2(network.value, domainId.value, staticPeers.value, trajectoryTopic.value);
});
const errors = computed<Errors>(() => ({ ...serverErrors.value, ...clientErrors.value }));
const invalid = computed(() => Object.keys(clientErrors.value).length > 0);

// an edit clears what the server said about the previous attempt
watch([propagationTime, sampleStep, tablePrefix, dbUser, dbPassword, network, domainId, staticPeers, trajectoryTopic], () => {
  serverErrors.value = {};
});

function values(): ConfigUpdateValues {
  if (props.service === 'propagator') {
    return { propagation_time_s: Number(propagationTime.value), sample_step_s: Number(sampleStep.value) };
  }
  if (props.service === 'store') {
    const base = { table_prefix: tablePrefix.value };
    return dbUser.value && dbPassword.value ? { ...base, db_user: dbUser.value, db_password: dbPassword.value } : base;
  }
  return {
    domain_id: network.value === 'none' ? null : Number(domainId.value),
    static_peers: network.value === 'none' ? [] : parsePeers(staticPeers.value),
    trajectory_topic: trajectoryTopic.value,
  };
}

function onSubmit(): void {
  if (invalid.value || stopped.value || saving.value) return;
  if (props.service === 'store' && tablePrefix.value !== prefixInForce.value) {
    confirmingPrefix.value = true;
    return;
  }
  void save();
}

function cancelPrefix(): void {
  confirmingPrefix.value = false;
  saveButton.value?.focus();
}

async function save(): Promise<void> {
  confirmingPrefix.value = false;
  saving.value = true;
  result.value = null;
  serverErrors.value = {};
  try {
    const saved = await putConfig(props.service, values());
    result.value = { kind: 'applied', version: saved.config_version };
    dbPassword.value = '';
    dbUser.value = '';
    try {
      config.value = await getConfig(props.service);
      fill(shown.value);
    } catch {
      // the save worked; the values in force refresh at the next load
    }
  } catch (e) {
    dbPassword.value = '';
    if (!(e instanceof SaveError)) {
      result.value = { kind: 'error', message: 'The request failed' };
    } else if (e.status === 422) {
      serverErrors.value = e.fields;
      result.value = { kind: 'error', message: e.message };
    } else if (e.status === 409) {
      result.value = /meanwhile/i.test(e.message)
        ? { kind: 'conflict', message: e.message }
        : { kind: 'refused', message: e.message };
    } else if (e.status === 504) {
      result.value = { kind: 'noconfirm', message: `No confirmation from ${props.service} within 5 s` };
      void getConfig(props.service).then((c) => (config.value = c)).catch(() => undefined);
    } else {
      result.value = { kind: 'error', message: e.message };
    }
  } finally {
    saving.value = false;
  }
}

function reload(): void {
  result.value = null;
  void load();
}

const announcement = computed(() => {
  const r = result.value;
  if (!r) return '';
  if (r.kind === 'applied') return `Applied as version ${r.version}`;
  return r.message;
});

const id = (name: string): string => `${props.service}-${name}`;
const describedBy = (name: string, hint = true): string =>
  [hint ? `${id(name)}-hint` : '', errors.value[name] ? `${id(name)}-error` : ''].filter(Boolean).join(' ');

onMounted(() => void load());
</script>

<template>
  <section
    class="card"
    :aria-labelledby="id('title')"
    :aria-busy="loading"
  >
    <h2 :id="id('title')">
      {{ TITLES[service] }}
    </h2>

    <div
      v-if="loading"
      class="skeleton"
      data-testid="config-skeleton"
    >
      <span class="bar" />
      <span class="bar" />
      <span class="bar" />
      <span class="sr-only">Loading the config of {{ service }}…</span>
    </div>

    <div
      v-else-if="loadError"
      class="problem"
      role="alert"
    >
      <p>{{ loadError }}</p>
      <button
        type="button"
        class="btn"
        @click="load"
      >
        Retry
      </button>
    </div>

    <form
      v-else
      novalidate
      @submit.prevent="onSubmit"
    >
      <p class="inforce">
        <template v-if="inForce">
          In force: version {{ version }}<template v-if="appliedAt">
            , applied at {{ appliedAt }}
          </template>
        </template>
        <template v-else>
          In force: version 0, defaults
        </template>
      </p>
      <p
        v-if="sentNotConfirmed && latestSet"
        class="note"
      >
        Sent as version {{ latestSet.config_version }}, not confirmed
        <template v-if="service === 'ros2-publisher'">
          . ros2-publisher applies its config from M5.
        </template>
      </p>

      <!-- propagator -->
      <template v-if="service === 'propagator'">
        <div class="field">
          <label :for="id('time')">Propagation time (s)</label>
          <input
            :id="id('time')"
            v-model="propagationTime"
            inputmode="decimal"
            :aria-invalid="errors.propagation_time_s ? 'true' : undefined"
            :aria-describedby="describedBy('propagation_time_s')"
          >
          <p
            :id="id('propagation_time_s-hint')"
            class="hint"
          >
            Above 0, at most 3600.
          </p>
          <p
            v-if="errors.propagation_time_s"
            :id="id('propagation_time_s-error')"
            class="field-error"
          >
            {{ errors.propagation_time_s }}
          </p>
        </div>
        <div class="field">
          <label :for="id('step')">Sample step (s)</label>
          <input
            :id="id('step')"
            v-model="sampleStep"
            inputmode="decimal"
            :aria-invalid="errors.sample_step_s ? 'true' : undefined"
            :aria-describedby="describedBy('sample_step_s')"
          >
          <p
            :id="id('sample_step_s-hint')"
            class="hint"
          >
            From 0.001 to 1; time / step at most 100000 samples.
          </p>
          <p
            v-if="errors.sample_step_s"
            :id="id('sample_step_s-error')"
            class="field-error"
          >
            {{ errors.sample_step_s }}
          </p>
        </div>
      </template>

      <!-- store -->
      <template v-else-if="service === 'store'">
        <div class="field">
          <label :for="id('prefix')">Table prefix</label>
          <input
            :id="id('prefix')"
            v-model="tablePrefix"
            autocomplete="off"
            :aria-invalid="errors.table_prefix ? 'true' : undefined"
            :aria-describedby="describedBy('table_prefix')"
          >
          <p
            :id="id('table_prefix-hint')"
            class="hint"
          >
            Empty or up to 16 characters: a-z, 0-9, _.
          </p>
          <p
            v-if="errors.table_prefix"
            :id="id('table_prefix-error')"
            class="field-error"
          >
            {{ errors.table_prefix }}
          </p>
        </div>
        <div class="field">
          <label :for="id('user')">DB user</label>
          <input
            :id="id('user')"
            v-model="dbUser"
            autocomplete="off"
            :aria-invalid="errors.db_user ? 'true' : undefined"
            :aria-describedby="describedBy('db_user')"
          >
          <p
            :id="id('db_user-hint')"
            class="hint"
          >
            Leave empty to keep the current credentials.
          </p>
          <p
            v-if="errors.db_user"
            :id="id('db_user-error')"
            class="field-error"
          >
            {{ errors.db_user }}
          </p>
        </div>
        <div class="field">
          <label :for="id('password')">DB password</label>
          <input
            :id="id('password')"
            v-model="dbPassword"
            type="password"
            autocomplete="new-password"
            :aria-invalid="errors.db_password ? 'true' : undefined"
            :aria-describedby="describedBy('db_password')"
          >
          <p
            :id="id('db_password-hint')"
            class="hint"
          >
            Leave empty to keep the current credentials. Never shown again.
          </p>
          <p
            v-if="errors.db_password"
            :id="id('db_password-error')"
            class="field-error"
          >
            {{ errors.db_password }}
          </p>
        </div>
      </template>

      <!-- ros2-publisher -->
      <template v-else>
        <fieldset class="field">
          <legend>ROS2 network</legend>
          <label class="radio">
            <input
              v-model="network"
              type="radio"
              :name="id('network')"
              value="none"
            >
            None
          </label>
          <label class="radio">
            <input
              v-model="network"
              type="radio"
              :name="id('network')"
              value="domain"
            >
            Domain
          </label>
        </fieldset>
        <template v-if="network === 'domain'">
          <div class="field">
            <label :for="id('domain')">Domain id</label>
            <input
              :id="id('domain')"
              v-model="domainId"
              inputmode="numeric"
              :aria-invalid="errors.domain_id ? 'true' : undefined"
              :aria-describedby="describedBy('domain_id')"
            >
            <p
              :id="id('domain_id-hint')"
              class="hint"
            >
              A whole number from 0 to 232.
            </p>
            <p
              v-if="errors.domain_id"
              :id="id('domain_id-error')"
              class="field-error"
            >
              {{ errors.domain_id }}
            </p>
          </div>
          <div class="field">
            <label :for="id('peers')">Static peers</label>
            <textarea
              :id="id('peers')"
              v-model="staticPeers"
              rows="3"
              :aria-invalid="errors.static_peers ? 'true' : undefined"
              :aria-describedby="describedBy('static_peers')"
            />
            <p
              :id="id('static_peers-hint')"
              class="hint"
            >
              One hostname or IPv4 address per line, at most 8.
            </p>
            <p
              v-if="errors.static_peers"
              :id="id('static_peers-error')"
              class="field-error"
            >
              {{ errors.static_peers }}
            </p>
          </div>
        </template>
        <div class="field">
          <label :for="id('topic')">Trajectory topic</label>
          <input
            :id="id('topic')"
            v-model="trajectoryTopic"
            autocomplete="off"
            :aria-invalid="errors.trajectory_topic ? 'true' : undefined"
            :aria-describedby="describedBy('trajectory_topic')"
          >
          <p
            :id="id('trajectory_topic-hint')"
            class="hint"
          >
            An absolute ROS2 name, for example /trajectory.
          </p>
          <p
            v-if="errors.trajectory_topic"
            :id="id('trajectory_topic-error')"
            class="field-error"
          >
            {{ errors.trajectory_topic }}
          </p>
        </div>
      </template>

      <p
        v-if="stopped"
        :id="id('stopped')"
        class="note"
      >
        Start {{ service }} to change its config
      </p>

      <div
        v-if="result && result.kind !== 'applied'"
        class="result result-bad"
        role="alert"
      >
        <p>{{ result.message }}</p>
        <p v-if="result.kind === 'noconfirm' && service === 'ros2-publisher'">
          ros2-publisher applies its config from M5.
        </p>
        <button
          v-if="result.kind === 'conflict'"
          type="button"
          class="btn"
          @click="reload"
        >
          Reload
        </button>
      </div>
      <p
        v-else-if="result"
        class="result result-ok"
      >
        Applied as version {{ result.version }}
      </p>

      <button
        ref="saveButton"
        type="submit"
        class="btn btn-primary"
        :disabled="invalid || stopped || saving"
        :aria-describedby="stopped ? id('stopped') : undefined"
      >
        {{ saving ? 'Saving…' : 'Save' }}
      </button>
    </form>

    <div
      class="sr-only"
      role="status"
      aria-live="polite"
    >
      {{ announcement }}
    </div>

    <ConfirmDialog
      v-if="confirmingPrefix"
      title="Start new tables?"
      message="A new prefix starts new, empty tables; the viewer's history shows only the prefix in force."
      confirm-label="Save new prefix"
      @confirm="save"
      @cancel="cancelPrefix"
    />
  </section>
</template>

<style scoped>
.card {
  min-width: 0;
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-1);
}

h2 {
  margin: 0 0 var(--space-3);
  font-size: var(--font-size-body);
}

p {
  margin: 0 0 var(--space-3);
}

.inforce,
.hint {
  color: var(--color-fg-muted);
}

.hint {
  margin: var(--space-1) 0 0;
}

.field {
  margin: 0 0 var(--space-4);
  padding: 0;
  border: 0;
}

label,
legend {
  display: block;
  margin-bottom: var(--space-1);
  padding: 0;
}

.radio {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 44px;
}

.radio input {
  width: 44px;
  height: 44px;
  margin: 0;
}

input:not([type='radio']),
textarea {
  display: block;
  width: 100%;
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  background: var(--color-bg);
  color: var(--color-fg);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-1);
  font: inherit;
}

[aria-invalid='true'] {
  border-color: var(--color-danger);
}

.field-error {
  margin: var(--space-1) 0 0;
  color: var(--color-danger);
}

.note {
  color: var(--color-warning);
}

.result {
  padding: var(--space-3);
  border: 1px solid currentcolor;
  border-radius: var(--radius-1);
}

.result p:last-child {
  margin-bottom: 0;
}

.result-ok {
  color: var(--color-ok);
}

.result-bad {
  color: var(--color-danger);
}

.problem {
  padding: var(--space-3);
  border: 1px solid var(--color-danger);
  border-radius: var(--radius-1);
  color: var(--color-danger);
}

.bar {
  display: block;
  height: var(--space-4);
  margin-bottom: var(--space-3);
  background: var(--color-border);
  border-radius: var(--radius-1);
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
