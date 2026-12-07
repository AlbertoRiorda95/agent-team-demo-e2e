// e2e/control-web/ui.spec.ts: the services page (docs/design/control-panel.md).
// /api is mocked with page.route() so every state is reachable without a backend.
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const NAMES = ['api', 'propagator', 'store', 'ros2-publisher', 'viz-web', 'control-web', 'postgres', 'nats'];
const CONTROLLABLE = ['api', 'propagator', 'store', 'ros2-publisher', 'viz-web'];

function statusBody(opts: { desired?: Record<string, number>; bus?: string; adapterError?: string | null } = {}) {
  return {
    bus: opts.bus ?? 'connected',
    adapter: 'fake',
    adapter_error: opts.adapterError ?? null,
    services: NAMES.map(name => {
      const desired = opts.adapterError ? null : (opts.desired?.[name] ?? 1);
      return {
        name,
        controllable: CONTROLLABLE.includes(name),
        replicas: desired === null ? null : { ready: desired, desired },
        state: name === 'postgres' ? 'not_monitored' : desired === 0 ? 'unknown' : 'ok',
        detail: null,
        version: CONTROLLABLE.includes(name) ? '0.1.0' : null,
        config_version: CONTROLLABLE.includes(name) ? 0 : null,
        last_heartbeat_at: CONTROLLABLE.includes(name) ? new Date(Date.now() - 3000).toISOString() : null,
        instances: [],
      };
    }),
  };
}

type Screen = { name: string; mock: (page: Page) => Promise<void>; expectText: string };

const problem = (status: number, detail: string) => ({
  status,
  contentType: 'application/problem+json',
  body: JSON.stringify({ type: 'about:blank', title: 'Error', status, detail }),
});

const screens: Screen[] = [
  {
    name: 'success',
    expectText: 'Simulated: no Kubernetes',
    mock: page => page.route('**/api/services', r => r.fulfill({ json: statusBody() })),
  },
  {
    name: 'loading',
    expectText: 'Control panel',
    mock: page => page.route('**/api/services', () => { /* never answers: skeleton rows */ }),
  },
  {
    name: 'error',
    expectText: 'Retry',
    mock: page => page.route('**/api/services', r => r.fulfill(problem(500, 'The server failed'))),
  },
  {
    name: 'adapter-failure',
    expectText: 'Start and Stop are disabled',
    mock: page => page.route('**/api/services', r => r.fulfill({ json: statusBody({ adapterError: 'Kubernetes API unreachable' }) })),
  },
  {
    name: 'bus-down',
    expectText: 'Bus disconnected',
    mock: page => page.route('**/api/services', r => r.fulfill({ json: statusBody({ bus: 'disconnected' }) })),
  },
];

for (const s of screens) {
  test(`${s.name}: layout, accessibility, screenshot`, async ({ page }, info) => {
    await s.mock(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Control panel' })).toBeVisible();
    await expect(page.getByText(s.expectText).first()).toBeVisible();
    if (s.name === 'success') await expect(page.getByRole('row')).toHaveCount(9);

    await page.screenshot({ path: info.outputPath(`${s.name}.png`), fullPage: true });

    // the table scrolls inside its own container: the page never does
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect.soft(overflow, 'horizontal scroll in px').toBeLessThanOrEqual(0);

    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect.soft(axe.violations.map(v => `${v.id}: ${v.help}`), 'accessibility (axe)').toEqual([]);

    if (info.project.use.hasTouch) {
      const small = await page.$$eval('button, [role=button], select, input:not([type=hidden])', els =>
        els.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.width < 44 || r.height < 44); })
           .map(e => e.outerHTML.slice(0, 80)));
      expect.soft(small, 'touch targets under 44 px').toEqual([]);
    }

    await page.keyboard.press('Tab');
    const focus = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return 'nothing focusable';
      const cs = getComputedStyle(el);
      return cs.outlineStyle !== 'none' || cs.boxShadow !== 'none' ? 'visible' : 'invisible';
    });
    expect.soft(focus, 'keyboard focus').not.toBe('invisible');
  });
}

test('Retry reloads the table after an error', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/services', r => (++calls === 1 ? r.fulfill(problem(500, 'The server failed')) : r.fulfill({ json: statusBody() })));
  await page.goto('/');
  await page.getByRole('region', { name: 'Services' }).getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('row')).toHaveCount(9);
});

test('Stop: Cancel changes nothing, Confirm posts and the row shows 0/0', async ({ page }, info) => {
  let stopped = false;
  const stops: string[] = [];
  await page.route('**/api/services', r => r.fulfill({ json: statusBody({ desired: stopped ? { propagator: 0 } : {} }) }));
  await page.route('**/api/services/*/stop', r => {
    stopped = true;
    stops.push(r.request().url());
    return r.fulfill({ json: { name: 'propagator', replicas: { ready: 1, desired: 0 } } });
  });
  await page.goto('/');
  const stop = page.getByRole('button', { name: 'Stop propagator' });
  await stop.focus();
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Launches wait in JetStream until it is started again.');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.screenshot({ path: info.outputPath('stop-dialog.png'), fullPage: true });
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect.soft(axe.violations.map(v => v.id), 'accessibility (axe)').toEqual([]);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(stop).toBeFocused();
  expect(stops).toEqual([]);

  await stop.click();
  await dialog.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(stops).toHaveLength(1);
  await expect(page.getByRole('row', { name: /propagator/ })).toContainText('0/0');
  await expect(page.getByRole('button', { name: 'Start propagator' })).toBeVisible();
});

test('a failing Start keeps the dialog open with the problem message', async ({ page }) => {
  await page.route('**/api/services', r => r.fulfill({ json: statusBody({ desired: { store: 0 } }) }));
  await page.route('**/api/services/*/start', r => r.fulfill(problem(502, 'The cluster adapter failed')));
  await page.goto('/');
  await page.getByRole('button', { name: 'Start store' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('The cluster adapter failed');
});

test('read-only rows have no action', async ({ page }) => {
  await page.route('**/api/services', r => r.fulfill({ json: statusBody() }));
  await page.goto('/');
  for (const name of ['control-web', 'postgres', 'nats']) {
    const row = page.getByRole('row', { name: new RegExp(name) });
    await expect(row).toContainText('Read-only');
    await expect(row.getByRole('button')).toHaveCount(0);
  }
});
