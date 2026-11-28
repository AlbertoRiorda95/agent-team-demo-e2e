// Configuration from the environment (`.env.example`), validated at start-up.
export type AdapterKind = 'fake' | 'kubernetes';

export interface ServerConfig {
  host: string;
  port: number;
  /** NATS_URL (same variable as the other services); undefined when unset. */
  natsUrl: string | undefined;
  /** CONTROL_WEB_ADAPTER: `fake` (default) or `kubernetes`. */
  adapter: AdapterKind;
  /** KUBE_NAMESPACE, required with the `kubernetes` adapter. */
  kubeNamespace: string | undefined;
}

const DEFAULT_PORT = 5174;
// a Kubernetes namespace is a DNS label (RFC 1123)
const NAMESPACE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const raw = env.CONTROL_WEB_PORT;
  const port = raw === undefined || raw === '' ? DEFAULT_PORT : Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`CONTROL_WEB_PORT must be an integer between 1 and 65535, got "${raw}"`);
  }
  const natsUrl = env.NATS_URL?.trim() || undefined;

  const rawAdapter = env.CONTROL_WEB_ADAPTER?.trim() || 'fake';
  if (rawAdapter !== 'fake' && rawAdapter !== 'kubernetes') {
    throw new Error(`CONTROL_WEB_ADAPTER must be "fake" or "kubernetes", got "${rawAdapter}"`);
  }
  const kubeNamespace = env.KUBE_NAMESPACE?.trim() || undefined;
  if (rawAdapter === 'kubernetes') {
    if (kubeNamespace === undefined) throw new Error('KUBE_NAMESPACE must be set when CONTROL_WEB_ADAPTER=kubernetes');
    if (!NAMESPACE.test(kubeNamespace)) {
      throw new Error(`KUBE_NAMESPACE must be a Kubernetes namespace name, got "${kubeNamespace}"`);
    }
  }
  // all interfaces: the server runs in a container
  return { host: '0.0.0.0', port, natsUrl, adapter: rawAdapter, kubeNamespace };
}
