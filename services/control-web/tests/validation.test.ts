import { expect, test } from 'vitest';
import { validatePropagator, validateRos2, validateStore } from '../src/validation';

test('propagator: ranges and the 100000-sample cap', () => {
  expect(validatePropagator('120', '0.01')).toEqual({});
  expect(validatePropagator('3601', '0.01')).toHaveProperty('propagation_time_s');
  expect(validatePropagator('60', '0.0001')).toHaveProperty('sample_step_s');
  expect(validatePropagator('3600', '0.01')).toHaveProperty('sample_step_s'); // 360000 samples
  expect(validatePropagator('', 'x')).toHaveProperty('sample_step_s');
});

test('store: prefix pattern, credentials both or neither', () => {
  expect(validateStore('', '', '')).toEqual({});
  expect(validateStore('run_1', 'u', 'p')).toEqual({});
  expect(validateStore('Bad', '', '')).toHaveProperty('table_prefix');
  expect(validateStore('', 'u', '')).toHaveProperty('db_password');
  expect(validateStore('', '', 'p')).toHaveProperty('db_user');
});

test('ros2: domain, peers and topic', () => {
  expect(validateRos2('none', '', '', '/trajectory')).toEqual({});
  expect(validateRos2('domain', '233', '', '/t')).toHaveProperty('domain_id');
  expect(validateRos2('domain', '5', 'bad host', '/t')).toHaveProperty('static_peers');
  expect(validateRos2('domain', '5', '10.0.0.1\nrobot.local', '/t')).toEqual({});
  expect(validateRos2('none', '', '', 'trajectory')).toHaveProperty('trajectory_topic');
  expect(validateRos2('none', '', '', '/a__b')).toHaveProperty('trajectory_topic');
});
