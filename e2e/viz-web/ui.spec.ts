// e2e/viz-web/ui.spec.ts: the Viewer page (docs/design/viewer.md) in every
// state of the Live view. /api/live is replaced by a controllable fake
// EventSource (page.addInitScript), so every state is reachable without a backend.
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

type Fake = { emit(type: string, data: unknown, id?: string): void; error(): void };
declare global {
  interface Window {
    __es: Fake;
  }
}

const sample = (seq: number, t: number, x: number, z: number, phase: string) => ({
  seq,
  t_s: t,
  x_m: x,
  y_m: x / 2,
  z_m: z,
  vx_mps: 10,
  vy_mps: 5,
  vz_mps: 20 - 10 * t,
  phase,
});

function trajectory(id: string, count: number) {
  const samples = Array.from({ length: count }, (_, i) =>
    sample(i, i * 0.1, i, Math.max(0, 2 * i - 0.1 * i * i), i < 5 ? 'PHASE_BURN' : 'PHASE_BALLISTIC'),
  );
  return {
    launch_id: id,
    accepted_at: '2026-11-28T10:00:00.123Z',
    computed_at: '2026-11-28T10:00:00.456Z',
    request: {
      mass_kg: 1,
      position: { x_m: 0, y_m: 0, z_m: 0 },
      azimuth_deg: 45,
      elevation_deg: 60,
      force_n: 100,
      burn_duration_s: 0.5,
    },
    end_reason: 'END_REASON_GROUND',
    flight_time_s: (count - 1) * 0.1,
    max_height_m: 20,
    range_m: count,
    samples,
  };
}

const ID1 = '6f1c2a52-8a43-4d61-9a0e-5b1d1b8f6c21';
const ID2 = '9a8b7c6d-1111-4222-8333-444455556666';

async function install(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const listeners = new Map<string, Array<(e: { data: string; lastEventId: string }) => void>>();
    class FakeES {
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        setTimeout(() => this.onopen?.(), 0);
      }
      addEventListener(type: string, l: (e: { data: string; lastEventId: string }) => void) {
        listeners.set(type, [...(listeners.get(type) ?? []), l]);
      }
      close() {}
    }
    (window as unknown as { EventSource: unknown }).EventSource = FakeES;
    window.__es = {
      emit: (type, data, id = '') =>
        (listeners.get(type) ?? []).forEach(l => l({ data: JSON.stringify(data), lastEventId: id })),
      error: () => {
        // the page's EventSource instance is the one that registered the listeners
        (window as unknown as { __last: { onerror: (() => void) | null } }).__last?.onerror?.();
      },
    };
    const Orig = FakeES;
    (window as unknown as { EventSource: unknown }).EventSource = class extends Orig {
      constructor() {
        super();
        (window as unknown as { __last: unknown }).__last = this;
      }
    };
  });
}

async function checks(page: Page, name: string, info: import('@playwright/test').TestInfo) {
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect.soft(overflow, 'horizontal scroll in px').toBeLessThanOrEqual(0);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect.soft(axe.violations.map(v => `${v.id}: ${v.help}`), 'accessibility (axe)').toEqual([]);
  if (info.project.use.hasTouch) {
    const small = await page.$$eval('button, [role=button], select, input:not([type=hidden])', els =>
      els
        .filter(e => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && (r.width < 44 || r.height < 44);
        })
        .map(e => e.outerHTML.slice(0, 80)),
    );
    expect.soft(small, 'touch targets under 44 px').toEqual([]);
  }
}

async function open(page: Page) {
  await install(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Trajectory viewer' })).toBeVisible();
}

const connect = (page: Page) => page.evaluate(() => window.__es.emit('bus', { nats: 'connected' }));
const send = (page: Page, t: unknown, id: string) => page.evaluate(([t, id]) => window.__es.emit('trajectory', t, id), [t, id] as const);

test('empty: waiting for the first trajectory', async ({ page }, info) => {
  await open(page);
  await connect(page);
  await expect(page.getByText('Waiting for the first trajectory')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play' })).toBeDisabled();
  await checks(page, 'empty', info);
});

test('success: replay on connect, playback, keyboard, no toast', async ({ page }, info) => {
  await open(page);
  await connect(page);
  await send(page, trajectory(ID1, 30), ID1);
  await expect(page.getByText('sample #0 of 30')).toBeVisible();
  await expect(page.getByTestId('toast')).toHaveCount(0);
  await expect(page.getByRole('img', { name: /3D view of trajectory 6f1c2a52/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled();

  const scrub = page.getByRole('slider', { name: 'Playback time' });
  await scrub.focus();
  await page.keyboard.press('ArrowRight');
  await expect(scrub).toHaveAttribute('aria-valuetext', 't = 0.10 s');
  await expect(page.getByText('sample #1 of 30')).toBeVisible();
  await page.keyboard.press('End');
  await expect(page.getByText('sample #29 of 30')).toBeVisible();
  await page.keyboard.press('Home');
  await expect(page.getByText('sample #0 of 30')).toBeVisible();
  await expect(page.locator('tr[aria-current="true"]')).toContainText('0');

  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: 'Rewind' }).click();
  await expect(page.getByText('sample #0 of 30')).toBeVisible();
  await checks(page, 'success', info);

  await page.getByRole('button', { name: 'Reset view' }).click();
});

test('playback runs to the end and stops', async ({ page }) => {
  await open(page);
  await connect(page);
  await send(page, trajectory(ID1, 6), ID1);
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText('sample #5 of 6')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});

test('a new live trajectory shows the toast and the live region, focus unchanged', async ({ page }, info) => {
  await open(page);
  await connect(page);
  await send(page, trajectory(ID1, 30), ID1);
  await page.getByRole('slider', { name: 'Playback time' }).focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(400);
  await send(page, trajectory(ID2, 20), ID2);
  const toast = page.getByTestId('toast');
  await expect(toast).toContainText(/New trajectory 9a8b7c6d at \d\d:\d\d:\d\d: playback reset to 0/);
  await expect(page.getByRole('status')).toContainText('New trajectory 9a8b7c6d');
  await expect(page.getByText('sample #0 of 20')).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Playback time' })).toBeFocused();
  await checks(page, 'toast', info);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(toast).toHaveCount(0);
});

test('one sample: sample #0, Play disabled', async ({ page }) => {
  await open(page);
  await connect(page);
  await send(page, trajectory(ID1, 1), ID1);
  await expect(page.getByText('sample #0 of 1')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play' })).toBeDisabled();
});

test('live disconnected keeps the trajectory playable and clears on reconnect', async ({ page }, info) => {
  await open(page);
  await connect(page);
  await send(page, trajectory(ID1, 30), ID1);
  await page.evaluate(() => window.__es.emit('bus', { nats: 'disconnected' }));
  await expect(page.getByText('Live disconnected').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled();
  await checks(page, 'disconnected', info);
  await connect(page);
  await expect(page.getByText('Live disconnected')).toHaveCount(0);
});

test('History: a new live trajectory does not change the view', async ({ page }) => {
  await open(page);
  await connect(page);
  await send(page, trajectory(ID1, 30), ID1);
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.getByText('Select a launch')).toBeVisible();
  await page.waitForTimeout(400);
  await send(page, trajectory(ID2, 20), ID2);
  await expect(page.getByTestId('toast')).toHaveText(/New live trajectory available/);
  await expect(page.getByRole('button', { name: /^Live new/ })).toBeVisible();
  await expect(page.getByText('Select a launch')).toBeVisible();
  await page.getByRole('button', { name: /^Live/ }).click();
  await expect(page.getByText('sample #0 of 20')).toBeVisible();
});

const summary = (id: string, minute: number) => ({
  launch_id: id,
  received_at: `2026-11-28T10:${String(minute).padStart(2, '0')}:00.123456Z`,
  computed_at: `2026-11-28T10:${String(minute).padStart(2, '0')}:00.180Z`,
  request: { mass_kg: 1, azimuth_deg: 45, elevation_deg: 60, force_n: 100, burn_duration_s: 0.5 },
  end_reason: 'END_REASON_GROUND',
  flight_time_s: 8.83,
  max_height_m: 95.4,
  range_m: 220.1,
  sample_count: 30,
});
const ID3 = '11111111-2222-4333-8444-555555555555';
const problem = (status: number, detail: string) => ({
  status,
  contentType: 'application/problem+json',
  body: JSON.stringify({ type: 'about:blank', title: 'Error', status, detail }),
});

async function openHistory(page: Page) {
  await open(page);
  await connect(page);
  await page.getByRole('button', { name: 'History' }).click();
}

test('History: list, Load more, selection with click and Enter', async ({ page }, info) => {
  await page.route('**/api/launches?*', route => {
    const more = new URL(route.request().url()).searchParams.get('cursor') === 'c1';
    return route.fulfill({
      json: more
        ? { items: [summary(ID3, 1)], next_cursor: null }
        : { items: [summary(ID1, 3), summary(ID2, 2)], next_cursor: 'c1' },
    });
  });
  await page.route('**/api/launches/*/trajectory', route => {
    const id = route.request().url().split('/').at(-2) ?? '';
    return route.fulfill({ json: trajectory(id, id === ID1 ? 30 : 12) });
  });
  await openHistory(page);
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(page.getByText('Select a launch')).toBeVisible();
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);

  await rows.nth(0).click();
  await expect(page.getByText('sample #0 of 30')).toBeVisible();
  await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
  await rows.nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('sample #0 of 12')).toBeVisible();
  await checks(page, 'history', info);
  await page.getByRole('button', { name: /^Live/ }).click();
  await expect(page.getByText('Waiting for the first trajectory')).toBeVisible();
});

test('History: empty state', async ({ page }, info) => {
  await page.route('**/api/launches?*', route => route.fulfill({ json: { items: [], next_cursor: null } }));
  await openHistory(page);
  await expect(page.getByText('No stored launches yet')).toBeVisible();
  await checks(page, 'history-empty', info);
});

test('History: loading state', async ({ page }, info) => {
  await page.route('**/api/launches?*', () => {
    /* never answers */
  });
  await openHistory(page);
  await expect(page.getByTestId('history-loading')).toBeVisible();
  await checks(page, 'history-loading', info);
});

test('History: error state with Retry', async ({ page }, info) => {
  let fail = true;
  await page.route('**/api/launches?*', route =>
    fail ? route.fulfill(problem(503, 'The history database is unreachable')) : route.fulfill({ json: { items: [summary(ID1, 3)], next_cursor: null } }),
  );
  await openHistory(page);
  await expect(page.getByRole('alert')).toContainText('The history database is unreachable');
  await checks(page, 'history-error', info);
  fail = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
});

test('History: unknown trajectory shows the error with Back to the list', async ({ page }, info) => {
  await page.route('**/api/launches?*', route => route.fulfill({ json: { items: [summary(ID1, 3)], next_cursor: null } }));
  await page.route('**/api/launches/*/trajectory', route => route.fulfill(problem(404, 'No stored launch has this id')));
  await openHistory(page);
  await page.locator('tbody tr').first().click();
  await expect(page.getByRole('alert').filter({ hasText: 'No stored launch has this id' })).toBeVisible();
  await checks(page, 'history-trajectory-error', info);
  await page.getByRole('button', { name: 'Back to the list' }).click();
  await expect(page.getByText('Select a launch')).toBeVisible();
});

test('keyboard focus is visible', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Tab');
  const focus = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return 'nothing focusable';
    const cs = getComputedStyle(el);
    return cs.outlineStyle !== 'none' || cs.boxShadow !== 'none' ? 'visible' : 'invisible';
  });
  expect(focus).toBe('visible');
});

// Playback interpolation (docs/design/playback-interpolation.md): a coarse trajectory, 1 s between samples.
function coarse(id: string) {
  const t = trajectory(id, 5);
  t.samples = [0, 1, 2, 3, 4].map(i => ({ ...sample(i, i, i * 10, i * 4, 'PHASE_BALLISTIC'), vx_mps: i * 2 }));
  t.flight_time_s = 4;
  return t;
}

test('interpolation: readout between samples, keyboard steps, speed control, labels', async ({ page }, info) => {
  await open(page);
  await connect(page);
  await send(page, coarse(ID1), ID1);
  const scrub = page.getByRole('slider', { name: 'Playback time' });
  const speed = page.getByRole('combobox', { name: 'Playback speed' });
  await expect(page.getByText('sample #0 of 5')).toBeVisible();
  await expect(speed).toHaveValue('1');
  await expect(speed.locator('option')).toHaveText(['0.25×', '1×', '4×']);

  await scrub.focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(scrub).toHaveAttribute('aria-valuetext', 't = 1.00 s');
  await expect(page.getByText('sample #1 of 5')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('sample #2 of 5')).toBeVisible();
  // t = 2.5: between #2 and #3, the readout is the average of the two samples
  await scrub.evaluate((el: HTMLInputElement) => {
    el.value = '2.5';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.getByText('between #2 and #3 of 5')).toBeVisible();
  await expect(page.getByText('25.00 m', { exact: true }).first()).toBeVisible(); // x
  await expect(page.getByText('5.00 m/s', { exact: true }).first()).toBeVisible(); // vx
  await expect(page.locator('tr[aria-current="true"]')).toContainText('2');
  await checks(page, 'interpolation', info);
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByText('sample #2 of 5')).toBeVisible();

  await speed.selectOption('4');
  await page.keyboard.press('Home');
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText('sample #4 of 5')).toBeVisible({ timeout: 2000 }); // 4 s of trajectory in about 1 s at 4x
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});

async function openLoaded(page: Page) {
  await page.route('**/api/launches?*', route => route.fulfill({ json: { items: [summary(ID1, 3)], next_cursor: null } }));
  await page.route('**/api/launches/*/trajectory', route => route.fulfill({ json: trajectory(ID1, 30) }));
  await openHistory(page);
  await page.locator('tbody tr').nth(0).click();
  await expect(page.getByText('sample #0 of 30')).toBeVisible();
}

test('Export: hidden in Live and before a trajectory is loaded', async ({ page }) => {
  await page.route('**/api/launches?*', route => route.fulfill({ json: { items: [summary(ID1, 3)], next_cursor: null } }));
  await open(page);
  await connect(page);
  await send(page, trajectory(ID1, 30), ID1);
  await expect(page.getByText('sample #0 of 30')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download CSV' })).toHaveCount(0);
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.getByRole('button', { name: 'Download CSV' })).toHaveCount(0);
});

test('Export: CSV and JSON download under the Content-Disposition name, busy state', async ({ page }, info) => {
  await openLoaded(page);
  let release!: () => void;
  const gate = new Promise<void>(r => (release = r));
  await page.route('**/api/launches/*/export?*', async route => {
    const format = new URL(route.request().url()).searchParams.get('format');
    if (format === 'csv') await gate;
    await route.fulfill({
      status: 200,
      contentType: format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json',
      headers: { 'Content-Disposition': `attachment; filename="trajectory-${ID1}-20261128.${format}"` },
      body: format === 'csv' ? '# launch_id=x\r\nseq,t_s\r\n' : '{}',
    });
  });
  const csv = page.getByRole('button', { name: 'Download CSV' });
  const json = page.getByRole('button', { name: 'Download JSON' });
  const names: string[] = [];
  page.on('download', d => names.push(d.suggestedFilename()));
  await csv.focus();
  await page.keyboard.press('Enter');
  const busy = page.getByRole('button', { name: 'Preparing…' });
  await expect(busy).toBeDisabled();
  await expect(busy).toHaveAttribute('aria-busy', 'true');
  await checks(page, 'export-busy', info);
  // each button has its own busy state
  await json.click();
  await expect.poll(() => names).toEqual([`trajectory-${ID1}-20261128.json`]);
  release();
  await expect.poll(() => names).toEqual([`trajectory-${ID1}-20261128.json`, `trajectory-${ID1}-20261128.csv`]);
  await expect(csv).toBeEnabled();
  await expect(csv).toHaveAttribute('aria-busy', 'false');
  await checks(page, 'export-default', info);
});

test('Export: error inline and in the live region, no file, retry', async ({ page }, info) => {
  await openLoaded(page);
  let fail = true;
  await page.route('**/api/launches/*/export?*', route =>
    fail
      ? route.fulfill(problem(404, 'Launch not found'))
      : route.fulfill({ headers: { 'Content-Disposition': `attachment; filename="trajectory-${ID1}-20261128.csv"` }, contentType: 'text/csv', body: 'a' }),
  );
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.getByRole('button', { name: 'Download CSV' }).click();
  await expect(page.getByTestId('export-actions')).toContainText('Download failed: Launch not found');
  await expect(page.getByRole('status')).toHaveText('Download failed: Launch not found');
  await expect(page.getByRole('button', { name: 'Download CSV' })).toBeEnabled();
  expect(downloads).toBe(0);
  await checks(page, 'export-error', info);
  fail = false;
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  await dl;
  await expect(page.getByTestId('export-actions')).not.toContainText('Download failed');
});

// Compare (docs/design/trajectory-compare.md): A open in History, B from another row.
// A has 30 samples (flight 2.9 s), B has 12 (1.1 s), ID3 has one sample.
async function openCompare(page: Page) {
  await page.route('**/api/launches?*', route =>
    route.fulfill({ json: { items: [summary(ID1, 3), summary(ID2, 2), summary(ID3, 1)], next_cursor: null } }),
  );
}
const countOf = (id: string) => (id === ID1 ? 30 : id === ID2 ? 12 : 1);
async function serveTrajectories(page: Page) {
  await page.route('**/api/launches/*/trajectory', route => {
    const id = route.request().url().split('/').at(-2) ?? '';
    return route.fulfill({ json: trajectory(id, countOf(id)) });
  });
}
const compareButton = (page: Page, id: string, minute: string) =>
  page.getByRole('button', { name: new RegExp(`^Compare with launch ${id.slice(0, 8)} received 10:${minute}:00$`) });
async function openA(page: Page) {
  await openCompare(page);
  await openHistory(page);
  await page.locator('tr[data-launch-id]').nth(0).click();
  await expect(page.getByText('sample #0 of 30')).toBeVisible();
}

test('Compare: no button before A is loaded or in Live', async ({ page }) => {
  await openCompare(page);
  await serveTrajectories(page);
  await open(page);
  await connect(page);
  await send(page, trajectory(ID1, 30), ID1);
  await expect(page.getByRole('button', { name: /^Compare/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.locator('tr[data-launch-id]')).toHaveCount(3);
  await expect(page.getByRole('button', { name: /^Compare/ })).toHaveCount(0);
});

test('Compare: B overlays A on one clock, readouts, summary, table toggle, stop', async ({ page }, info) => {
  await serveTrajectories(page);
  await openA(page);
  await expect(compareButton(page, ID1, '03')).toHaveCount(0); // not on A's row
  await expect(compareButton(page, ID2, '02')).toBeVisible();
  await expect(compareButton(page, ID3, '01')).toBeVisible();

  // keyboard: Tab to the button, Enter fetches B once; the row is not selected
  await compareButton(page, ID2, '02').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: `B · ${ID2.slice(0, 8)}` })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText(`Comparing ${ID1.slice(0, 8)} with ${ID2.slice(0, 8)}`);
  await expect(page.getByRole('img', { name: /3D view comparing A 6f1c2a52.* and B 9a8b7c6d/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: `A · ${ID1.slice(0, 8)}` })).toBeVisible();
  await expect(page.locator('tr[data-launch-id]').nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: /^Comparing with launch 9a8b7c6d/ })).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByText('0.00 / 2.90 s')).toBeVisible(); // the longer flight
  await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled();

  const readoutA = page.getByTestId('readout-A');
  const readoutB = page.getByTestId('readout-B');
  await expect(readoutA).toContainText('sample #0 of 30');
  await expect(readoutB).toContainText('sample #0 of 12');
  await expect(page.getByText('Burn A')).toBeVisible();
  await expect(page.getByText('Burn B')).toBeVisible();
  // the summary has two columns and the export stays
  await expect(page.getByRole('columnheader', { name: 'B', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download CSV' })).toBeVisible();

  // t = 2.55 s: past B's flight (1.1 s): B holds its last sample and says so
  const scrub = page.getByRole('slider', { name: 'Playback time' });
  await scrub.evaluate((el: HTMLInputElement) => {
    el.value = '2.55';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(readoutA).toContainText('between #25 and #26 of 30');
  await expect(readoutB).toContainText('sample #11 of 12');
  await expect(readoutB).toContainText('Ended at 1.10 s');
  await expect(readoutA).not.toContainText('Ended at');
  await checks(page, 'compare', info);

  // the table toggle follows the chosen trajectory
  await page.getByRole('group', { name: 'Table' }).getByRole('button', { name: 'B', exact: true }).click();
  await expect(page.locator('tr[aria-current="true"]')).toContainText('11');
  await page.getByRole('group', { name: 'Table' }).getByRole('button', { name: 'A', exact: true }).click();
  await expect(page.locator('tr[aria-current="true"]')).toContainText('25');

  // Stop comparing: single view, t kept, focus on A's row, live region
  await page.getByRole('button', { name: 'Stop comparing' }).click();
  await expect(page.getByTestId('readout-B')).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('Comparison ended');
  await expect(page.locator('tr[data-launch-id]').nth(0)).toBeFocused();
  await expect(page.getByRole('group', { name: 'Table' })).toHaveCount(0);
  await expect(page.getByRole('img', { name: /^3D view of trajectory 6f1c2a52/ })).toBeVisible();
  await expect(page.getByText('2.55 / 2.90 s')).toBeVisible();
});

test('Compare: Enter on the disabled button of B keeps focus and sends no second request', async ({ page }) => {
  await serveTrajectories(page);
  await openA(page);
  const requestsForB: string[] = [];
  page.on('request', req => {
    if (req.url().includes(`/api/launches/${ID2}/trajectory`)) requestsForB.push(req.url());
  });
  await compareButton(page, ID2, '02').click();
  await expect(page.getByTestId('readout-B')).toContainText('sample #0 of 12');
  expect(requestsForB).toHaveLength(1);

  const comparing = page.getByRole('button', { name: /^Comparing with launch 9a8b7c6d/ });
  await comparing.focus();
  await page.keyboard.press('Enter');
  await expect(comparing).toHaveAttribute('aria-disabled', 'true');
  await expect(comparing).toBeFocused();
  await expect(page.getByTestId('readout-B')).toContainText('sample #0 of 12');
  await expect(page.getByRole('status')).toHaveText(`Comparing ${ID1.slice(0, 8)} with ${ID2.slice(0, 8)}`);
  expect(requestsForB).toHaveLength(1);
});

test('Compare: Play moves both on the same clock', async ({ page }) => {
  await serveTrajectories(page);
  await openA(page);
  await compareButton(page, ID2, '02').click();
  await expect(page.getByTestId('readout-B')).toContainText('sample #0 of 12');
  await page.getByRole('combobox', { name: 'Playback speed' }).selectOption('4');
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByTestId('readout-B')).toContainText('Ended at 1.10 s', { timeout: 3000 });
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible({ timeout: 3000 });
  await expect(page.getByTestId('readout-A')).toContainText('sample #29 of 30');
});

test('Compare: loading state of B, A stays playable', async ({ page }, info) => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>(r => (release = r));
  await page.route('**/api/launches/*/trajectory', async route => {
    const id = route.request().url().split('/').at(-2) ?? '';
    if (id === ID2) await gate;
    await route.fulfill({ json: trajectory(id, countOf(id)) });
  });
  await openA(page);
  await compareButton(page, ID2, '02').click();
  await expect(page.getByTestId('readout-B')).toContainText('Loading B…');
  await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled();
  await checks(page, 'compare-loading', info);
  release();
  await expect(page.getByTestId('readout-B')).toContainText('sample #0 of 12');
});

test('Compare: B errors (404, 503) with Retry and Stop comparing; Retry shows B', async ({ page }, info) => {
  let status = 404;
  await page.route('**/api/launches/*/trajectory', route => {
    const id = route.request().url().split('/').at(-2) ?? '';
    if (id === ID2 && status !== 200) return route.fulfill(problem(status, status === 404 ? 'No stored launch has this id' : 'The history database is unreachable'));
    return route.fulfill({ json: trajectory(id, countOf(id)) });
  });
  await openA(page);
  await compareButton(page, ID2, '02').click();
  await expect(page.getByTestId('readout-B')).toContainText('Could not load B: No stored launch has this id');
  await expect(page.getByRole('status')).toHaveText('Could not load B: No stored launch has this id');
  await expect(page.getByRole('button', { name: 'Stop comparing' })).toBeVisible();
  await expect(page.getByText('sample #0 of 30')).toBeVisible(); // A unaffected
  await checks(page, 'compare-error', info);
  status = 503;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('readout-B')).toContainText('The history database is unreachable');
  status = 200;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('readout-B')).toContainText('sample #0 of 12');
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);
});

test('Compare: B with one sample ends at 0.00 s, Play stays enabled', async ({ page }, info) => {
  await serveTrajectories(page);
  await openA(page);
  await compareButton(page, ID3, '01').click();
  const readoutB = page.getByTestId('readout-B');
  await expect(readoutB).toContainText('sample #0 of 1');
  await expect(readoutB).toContainText('Ended at 0.00 s');
  await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled();
  await checks(page, 'compare-one-sample', info);
});

test('Compare: replace B, change A keeps B, B as A ends the comparison, Live and back', async ({ page }) => {
  await serveTrajectories(page);
  await openA(page);
  await compareButton(page, ID2, '02').click();
  await expect(page.getByTestId('readout-B')).toContainText('sample #0 of 12');
  await compareButton(page, ID3, '01').click(); // replaces B
  await expect(page.getByTestId('readout-B')).toContainText('sample #0 of 1');
  await expect(compareButton(page, ID2, '02')).toBeVisible();

  // another row replaces A and keeps B
  await page.locator('tr[data-launch-id]').nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('readout-A')).toContainText('sample #0 of 12');
  await expect(page.getByTestId('readout-B')).toContainText('sample #0 of 1');

  // Live hides the comparison, History shows it again paused at 0
  await page.getByRole('button', { name: /^Live/ }).click();
  await expect(page.getByTestId('readout-B')).toHaveCount(0);
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.getByTestId('readout-B')).toContainText('sample #0 of 1');

  // B's row selected: it becomes A and the comparison ends
  await page.locator('tr[data-launch-id]').nth(2).click();
  await expect(page.getByText('sample #0 of 1')).toBeVisible();
  await expect(page.getByTestId('readout-B')).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('Comparison ended');
});
