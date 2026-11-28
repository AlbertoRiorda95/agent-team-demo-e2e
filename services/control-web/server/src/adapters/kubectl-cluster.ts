// The Kubernetes cluster adapter (`CONTROL_WEB_ADAPTER=kubernetes`): runs the
// `kubectl` binary of the PATH with execFile (an argument array, never a
// shell), a 5 s timeout and JSON output (docs/design/control-panel.md > Data
// and API). A non-zero exit, a timeout or output that does not parse is an
// AdapterError with a short message; kubectl's stderr is logged, never passed
// on.
import { execFile } from 'node:child_process';
import { AdapterError, type ClusterAdapter, type Logger, type Replicas } from '../application/ports.ts';

export const KUBECTL_TIMEOUT_MS = 5000;

export interface KubectlClusterOptions {
  /** KUBE_NAMESPACE. */
  namespace: string;
  logger: Logger;
  /** The executable; `kubectl` (looked up on the PATH) by default. */
  kubectl?: string;
  timeoutMs?: number;
}

interface KubeObject {
  metadata?: { name?: unknown };
  spec?: { replicas?: unknown };
  status?: { readyReplicas?: unknown };
}

export class KubectlCluster implements ClusterAdapter {
  readonly kind = 'kubernetes' as const;
  readonly #options: Required<KubectlClusterOptions>;

  constructor(options: KubectlClusterOptions) {
    this.#options = { kubectl: 'kubectl', timeoutMs: KUBECTL_TIMEOUT_MS, ...options };
  }

  async listReplicas(): Promise<Map<string, Replicas>> {
    const stdout = await this.#run(['get', 'deployments,statefulsets', '-n', this.#options.namespace, '-o', 'json']);
    let items: unknown;
    try {
      items = (JSON.parse(stdout) as { items?: unknown }).items;
    } catch {
      items = undefined;
    }
    if (!Array.isArray(items)) {
      this.#options.logger.error({ command: 'get' }, 'kubectl answered with output that is not a list');
      throw new AdapterError('kubectl answered with unexpected output');
    }
    const replicas = new Map<string, Replicas>();
    for (const item of items as KubeObject[]) {
      const name = item.metadata?.name;
      if (typeof name !== 'string') continue;
      replicas.set(name, { ready: count(item.status?.readyReplicas), desired: count(item.spec?.replicas) });
    }
    return replicas;
  }

  async scale(name: string, replicas: 0 | 1): Promise<void> {
    await this.#run(['scale', `deployment/${name}`, `--replicas=${replicas}`, '-n', this.#options.namespace]);
  }

  #run(args: string[]): Promise<string> {
    const command = args[0];
    return new Promise((resolve, reject) => {
      execFile(
        this.#options.kubectl,
        args,
        { timeout: this.#options.timeoutMs, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
        (error, stdout, stderr) => {
          if (error === null) {
            resolve(stdout);
            return;
          }
          const failure = error as NodeJS.ErrnoException & { killed?: boolean; code?: number | string };
          let message: string;
          if (failure.code === 'ENOENT') message = 'kubectl is not installed';
          else if (failure.killed === true) message = `kubectl timed out after ${this.#options.timeoutMs / 1000} s`;
          else if (typeof failure.code === 'number') message = `kubectl ${command} exited with code ${failure.code}`;
          else message = `kubectl ${command} failed`;
          this.#options.logger.error({ command, args, stderr: String(stderr).slice(0, 2000) }, message);
          reject(new AdapterError(message));
        },
      );
    });
  }
}

/** A replica count from the JSON; missing (Kubernetes omits zero) counts as 0. */
function count(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}
