// The fake cluster adapter (`CONTROL_WEB_ADAPTER=fake`, compose and CI): the
// replicas are kept in memory, one ready replica per service at start, and a
// scale is ready at once. The page shows "Simulated: no Kubernetes".
import type { ClusterAdapter, Replicas } from '../application/ports.ts';
import { SERVICES } from '../domain/services.ts';

export class FakeCluster implements ClusterAdapter {
  readonly kind = 'fake' as const;
  readonly #replicas = new Map<string, Replicas>(SERVICES.map((s) => [s.name, { ready: 1, desired: 1 }]));

  async listReplicas(): Promise<Map<string, Replicas>> {
    return new Map([...this.#replicas].map(([name, r]) => [name, { ...r }]));
  }

  async scale(name: string, replicas: number): Promise<void> {
    this.#replicas.set(name, { ready: replicas, desired: replicas });
  }
}
