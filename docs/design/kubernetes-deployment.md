---
feature: kubernetes-deployment
ready: yes
updated: 2026-11-29
owner: designer
milestone: M6
---

# Kubernetes deployment

## Goal
The operator runs the whole system on minikube with one script: NATS,
PostgreSQL and the six services, the pipeline workers with several replicas
sharing the work, the web apps and the api behind the local ingress, every
secret in a Kubernetes Secret, the control-web server scaling deployments with
its own ServiceAccount, and the JetStream `CONFIG` stream as the single config
source.

It works when: on a fresh minikube, `deploy/k8s/up.sh` brings every pod to
ready; a `POST /launches` through the ingress shows in the viewer in under 2 s;
killing a worker pod loses no launch; a new replica starts with the latest
config; Start/Stop in control-web scales the real deployments.

## Out of scope
- Production clusters, cloud registries, TLS, Helm charts, autoscaling (HPA).
- High availability of NATS and PostgreSQL (one replica each, with a volume).
- Gazebo in minikube (gazebo-scene: compose profile only).
- A Kubernetes cluster in CI: CI validates the manifests; minikube is
  checked by hand (verification spec).
- The verification document (verification spec).

## User flows
1. **Bring up.** `deploy/k8s/up.sh`: checks `minikube`, `kubectl`, `.env`;
   enables the `ingress` addon; builds the six images into minikube's image
   store; creates or updates the Secrets from `.env`; `kubectl apply -k
   deploy/k8s`; waits for the init Jobs and the rollouts; prints the URLs and
   the `/etc/hosts` line for the minikube IP. Re-running it is safe
   (idempotent).
2. **Tear down.** `deploy/k8s/down.sh` deletes the namespace; with `--purge`
   also the volumes (history, JetStream). Default keeps them.
3. **Launch.** `curl -X POST http://api.trajectory.local/launches`; any api replica answers (Service load balancing); the 429 window is
   global (KV, unchanged).
4. **Work sharing.** propagator, store, ros2-publisher replicas pull from
   their shared durable consumer; a pod killed mid-message is redelivered
   after the ack wait, idempotent on `launch_id` (unchanged).
5. **Config.** At start-up every replica reads the latest
   `config.<service>.set` of the `CONFIG` stream and applies it before
   consuming work, then follows new ones; the local file is the fallback only
   when the stream holds no message for the subject. It answers
   `config.<service>.applied` as today, so control-web shows "applied on k of
   n instances".
6. **Start/Stop.** control-web (adapter `kubernetes`, `KUBE_NAMESPACE=trajectory`)
   scales the deployment; Start restores the default replica count of the
   deployment.

Edge and error cases:
- NATS not ready when a service starts: the service retries with backoff
  (existing behavior); the pod is not restarted for it.
- Init Job fails (streams or DB role): `up.sh` stops with the Job's log and a
  non-zero exit; the services stay not ready.
- `.env` missing a variable: `up.sh` fails before applying anything, naming
  the variable, never printing a value.
- ingress addon not enabled or the hosts line missing: `up.sh` prints the fix.
- Re-run with changed `.env` values: Secrets are updated and the deployments
  that use them are restarted (checksum annotation).
- The stream's latest config is invalid for the service (refused): the
  service starts from its local file or defaults and publishes
  `PipelineError` and a refused `ConfigApplied`, as for a live set.
- `kubectl scale` forbidden (RBAC): control-web shows its adapter error
  (control-panel, unchanged).

## Screens and states
No new screens. control-web header shows "Kubernetes" instead of "Simulated:
no Kubernetes" (control-panel, unchanged).

## Data and API
Kubernetes objects (`deploy/k8s/`, Kustomize), namespace
`trajectory` (default):
| Object | Kind | Notes |
|---|---|---|
| nats | StatefulSet 1 + Service + PVC 1 Gi | `deploy/nats/nats.conf` as a ConfigMap, JetStream file storage on the PVC; monitor port 8222 for the probe (`/healthz?js-enabled-only=true`) |
| nats-init | Job | applies `proto/nats/streams/*.json` and the KV bucket, as compose `nats-init`; the JSON files through a ConfigMap generated from `proto/` |
| postgres | StatefulSet 1 + Service + PVC 2 Gi | `postgres:17-alpine` pinned as compose |
| db-init | Job | creates the login `viz_web` (as compose `db-init`), after store's migration V3 role exists: retries until `trajectory_reader` exists |
| api, viz-web, control-web | Deployment + ClusterIP Service | readiness and liveness on `GET /healthz` |
| propagator, store, ros2-publisher | Deployment, no Service | liveness: exec `kill -0 1` as the Dockerfiles; no readiness probe (they serve no traffic) |
| control-web | ServiceAccount `control-web`, Role, RoleBinding | get/list/watch `deployments`, `statefulsets`, `pods`; update/patch `deployments/scale`; namespace only |
| trajectory | Ingress (class `nginx`) | hosts `trajectory.local` (viz-web), `control.trajectory.local`, `api.trajectory.local`; viz-web with `proxy-buffering: off` and a 1 h read timeout for SSE |

Default replicas: api 2, propagator 2, store 2, viz-web 2,
ros2-publisher 1, control-web 1. Deployment names equal the service names
(control-panel alignment item). Annotation
`trajectory.local/default-replicas` on each pipeline deployment holds its
default count.

Secrets (created or updated by `up.sh` from the same `.env` as compose; never
committed, never printed or logged). Two separate database credentials: the
write one, used only by store, and the read-only one of viz-web (login
`viz_web`, role `trajectory_reader`):
| Secret | Keys | Used by |
|---|---|---|
| `postgres-admin` | `POSTGRES_USER`, `POSTGRES_PASSWORD` | postgres, db-init, store (as `DATABASE_USER`/`DATABASE_PASSWORD`: its initial write credentials, below the sealed ones; store writes as this user, as in compose) |
| `store-config-key` | `STORE_CONFIG_KEY` | store, control-web |
| `viz-web-db` | `VIZ_WEB_DB_PASSWORD` | viz-web, db-init |

Config files: the local config file of each worker (`*_CONFIG_PATH`) on an
`emptyDir`: a fallback per pod, the stream is the source.
Environment per Deployment: the same variables as `compose.yml`, plus
`CONTROL_WEB_ADAPTER=kubernetes`, `KUBE_NAMESPACE=trajectory` for control-web,
`API_HOST=0.0.0.0` and `VIZ_WEB_SERVER_HOST=0.0.0.0` (their defaults are
`127.0.0.1`; control-web already binds `0.0.0.0`). Ports: api 8000, viz-web
3001, control-web 5174. NATS keeps JetStream on its PVC (compose uses a
tmpfs).
Images: `trajectory/<service>:dev`, `imagePullPolicy: Never`, built into
minikube's image store by `up.sh`, no registry. Resources: requests on every container, memory limits.
Security context as the images: non-root, read-only root filesystem.

Contract changes: none to `docs/api/` or `proto/`. Behavior change in three
services (config at start-up), additive. control-web: Start uses the
annotation (no API change: the response already returns `replicas`).
Breaking for existing clients: no.

## Acceptance criteria
- [ ] On a fresh minikube with `.env` filled, `deploy/k8s/up.sh` ends with
      every pod ready and prints the URLs; a second run changes nothing.
- [ ] `kubectl get secrets -n trajectory` lists the three Secrets; no value of
      `.env` appears in `deploy/`, in a log of `up.sh` or of a pod.
- [ ] A launch through the ingress returns 202 and is visible in the viewer
      in under 2 s; a second within 300 s gets 429 from either api replica.
- [ ] With 2 propagator replicas, 10 launches (the KV key `last` of
      `launch_window` deleted with the `nats` CLI between them) are all
      stored once; deleting a propagator pod mid-run loses none.
- [ ] After a config Save, `kubectl rollout restart deployment/propagator`
      gives new pods that report the saved `config_version` in their
      heartbeat, with no file from the old pods.
- [ ] control-web shows "Kubernetes", the real replicas, and Stop then Start
      on propagator returns it to 2 replicas.
- [ ] The control-web ServiceAccount cannot scale anything outside
      `trajectory` nor delete a deployment (`kubectl auth can-i`).
- [ ] CI renders the manifests and validates them against the Kubernetes
      schemas.

## Test seams
- Config at start-up, per worker (propagator, store, ros2-publisher): the
  service against a real NATS (the existing integration setup: Testcontainers
  or `ci/nats-test.sh`) with a `ConfigSet` already in `CONFIG` before start:
  catches the read, the order (config before work), the fallback to the file
  when the stream is empty, the refused case; misses Kubernetes.
- control-web Start: the `kubernetes` adapter with the fake `kubectl` on
  `PATH` (existing seam) printing a deployment with the annotation: catches
  the replica count used; misses real RBAC.
- Manifests: `kustomize build deploy/k8s` + schema validation in CI: catches
  YAML, schema and reference errors; misses runtime behavior.
- End to end on minikube: by hand, the Kubernetes chapter of the
  verification document: catches everything above together; not automated.

## Reuse
- Manifest composition: Kustomize, built into `kubectl` (`apply -k`): no new
  tool.
- Stream definitions: `proto/nats/streams/*.json` and the `nats` CLI of
  `natsio/nats-box`, as compose `nats-init`.
- DB role: store's migration V3 and the compose `db-init` SQL, moved into the
  Job.
- kubectl adapter, RBAC needs: control-panel spec, implemented.
- Schema validation in CI: third-party `kubeconform` (Apache-2.0), pinned
  with its checksum in `ci/install-scanners.sh`.
- Ingress: the minikube `ingress` addon (ingress-nginx), no install of our own.

## Decisions
- 2026-11-29 — Namespace `trajectory`; NATS and PostgreSQL as single-replica StatefulSets with a volume; init as Jobs — mirrors compose, HA of the bus and DB is out of scope (default).
- 2026-11-29 — Single config source = the latest `config.<service>.set` of `CONFIG` (already `max_msgs_per_subject: 1`), read at start-up before work; the local file on an `emptyDir` is only the fallback — project.md, no new stream.
- 2026-11-29 — Pipeline workers have no HTTP endpoint: liveness `kill -0 1` as their Dockerfiles, no readiness — they take no traffic (default).
- 2026-11-29 — Ingress for viz-web without buffering and with a long read timeout — SSE through ingress-nginx (default).
- 2026-11-29 — Kustomize through `kubectl`, no Helm — no new tool (user).
- 2026-11-29 — Images built into minikube by `up.sh`, `imagePullPolicy: Never`, no registry — CI never pushes images (user).
- 2026-11-29 — Three ingress hosts: `trajectory.local`, `control.trajectory.local`, `api.trajectory.local` — no base-path change in the apps (user).
- 2026-11-29 — Secrets from the compose `.env`, created by `up.sh`; the write credentials (store) and the read-only ones (viz-web) stay separate; no value printed or logged — one source of local secrets (user).
- 2026-11-29 — Default replicas api 2, propagator 2, store 2, viz-web 2, ros2-publisher 1, control-web 1; Start restores the `trajectory.local/default-replicas` annotation — load balancing, and Start no longer drops a service to 1 (user).
- 2026-11-29 — CI renders the manifests and validates them with `kubeconform`; no cluster in CI, minikube checked by hand in the verification document — fast CI (user).
- 2026-11-29 — store keeps writing as the PostgreSQL superuser `POSTGRES_USER`, as in compose — acceptable for local use only; a known limit in the verification document (user).
- 2026-11-29 — Secrets never committed; checksums of the Secrets as pod annotations restart the pods when they change (default).

## Open questions
- (none)

## Task breakdown
| # | Role | Task | Depends on | Issue |
|---|---|---|---|---|
| 1 | backend | [propagator] At start-up read the latest `config.propagator.set` of `CONFIG` and apply it before consuming launches; local file only when the stream has none | — | - |
| 2 | backend | [store] At start-up read the latest `config.store.set` of `CONFIG` (sealed credentials) and apply it before consuming; then the local file, then `DATABASE_USER`/`DATABASE_PASSWORD` | — | - |
| 3 | backend | [ros2-publisher] At start-up read the latest `config.ros2-publisher.set` of `CONFIG` and apply it before consuming; local file only when the stream has none | — | - |
| 4 | backend | [control-web] Start scales to the deployment's `trajectory.local/default-replicas` annotation (1 when absent or invalid); the adapter's `scale` takes that count instead of only 0 or 1 | — | - |
| 5 | devops | [repo] `deploy/k8s/` Kustomize base: namespace, NATS and PostgreSQL StatefulSets, `nats-init` and `db-init` Jobs, the six Deployments and Services with replicas, probes, resources, security context, ConfigMaps | — | - |
| 6 | devops | [repo] RBAC of control-web, Ingress, Secrets from `.env`, `deploy/k8s/up.sh` and `down.sh`, the minikube section of `deploy/k8s/README.md` | 5 | - |
| 7 | devops | [repo] CI job: `kustomize build deploy/k8s` and schema validation | 5, 6 | - |

## Readiness checklist
- [x] goal, users and out of scope agreed
- [x] every flow has its error and edge cases
- [x] every screen has empty, loading, error and success states (no new screens)
- [x] contract changes written, breaking changes approved by the user (none)
- [x] acceptance criteria are observable
- [x] test seams agreed
- [x] reuse decided: team libraries and new dependencies named, or "none"
- [x] task breakdown with roles and dependencies
- [x] no open questions
