import { ref, type Ref } from 'vue';
import { fetchExport, saveBlob, type ExportFile, type ExportFormat } from '../api/history';

export interface ExportState {
  busy: Record<ExportFormat, Ref<boolean>>;
  error: Ref<string>;
  announcement: Ref<string>;
  start(id: string, format: ExportFormat): Promise<void>;
  reset(): void;
}

/** The download of an export: one busy flag per format, one inline error. */
export function useExportState(
  get: typeof fetchExport = fetchExport,
  save: (f: ExportFile) => void = saveBlob,
): ExportState {
  const busy = { csv: ref(false), json: ref(false) };
  const error = ref('');
  const announcement = ref('');

  async function start(id: string, format: ExportFormat): Promise<void> {
    if (busy[format].value) return;
    busy[format].value = true;
    error.value = '';
    try {
      save(await get(id, format));
      announcement.value = `${format.toUpperCase()} downloaded`;
    } catch (e) {
      error.value = `Download failed: ${e instanceof Error ? e.message : String(e)}`;
      announcement.value = error.value;
    } finally {
      busy[format].value = false;
    }
  }
  function reset(): void {
    error.value = '';
    announcement.value = '';
  }
  return { busy, error, announcement, start, reset };
}
