<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';

defineProps<{
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  submitting?: boolean;
  error?: string | null;
}>();
const emit = defineEmits<{ confirm: []; cancel: [] }>();

const cancelButton = ref<HTMLButtonElement | null>(null);
const dialog = ref<HTMLElement | null>(null);

onMounted(async () => {
  await nextTick();
  cancelButton.value?.focus();
});

// keep Tab inside the modal
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('cancel');
    return;
  }
  if (event.key !== 'Tab' || !dialog.value) return;
  const items = Array.from(dialog.value.querySelectorAll<HTMLElement>('button:not(:disabled)'));
  if (items.length === 0) return;
  const first = items[0]!;
  const last = items[items.length - 1]!;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
</script>

<template>
  <div
    class="backdrop"
    @keydown="onKeydown"
  >
    <div
      ref="dialog"
      class="dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-message"
    >
      <h2 id="confirm-title">
        {{ title }}
      </h2>
      <p id="confirm-message">
        {{ message }}
      </p>
      <p
        v-if="error"
        class="error"
        role="alert"
      >
        {{ error }}
      </p>
      <div class="actions">
        <button
          ref="cancelButton"
          type="button"
          class="btn"
          @click="emit('cancel')"
        >
          Cancel
        </button>
        <button
          type="button"
          class="btn"
          :class="danger ? 'btn-danger' : 'btn-primary'"
          :disabled="submitting"
          @click="emit('confirm')"
        >
          {{ submitting ? 'Working…' : confirmLabel }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
  background: var(--color-bg);
}

.dialog {
  width: 100%;
  max-width: 28rem;
  padding: var(--space-5);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-1);
}

h2 {
  margin: 0 0 var(--space-3);
  font-size: var(--font-size-body);
}

p {
  margin: 0 0 var(--space-4);
}

.error {
  color: var(--color-danger);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-3);
}
</style>
