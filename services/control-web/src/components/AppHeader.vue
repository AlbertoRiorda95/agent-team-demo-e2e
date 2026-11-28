<script setup lang="ts">
defineProps<{ bus: 'connected' | 'disconnected' | null; adapter: 'kubernetes' | 'fake' | null }>();
</script>

<template>
  <header class="header">
    <h1>Control panel</h1>
    <div class="badges">
      <span
        v-if="bus === 'connected'"
        class="badge ok"
      >Bus connected</span>
      <span
        v-else-if="bus === 'disconnected'"
        class="badge danger"
      >Bus disconnected</span>
      <span
        v-if="adapter === 'kubernetes'"
        class="badge"
      >Kubernetes</span>
      <span
        v-else-if="adapter === 'fake'"
        class="badge warning"
      >Simulated: no Kubernetes</span>
    </div>
  </header>
</template>

<style scoped>
.header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin-bottom: var(--space-4);
}

h1 {
  margin: 0;
  font-size: var(--font-size-title);
}

.badges {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.badge {
  padding: 0 var(--space-2);
  border: 1px solid var(--color-fg-muted);
  border-radius: var(--radius-1);
  color: var(--color-fg-muted);
}

.ok {
  border-color: var(--color-ok);
  color: var(--color-ok);
}

.warning {
  border-color: var(--color-warning);
  color: var(--color-warning);
}

.danger {
  border-color: var(--color-danger);
  color: var(--color-danger);
}
</style>
