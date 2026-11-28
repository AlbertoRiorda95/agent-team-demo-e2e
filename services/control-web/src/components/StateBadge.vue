<script setup lang="ts">
import { computed } from 'vue';
import type { ServiceState } from '../api/services';

const props = defineProps<{ state: ServiceState }>();
const LABELS: Record<ServiceState, string> = {
  ok: 'ok',
  degraded: 'degraded',
  down: 'down',
  unknown: 'unknown',
  not_monitored: 'not monitored',
};
const label = computed(() => LABELS[props.state]);
</script>

<template>
  <span
    class="badge"
    :class="`badge-${state}`"
  >{{ label }}</span>
</template>

<style scoped>
.badge {
  display: inline-block;
  padding: 0 var(--space-2);
  border: 1px solid currentcolor;
  border-radius: var(--radius-1);
  white-space: nowrap;
}

.badge-ok {
  color: var(--color-ok);
}

.badge-degraded {
  color: var(--color-warning);
}

.badge-down {
  color: var(--color-danger);
}

.badge-unknown,
.badge-not_monitored {
  color: var(--color-fg-muted);
}
</style>
