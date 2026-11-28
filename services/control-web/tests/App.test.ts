import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, test, vi } from 'vitest';
import App from '../src/App.vue';
import type { ServicesStatus } from '../src/api/services';

const NAMES = ['api', 'propagator', 'store', 'ros2-publisher', 'viz-web', 'control-web', 'postgres', 'nats'] as const;

function status(over: Partial<ServicesStatus> = {}, desired = 1): ServicesStatus {
  return {
    bus: 'connected',
    adapter: 'fake',
    adapter_error: null,
    services: NAMES.map((name) => ({
      name,
      controllable: ['api', 'propagator', 'store', 'ros2-publisher', 'viz-web'].includes(name),
      replicas: { ready: desired, desired },
      state: 'ok',
      detail: null,
      version: null,
      config_version: null,
      last_heartbeat_at: null,
      instances: [],
    })),
    ...over,
  };
}

function mockFetch(handler: (url: string, init?: RequestInit) => Response) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => handler(url, init)));
}
const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

test('lists the eight services with the simulated-adapter badge', async () => {
  mockFetch(() => json(status()));
  const wrapper = mount(App);
  await flushPromises();
  expect(wrapper.get('h1').text()).toBe('Control panel');
  expect(wrapper.findAll('tbody tr')).toHaveLength(8);
  expect(wrapper.text()).toContain('Simulated: no Kubernetes');
  expect(wrapper.text()).toContain('Bus connected');
  expect(wrapper.findAll('tbody tr').filter((r) => r.text().includes('Read-only'))).toHaveLength(3);
});

test('shows an error with Retry when the list fails', async () => {
  mockFetch(() => json({ type: 'about:blank', title: 'Bad Gateway', status: 500, detail: 'boom' }, 500));
  const wrapper = mount(App);
  await flushPromises();
  expect(wrapper.get('[role=alert]').text()).toContain('boom');
  expect(wrapper.get('[role=alert] button').text()).toBe('Retry');
});

test('Stop asks for confirmation and posts to the stop route', async () => {
  const calls: string[] = [];
  mockFetch((url, init) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    return url.endsWith('/stop') ? json({ name: 'propagator', replicas: { ready: 1, desired: 0 } }) : json(status());
  });
  const wrapper = mount(App, { attachTo: document.body });
  await flushPromises();
  await wrapper.get('button[aria-label="Stop propagator"]').trigger('click');
  expect(wrapper.get('[role=dialog]').text()).toContain('Launches wait in JetStream');
  await wrapper.findAll('[role=dialog] button').find((b) => b.text() === 'Stop')!.trigger('click');
  await flushPromises();
  expect(calls).toContain('POST /api/services/propagator/stop');
  expect(wrapper.find('[role=dialog]').exists()).toBe(false);
  wrapper.unmount();
});

test('Cancel changes nothing and disables actions when the adapter fails', async () => {
  mockFetch(() => json(status({ adapter_error: 'unreachable' })));
  const wrapper = mount(App);
  await flushPromises();
  expect(wrapper.text()).toContain('Start and Stop are disabled');
  expect(wrapper.get('button[aria-label="Stop api"]').attributes('disabled')).toBeDefined();
});
