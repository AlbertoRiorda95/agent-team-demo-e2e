<script setup lang="ts">
import type { ExportFormat } from '../api/history';

defineProps<{ busyCsv: boolean; busyJson: boolean; error: string }>();
defineEmits<{ download: [format: ExportFormat] }>();
</script>

<template>
  <div
    class="export"
    data-testid="export-actions"
  >
    <div class="buttons">
      <button
        type="button"
        :disabled="busyCsv"
        :aria-busy="busyCsv"
        @click="$emit('download', 'csv')"
      >
        {{ busyCsv ? 'Preparing…' : 'Download CSV' }}
      </button>
      <button
        type="button"
        :disabled="busyJson"
        :aria-busy="busyJson"
        @click="$emit('download', 'json')"
      >
        {{ busyJson ? 'Preparing…' : 'Download JSON' }}
      </button>
    </div>
    <p
      v-if="error"
      class="error"
    >
      <span aria-hidden="true">⚠</span> {{ error }}
    </p>
  </div>
</template>

<style scoped>
.export {
  margin-top: var(--space-3);
}
.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.error {
  margin: var(--space-2) 0 0;
  color: var(--color-danger);
}
</style>
