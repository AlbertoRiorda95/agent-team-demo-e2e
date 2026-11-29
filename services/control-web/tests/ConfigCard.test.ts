import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, test, vi } from 'vitest';
import ConfigCard from '../src/components/ConfigCard.vue';

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } });

const storeConfig = {
  service: 'store',
  in_force: { config_version: 2, applied_at: '2026-11-29T10:00:00Z', values: { table_prefix: 'a' } },
  latest_set: null,
  instances: [],
  defaults: { table_prefix: '' },
};

afterEach(() => vi.unstubAllGlobals());

test('credentials are never filled and are cleared after Save', async () => {
  const calls: { url: string; body?: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body as string | undefined });
    return init?.method === 'PUT' ? json({ config_version: 3, applied: true }) : json(storeConfig);
  }));
  const w = mount(ConfigCard, { props: { service: 'store', ready: 1 } });
  await flushPromises();
  const pw = w.get('input[type=password]');
  expect((pw.element as HTMLInputElement).value).toBe('');
  expect(pw.attributes('autocomplete')).toBe('new-password');
  await w.get('#store-user').setValue('u');
  await pw.setValue('secret');
  await w.get('form').trigger('submit');
  await flushPromises();
  expect(w.text()).toContain('Applied as version 3');
  expect((w.get('input[type=password]').element as HTMLInputElement).value).toBe('');
  expect(w.html()).not.toContain('secret');
  expect(JSON.parse(calls.find((c) => c.body)!.body!)).toEqual({ values: { table_prefix: 'a', db_user: 'u', db_password: 'secret' } });
});

test('a new prefix asks for confirmation before sending', async () => {
  const put = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
    if (init?.method === 'PUT') { put(); return json({ config_version: 3, applied: true }); }
    return json(storeConfig);
  }));
  const w = mount(ConfigCard, { props: { service: 'store', ready: 1 }, attachTo: document.body });
  await flushPromises();
  await w.get('#store-prefix').setValue('b');
  await w.get('form').trigger('submit');
  expect(w.get('[role=dialog]').text()).toContain('starts new, empty tables');
  expect(put).not.toHaveBeenCalled();
  await w.findAll('[role=dialog] button').find((b) => b.text() === 'Save new prefix')!.trigger('click');
  await flushPromises();
  expect(put).toHaveBeenCalledOnce();
  w.unmount();
});

test('a stopped service disables Save with the reason', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => json(storeConfig)));
  const w = mount(ConfigCard, { props: { service: 'store', ready: 0 } });
  await flushPromises();
  expect(w.text()).toContain('Start store to change its config');
  expect(w.get('button[type=submit]').attributes('disabled')).toBeDefined();
});

test('504 shows no confirmation; the latest set shows as sent, not confirmed', async () => {
  const ros = {
    service: 'ros2-publisher',
    in_force: null,
    latest_set: { config_version: 1, values: { domain_id: null, static_peers: [], trajectory_topic: '/trajectory' } },
    instances: [],
    defaults: { domain_id: null, static_peers: [], trajectory_topic: '/trajectory' },
  };
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) =>
    init?.method === 'PUT' ? json({ title: 'Gateway Timeout', status: 504, detail: 'x' }, 504) : json(ros)));
  const w = mount(ConfigCard, { props: { service: 'ros2-publisher', ready: 1 } });
  await flushPromises();
  expect(w.text()).toContain('In force: version 0, defaults');
  expect(w.text()).toContain('Sent as version 1, not confirmed');
  await w.get('form').trigger('submit');
  await flushPromises();
  expect(w.text()).toContain('No confirmation from ros2-publisher within 5 s');
  expect(w.text()).toContain('applies its config from M5');
});

test('a refusal shows the service error and keeps the edits', async () => {
  const prop = {
    service: 'propagator', in_force: null, latest_set: null, instances: [],
    defaults: { propagation_time_s: 60, sample_step_s: 0.01 },
  };
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) =>
    init?.method === 'PUT' ? json({ title: 'Conflict', status: 409, detail: 'too many samples for me' }, 409) : json(prop)));
  const w = mount(ConfigCard, { props: { service: 'propagator', ready: null } });
  await flushPromises();
  await w.get('#propagator-time').setValue('120');
  await w.get('form').trigger('submit');
  await flushPromises();
  expect(w.text()).toContain('too many samples for me');
  expect((w.get('#propagator-time').element as HTMLInputElement).value).toBe('120');
});

test('load error shows Retry', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => json({ title: 'Down', status: 503, detail: 'bus down' }, 503)));
  const w = mount(ConfigCard, { props: { service: 'propagator', ready: 1 } });
  await flushPromises();
  expect(w.text()).toContain('bus down');
  expect(w.text()).toContain('Retry');
});
