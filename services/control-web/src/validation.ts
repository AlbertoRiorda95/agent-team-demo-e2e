// Client-side validation: the same rules as the server (proto/README.md > Config payloads).
// The server validates again; these checks only give feedback while typing.
export type Errors = Record<string, string>;

const MAX_SAMPLES = 100000;

export function validatePropagator(timeText: string, stepText: string): Errors {
  const errors: Errors = {};
  const time = Number(timeText);
  const step = Number(stepText);
  const timeOk = timeText.trim() !== '' && Number.isFinite(time);
  const stepOk = stepText.trim() !== '' && Number.isFinite(step);
  if (!timeOk) errors.propagation_time_s = 'Enter a number of seconds.';
  else if (time <= 0 || time > 3600) errors.propagation_time_s = 'Must be above 0 and at most 3600 s.';
  if (!stepOk) errors.sample_step_s = 'Enter a number of seconds.';
  else if (step < 0.001 || step > 1) errors.sample_step_s = 'Must be between 0.001 and 1 s.';
  if (!errors.propagation_time_s && !errors.sample_step_s && time / step > MAX_SAMPLES) {
    errors.sample_step_s = `Propagation time / sample step must be at most ${MAX_SAMPLES} samples.`;
  }
  return errors;
}

export function validateStore(prefix: string, user: string, password: string): Errors {
  const errors: Errors = {};
  if (!/^([a-z][a-z0-9_]{0,15})?$/.test(prefix)) {
    errors.table_prefix = 'Empty, or a lowercase letter then up to 15 lowercase letters, digits or underscores.';
  }
  if (user && !password) errors.db_password = 'Enter the password too, or leave both empty.';
  if (password && !user) errors.db_user = 'Enter the user too, or leave both empty.';
  return errors;
}

const HOSTNAME = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

export function parsePeers(text: string): string[] {
  return text.split('\n').map((l) => l.trim()).filter((l) => l !== '');
}

export function validateRos2(network: 'none' | 'domain', domainText: string, peersText: string, topic: string): Errors {
  const errors: Errors = {};
  if (network === 'domain') {
    const id = Number(domainText);
    if (domainText.trim() === '' || !Number.isInteger(id) || id < 0 || id > 232) {
      errors.domain_id = 'Enter a whole number from 0 to 232.';
    }
    const peers = parsePeers(peersText);
    if (peers.length > 8) errors.static_peers = 'At most 8 peers.';
    else if (peers.some((p) => !HOSTNAME.test(p))) errors.static_peers = 'Each line must be a hostname or an IPv4 address.';
  }
  if (!/^(\/[a-z][a-z0-9_]*)+$/.test(topic) || topic.includes('__') || topic.length > 128) {
    errors.trajectory_topic = 'An absolute name such as /trajectory: lowercase letters, digits and single underscores, at most 128 characters.';
  }
  return errors;
}
