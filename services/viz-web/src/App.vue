<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { Sample } from '@albertoriorda95/trajectory-proto';
import { Sample_Phase } from '@albertoriorda95/trajectory-proto';
import HistoryList from './components/HistoryList.vue';
import ReadoutPanel from './components/ReadoutPanel.vue';
import SampleTable from './components/SampleTable.vue';
import SceneView from './components/SceneView.vue';
import SummaryPanel from './components/SummaryPanel.vue';
import TimelineBar from './components/TimelineBar.vue';
import { shortId } from './viewer/format';
import { burnEndOf, lastTime } from './viewer/playback';
import { useCompareState } from './viewer/compareState';
import { useExportState } from './viewer/exportState';
import type { ExportFormat } from './api/history';
import { useHistoryState } from './viewer/historyState';
import { useLiveState } from './viewer/liveState';
import { usePlayback } from './viewer/usePlayback';

const mode = ref<'live' | 'history'>('live');
const live = useLiveState(() => mode.value === 'live');
onBeforeUnmount(live.stop);

const history = useHistoryState();
const exporter = useExportState();
watch(() => history.selectedId.value, () => exporter.reset());
watch(mode, () => exporter.reset());
function download(format: ExportFormat): void {
  const t = trajectory.value;
  if (t) void exporter.start(t.launchId, format);
}
const trajectory = computed(() => (mode.value === 'live' ? live.latest.value : history.trajectory.value));
const samples = computed<readonly Sample[]>(() => trajectory.value?.samples ?? []);

// B: the trajectory compared with A, only in History and only once A is loaded
const compare = useCompareState(() => history.selectedId.value);
const bTrajectory = computed(() => (mode.value === 'history' && trajectory.value ? compare.trajectory.value : null));
const comparing = computed(() => mode.value === 'history' && trajectory.value !== null && compare.bId.value !== '');
const samplesB = computed<readonly Sample[]>(() => bTrajectory.value?.samples ?? []);
const pb = usePlayback(samples, samplesB);
const burnEnd = computed(() => burnEndOf(samples.value, Sample_Phase.BURN, pb.tLast.value));
const burnEndB = computed(() => (bTrajectory.value ? burnEndOf(samplesB.value, Sample_Phase.BURN, pb.tLast.value) : null));
const endedA = computed(() => (comparing.value && pb.t.value >= lastTime(samples.value) ? lastTime(samples.value) : null));
const endedB = computed(() => (bTrajectory.value && pb.t.value >= lastTime(samplesB.value) ? lastTime(samplesB.value) : null));
const describe = (t: { launchId: string; flightTimeS: number; rangeM: number; maxHeightM: number }, n: number): string =>
  `${shortId(t.launchId)}: ${n} samples, flight time ${t.flightTimeS.toFixed(2)} s, range ${t.rangeM.toFixed(1)} m, max height ${t.maxHeightM.toFixed(1)} m`;
const label = computed(() => {
  const t = trajectory.value;
  if (!t) return '3D view of the trajectory: none yet';
  const b = bTrajectory.value;
  if (b) return `3D view comparing A ${describe(t, samples.value.length)} and B ${describe(b, samplesB.value.length)}`;
  return `3D view of trajectory ${describe(t, samples.value.length)}`;
});

// the sample table shows A or B
const tableOf = ref<'A' | 'B'>('A');
watch(bTrajectory, b => {
  if (!b) tableOf.value = 'A';
});
const tableSamples = computed(() => (tableOf.value === 'B' && bTrajectory.value ? samplesB.value : samples.value));
const tableIndex = computed(() => (tableOf.value === 'B' && bTrajectory.value ? pb.indexB.value : pb.index.value));

const list = ref<InstanceType<typeof HistoryList> | null>(null);
function selectRow(id: string): void {
  compare.announcement.value = '';
  // B's row becomes A: the comparison ends
  if (id === compare.bId.value) compare.stop();
  void history.select(id);
}
function stopComparing(): void {
  compare.stop();
  void nextTick(() => list.value?.focusRow(history.selectedId.value));
}
function backToList(): void {
  compare.stop(false);
  history.clearSelection();
}

function choose(m: 'live' | 'history'): void {
  mode.value = m;
  if (m === 'live') live.hasNew.value = false;
  else if (history.rows.value.length === 0 && !history.loading.value) void history.load();
}
// a trajectory shown again (back to Live) starts paused at 0
watch(mode, () => pb.rewind());
</script>

<template>
  <div class="page">
    <header class="header">
      <h1>Trajectory viewer</h1>
      <div
        class="toggle"
        role="group"
        aria-label="View"
      >
        <button
          type="button"
          :aria-pressed="mode === 'live'"
          @click="choose('live')"
        >
          Live<span
            v-if="live.hasNew.value"
            class="new"
          > new</span>
        </button>
        <button
          type="button"
          :aria-pressed="mode === 'history'"
          @click="choose('history')"
        >
          History
        </button>
      </div>
      <p
        class="status"
        :class="live.disconnected.value ? 'warn' : 'ok'"
      >
        {{ live.disconnected.value ? 'Live disconnected' : 'Live' }}
      </p>
    </header>

    <div
      class="sr-only"
      role="status"
      aria-live="polite"
    >
      {{ mode === 'history' && exporter.announcement.value ? exporter.announcement.value : mode === 'history' && compare.announcement.value ? compare.announcement.value : mode === 'history' && history.announcement.value ? history.announcement.value : live.announcement.value }}
    </div>
    <div
      v-if="live.toast.value"
      class="toast"
      data-testid="toast"
    >
      <span>{{ live.toast.value }}</span>
      <button
        type="button"
        @click="live.dismissToast()"
      >
        Dismiss
      </button>
    </div>

    <main class="grid">
      <div class="main">
        <SceneView
          :samples="samples"
          :samples-b="samplesB"
          :index="pb.index.value"
          :state="pb.state.value"
          :state-b="pb.stateB.value"
          :label="label"
          :disconnected="mode === 'live' && live.disconnected.value && trajectory !== null"
          :loading="mode === 'history' && history.trajectoryLoading.value"
          :error="mode === 'history' ? history.trajectoryError.value : ''"
          :empty-text="mode === 'live' ? 'Waiting for the first trajectory' : 'Select a launch'"
        />
        <p
          v-if="mode === 'history' && history.trajectoryError.value"
          class="back"
        >
          <button
            type="button"
            @click="backToList"
          >
            Back to the list
          </button>
        </p>
        <TimelineBar
          :t="pb.t.value"
          :t-last="pb.tLast.value"
          :burn-end="burnEnd"
          :burn-end-b="burnEndB"
          :playing="pb.playing.value"
          :disabled="samples.length === 0"
          :can-play="pb.canPlay.value"
          :speed="pb.speed.value"
          @play="pb.play"
          @pause="pb.pause"
          @rewind="pb.rewind"
          @seek="pb.seek"
          @step="pb.step"
          @step-seconds="pb.stepSeconds"
          @speed="v => (pb.speed.value = v)"
          @edge="pb.edge"
        />
      </div>
      <div class="side">
        <ReadoutPanel
          :state="pb.state.value"
          :total="samples.length"
          :tag="comparing ? 'A' : undefined"
          :launch-id="trajectory?.launchId"
          :ended-at="endedA"
        />
        <ReadoutPanel
          v-if="comparing"
          tag="B"
          :state="pb.stateB.value"
          :total="samplesB.length"
          :launch-id="compare.bId.value"
          :ended-at="endedB"
          :loading="compare.loading.value"
          :error="compare.error.value"
        >
          <template #actions>
            <div class="actions">
              <button
                v-if="compare.error.value"
                type="button"
                @click="compare.retry()"
              >
                Retry
              </button>
              <button
                type="button"
                @click="stopComparing"
              >
                Stop comparing
              </button>
            </div>
          </template>
        </ReadoutPanel>
        <SummaryPanel
          :trajectory="trajectory"
          :other="bTrajectory"
          :exportable="mode === 'history'"
          :busy-csv="exporter.busy.csv.value"
          :busy-json="exporter.busy.json.value"
          :export-error="exporter.error.value"
          @download="download"
        />
        <HistoryList
          v-if="mode === 'history'"
          ref="list"
          :can-compare="trajectory !== null"
          :compare-id="compare.bId.value"
          :rows="history.rows.value"
          :loading="history.loading.value"
          :loading-more="history.loadingMore.value"
          :error="history.error.value"
          :has-more="history.hasMore.value"
          :selected-id="history.selectedId.value"
          @select="selectRow"
          @compare="compare.start"
          @retry="history.load()"
          @more="history.loadMore()"
        />
      </div>
      <div class="wide">
        <SampleTable
          :samples="tableSamples"
          :index="tableIndex"
          :playing="pb.playing.value"
        >
          <template #toggle>
            <div
              v-if="bTrajectory"
              class="toggle table-toggle"
              role="group"
              aria-label="Table"
            >
              <span class="table-of">Table:</span>
              <button
                type="button"
                :aria-pressed="tableOf === 'A'"
                @click="tableOf = 'A'"
              >
                A
              </button>
              <button
                type="button"
                :aria-pressed="tableOf === 'B'"
                @click="tableOf = 'B'"
              >
                B
              </button>
            </div>
          </template>
        </SampleTable>
      </div>
    </main>
  </div>
</template>

<style scoped>
.page {
  padding: var(--space-4);
}
.header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  margin-bottom: var(--space-4);
}
h1 {
  margin: 0;
  font-size: var(--font-size-title);
  flex: 1 1 auto;
}
.toggle {
  display: flex;
  gap: var(--space-1);
}
.toggle button[aria-pressed='true'] {
  border-color: var(--color-accent);
  color: var(--color-accent);
}
.new {
  margin-left: var(--space-1);
  color: var(--color-warning);
}
.status {
  margin: 0;
  padding: var(--space-1) var(--space-3);
  border: 1px solid;
  border-radius: var(--radius-1);
}
.status.ok {
  color: var(--color-ok);
}
.status.warn {
  color: var(--color-warning);
}
.toast {
  position: fixed;
  top: var(--space-4);
  right: var(--space-4);
  z-index: 10;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  max-width: calc(100vw - var(--space-6));
  padding: var(--space-3);
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-1);
  background: var(--color-surface);
}
.grid {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: minmax(0, 1fr);
}
.main,
.wide {
  min-width: 0;
}
.side {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  align-content: start;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}
.table-toggle {
  align-items: center;
  margin-bottom: var(--space-2);
}
.table-of {
  color: var(--color-fg-muted);
  margin-right: var(--space-1);
}
.back {
  margin: var(--space-2) 0 0;
}
@media (min-width: 1100px) {
  .grid {
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  }
  .wide {
    grid-column: 1 / -1;
  }
}
</style>
