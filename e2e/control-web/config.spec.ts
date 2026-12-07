// e2e/control-web/config.spec.ts: the config cards (docs/design/control-panel.md).
// /api is mocked with page.route() so every state is reachable without a backend.
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const NAMES = ['api', 'propagator', 'store', 'ros2-publisher', 'viz-web', 'control-web', 'postgres', 'nats'];

function statusBody(stopped: string[] = []) {
  return {
    bus: 'connected', adapter: 'fake', adapter_error: null,
    services: NAMES.map(name => {
      const desired = stopped.includes(name) ? 0 : 1;
      return {
        name, controllable: true, replicas: { ready: desired, desired },
        state: desired ? 'ok' : 'unknown', detail: null, version: null, config_version: null,
        last_heartbeat_at: null, instances: [],
      };
    }),
  };
}

const DEFAULTS = {
  propagator: { propagation_time_s: 60, sample_step_s: 0.01 },
  store: { table_prefix: '' },
  'ros2-publisher': { domain_id: null, static_peers: [], trajectory_topic: '/trajectory' },
};

function configBody(service: keyof typeof DEFAULTS, over: Record<string, unknown> = {}) {
  return { service, in_force: null, latest_set: null, instances: [], defaults: DEFAULTS[service], ...over };
}

const problem = (status: number, detail: string, extra: object = {}) => ({
  status, contentType: 'application/problem+json',
  body: JSON.stringify({ type: 'about:blank', title: 'Error', status, detail, ...extra }),
});

async function mockAll(page: Page, opts: { stopped?: string[]; get?: Partial<Record<keyof typeof DEFAULTS, object>>; put?: (service: string, body: unknown) => object | Promise<object> } = {}) {
  await page.route('**/api/services', r => r.fulfill({ json: statusBody(opts.stopped) }));
  await page.route('**/api/config/*', async r => {
    const service = new URL(r.request().url()).pathname.split('/').pop() as keyof typeof DEFAULTS;
    if (r.request().method() === 'PUT') {
      const res = await (opts.put ?? (() => ({ json: { config_version: 1, applied: true } })))(service, r.request().postDataJSON());
      return r.fulfill(res);
    }
    const custom = opts.get?.[service];
    return custom ? r.fulfill(custom as never) : r.fulfill({ json: configBody(service) });
  });
}

async function check(page: Page, info: import('@playwright/test').TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect.soft(overflow, 'horizontal scroll in px').toBeLessThanOrEqual(0);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect.soft(axe.violations.map(v => `${v.id}: ${v.help}`), 'accessibility (axe)').toEqual([]);
  if (info.project.use.hasTouch) {
    const small = await page.$$eval('button, textarea, input:not([type=hidden])', els =>
      els.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.width < 44 || r.height < 44); })
        .map(e => e.outerHTML.slice(0, 80)));
    expect.soft(small, 'touch targets under 44 px').toEqual([]);
  }
}

const card = (page: Page, title: string) => page.getByRole('region', { name: title });

test('three cards with defaults, layout and accessibility', async ({ page }, info) => {
  await mockAll(page);
  await page.goto('/');
  for (const t of ['Propagator config', 'Store config', 'ROS2 publisher config']) await expect(card(page, t)).toBeVisible();
  await expect(card(page, 'Propagator config')).toContainText('In force: version 0, defaults');
  await expect(page.getByLabel('Propagation time (s)')).toHaveValue('60');
  await check(page, info, 'cards');
});

test('loading and error states of a card', async ({ page }, info) => {
  await mockAll(page);
  let calls = 0;
  await page.route('**/api/config/propagator', r => (++calls === 1 ? r.fulfill(problem(503, 'Message bus disconnected')) : r.fulfill({ json: configBody('propagator') })));
  await page.route('**/api/config/store', () => { /* never answers: skeleton */ });
  await page.goto('/');
  await expect(card(page, 'Store config').getByTestId('config-skeleton')).toBeVisible();
  await expect(card(page, 'Propagator config')).toContainText('Message bus disconnected');
  await check(page, info, 'card-loading-error');
  await card(page, 'Propagator config').getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByLabel('Propagation time (s)')).toBeVisible();
});

test('propagator: inline validation, then Applied', async ({ page }, info) => {
  const sent: unknown[] = [];
  await mockAll(page, { put: (_s, body) => { sent.push(body); return { json: { config_version: 4, applied: true } }; } });
  await page.goto('/');
  const time = page.getByLabel('Propagation time (s)');
  const save = card(page, 'Propagator config').getByRole('button', { name: 'Save' });
  await time.fill('3601');
  await expect(card(page, 'Propagator config')).toContainText('at most 3600');
  await expect(time).toHaveAttribute('aria-invalid', 'true');
  await expect(save).toBeDisabled();
  await time.fill('3600');
  await expect(card(page, 'Propagator config')).toContainText('at most 100000 samples');
  await page.getByLabel('Sample step (s)').fill('0.0001');
  await expect(card(page, 'Propagator config')).toContainText('between 0.001 and 1');
  await check(page, info, 'propagator-errors');
  await time.fill('120');
  await page.getByLabel('Sample step (s)').fill('0.01');
  await save.click();
  await expect(card(page, 'Propagator config')).toContainText('Applied as version 4');
  expect(sent).toEqual([{ values: { propagation_time_s: 120, sample_step_s: 0.01 } }]);
  await check(page, info, 'propagator-applied');
});

test('propagator: refused by the service keeps the edits; stopped disables Save', async ({ page }, info) => {
  await mockAll(page, { put: () => problem(409, 'Refused: too many samples') });
  await page.goto('/');
  await page.getByLabel('Propagation time (s)').fill('100');
  await card(page, 'Propagator config').getByRole('button', { name: 'Save' }).click();
  await expect(card(page, 'Propagator config')).toContainText('Refused: too many samples');
  await expect(page.getByLabel('Propagation time (s)')).toHaveValue('100');
  await check(page, info, 'propagator-refused');

  await page.unrouteAll();
  await mockAll(page, { stopped: ['store'] });
  await page.reload();
  await expect(card(page, 'Store config')).toContainText('Start store to change its config');
  await expect(card(page, 'Store config').getByRole('button', { name: 'Save' })).toBeDisabled();
  await check(page, info, 'store-stopped');
});

test('store: write-only credentials and the prefix confirmation', async ({ page }, info) => {
  const sent: unknown[] = [];
  await mockAll(page, {
    get: { store: { json: configBody('store', { in_force: { config_version: 2, applied_at: new Date().toISOString(), values: { table_prefix: 'a' } } }) } },
    put: (_s, body) => { sent.push(body); return { json: { config_version: 3, applied: true } }; },
  });
  await page.goto('/');
  const pw = page.getByLabel('DB password');
  await expect(pw).toHaveAttribute('type', 'password');
  await expect(pw).toHaveValue('');
  await expect(page.getByLabel('DB user')).toHaveValue('');
  await page.getByLabel('DB user').fill('svc');
  await expect(card(page, 'Store config')).toContainText('Enter the password too');
  await expect(card(page, 'Store config').getByRole('button', { name: 'Save' })).toBeDisabled();
  await pw.fill('secret');
  await page.getByLabel('Table prefix').fill('b');
  const save = card(page, 'Store config').getByRole('button', { name: 'Save' });
  await expect(save).toBeEnabled();
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toContainText('A new prefix starts new, empty tables');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await check(page, info, 'prefix-dialog');
  await page.keyboard.press('Escape');
  expect(sent).toEqual([]);
  await expect(save).toBeFocused();
  await save.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save new prefix' }).click();
  await expect(card(page, 'Store config')).toContainText('Applied as version 3');
  expect(sent).toEqual([{ values: { table_prefix: 'b', db_user: 'svc', db_password: 'secret' } }]);
  await expect(pw).toHaveValue('');
  await expect(page.locator('body')).not.toContainText('secret');
});

test('ros2-publisher: validation, no confirmation and sent-not-confirmed', async ({ page }, info) => {
  await mockAll(page, {
    get: { 'ros2-publisher': { json: configBody('ros2-publisher', { latest_set: { config_version: 1, values: DEFAULTS['ros2-publisher'] } }) } },
    put: () => problem(504, 'No ConfigApplied'),
  });
  await page.goto('/');
  const c = card(page, 'ROS2 publisher config');
  await expect(c).toContainText('Sent as version 1, not confirmed');
  await c.getByLabel('Domain').check();
  await c.getByLabel('Domain id').fill('233');
  await c.getByLabel('Static peers').fill('bad host');
  await c.getByLabel('Trajectory topic').fill('trajectory');
  await expect(c).toContainText('from 0 to 232');
  await expect(c).toContainText('hostname or an IPv4');
  await expect(c).toContainText('absolute name');
  await check(page, info, 'ros2-errors');
  await c.getByLabel('Domain id').fill('7');
  await c.getByLabel('Static peers').fill('10.0.0.5\nrobot.local');
  await c.getByLabel('Trajectory topic').fill('/trajectory');
  await c.getByRole('button', { name: 'Save' }).click();
  await expect(c).toContainText('No confirmation from ros2-publisher within 5 s');
  await expect(c).toContainText('ros2-publisher applies its config from M5');
  await check(page, info, 'ros2-no-confirmation');
});
