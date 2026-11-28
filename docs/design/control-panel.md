---
feature: control-panel
ready: yes
updated: 2026-11-28
owner: designer
milestone: M4
features: control-panel
---

# Control panel: status, start/stop, config

## Goal
The operator sees on one page whether every part of the pipeline is running
and healthy, starts and stops the pipeline services, and changes the
propagator, store and ros2-publisher config without editing files or
restarting anything.
It works when: the services table shows every service with its replicas and
its heartbeat state, refreshed every 5 s, and a service without a heartbeat
for 15 s shows `unknown`; Stop (after a confirmation) scales the deployment to
0 and the row shows 0/0 at the next refresh; Start scales it to 1; a saved
config is confirmed by the service's `ConfigApplied` and is the snapshot of
the next launch; the page passes axe at 768 and 1280 px and works from the
keyboard.

## Out of scope
- ros2-publisher applying its config (subscribing to
  `config.ros2-publisher.set`, using the configured network and topics,
  answering with `ConfigApplied`): ros2-publishing (M5). M4 adds only the
  payload to `proto/` and the form.
- Kubernetes manifests, the ServiceAccount and its RBAC, replicas > 1 (M6).
- JetStream as the config source at start-up (M6): in M4 a service applies
  only the configs sent while it runs.
- Start/Stop of PostgreSQL, NATS and control-web itself (read-only rows).
- Logs, metrics, the `pipeline.errors` list, the launch history (viz-web).
- Authentication (`project.md`: one user, inside minikube).
- Layouts below 768 px: at 320 px the page only stacks without horizontal
  scroll (the Playwright config runs every test there).

## User flows
1. **Open.** The operator opens the control panel (`/`): the services table
   loads from `GET /api/services`, then refreshes every 5 s; the config cards
   load from `GET /api/config/propagator`, `GET /api/config/store` and
   `GET /api/config/ros2-publisher`.
2. **Status.** Per service the row shows replicas ready/desired (from the
   Kubernetes adapter) and the state from the latest `status.<service>`
   heartbeat of each instance: the worst state among the instances heard in
   the last 15 s (`down` > `degraded` > `ok`); `unknown` when none; detail,
   version and config version of the worst instance; age of the latest
   heartbeat. NATS: the state of the server's own NATS connection. PostgreSQL:
   replicas only, state "not monitored" (store's heartbeat reports database
   problems).
3. **Stop.** Stop on a running service opens a confirmation dialog ("Stop
   propagator? Launches wait in JetStream until it is started again.");
   Confirm calls `POST /api/services/{name}/stop` (scale to 0); the row shows
   "Stopping…" until the adapter reports 0 ready.
4. **Start.** Start on a stopped service opens a confirmation dialog; Confirm
   calls `POST /api/services/{name}/start` (scale to 1); "Starting…" until 1
   ready and a heartbeat arrives.
5. **Change the propagator config.** The card shows the config in force
   (latest `ConfigApplied` with `ok`): propagation time, sample step, version,
   applied at. The operator edits, the form validates as they type (ranges and
   the 100000-sample cap), Save calls `PUT /api/config/propagator`; the server
   validates again, assigns the next version, sends `ConfigSet` and waits up
   to 5 s for a `ConfigApplied` of that version. Success: "Applied as version
   n" and the values in force update. Refused (`ok = false`): the service's
   error is shown, the form keeps the edits.
6. **Change the store config.** The card shows the table prefix in force and
   empty User and Password fields ("Leave empty to keep the current
   credentials"; never filled from the server). A new prefix asks a
   confirmation ("A new prefix starts new, empty tables; the viewer's history
   shows only the prefix in force."). The server seals the credentials with
   `STORE_CONFIG_KEY` (`proto/README.md` > Store config) before sending;
   after Save the password fields are cleared.
7. **Change the ros2-publisher config.** The card shows the config in force
   and, when newer, the latest one sent ("Sent as version n, not
   confirmed"). Fields: ROS2 network (None, or a domain id and optional static
   peers) and the trajectory topic. Save works as for the propagator, with
   no special case: until M5 the publisher does not answer, so a save ends in
   the "no confirmation" state with the hint "ros2-publisher applies its
   config from M5"; M5 turns it into "Applied" without a change here.

Edge cases:
- A start/stop on a service already in that state: 200, nothing changes.
- The adapter fails (Kubernetes API unreachable, forbidden, `kubectl` error or
  timeout): `GET /api/services` still answers with the heartbeat part,
  `replicas: null` and an `adapter_error`; start/stop answer 502 with a
  problem body; the page shows a warning banner and disables Start/Stop.
- NATS down at the control-web server: every state is `unknown`, a banner says
  "Message bus disconnected"; config Save answers 503; the adapter part still works.
- Save while the service has no ready replica: Save is disabled with the text
  "Start <service> to change its config" (in M4 a stopped service never reads
  a config sent while it was down).
- No `ConfigApplied` within 5 s: 504 with a problem body; the card says "No
  confirmation from <service> within 5 s"; the `ConfigSet` stays the latest
  on `CONFIG` and shows as `latest_set`.
- Two saves at once (two tabs or two server replicas): the version is assigned
  with an optimistic check on the `CONFIG` stream (expected last sequence of
  the subject); the loser gets 409 "Config changed meanwhile, reload".
- A service that never sent a `ConfigApplied`: the card shows the defaults
  ("version 0, defaults") from the spec of the service.
- A heartbeat that does not decode: ignored, logged, `PipelineError`.
- Several instances (M6): the state is the worst of them; the config card
  shows "applied on k of n instances" from the `ConfigApplied` of each
  instance for the latest version.

## Screens and states
One page, `/`.

| Screen / component | States | Notes |
|---|---|---|
| Header | — | h1 "Control panel"; bus badge (ok "Bus connected", danger "Bus disconnected"); adapter badge ("Kubernetes", or warning "Simulated: no Kubernetes" with the fake adapter) |
| Services table | loading (skeleton rows), error (message + Retry, when `GET /api/services` fails), success | columns: Service, Replicas (ready/desired, "—" when unknown), State (badge with text: ok, degraded, down, unknown, not monitored), Detail, Version, Config version, Last heartbeat ("3 s ago"), Action; rows api, propagator, store, ros2-publisher, viz-web, control-web, PostgreSQL, NATS; refreshed every 5 s without moving the focus; never empty (the list is fixed) |
| Action cell | Start, Stop, pending ("Starting…"/"Stopping…", disabled), disabled while the adapter fails, read-only ("Read-only" text, no button) | Stop is the danger button, Start the primary |
| Confirmation dialog | open, submitting, error (the problem message, dialog stays open) | modal `role="dialog"`, `aria-modal`, focus on Cancel, Escape cancels, focus back to the button |
| Propagator config card | loading, error (+ Retry), stopped (Save disabled with the reason), editing (inline field errors), saving, success ("Applied as version n"), refused (service error), no confirmation (504) | fields Propagation time (s), Sample step (s), with units and ranges as hint text; "In force: version n, applied at hh:mm:ss" |
| Store config card | same as the propagator card | fields Table prefix, DB user, DB password (`type=password`, `autocomplete="new-password"`); prefix confirmation dialog |
| ROS2 publisher config card | same as the propagator card, plus "sent, not confirmed" | fields ROS2 network (radio None / Domain), Domain id, Static peers (one per line), Trajectory topic; "Sent as version n, not confirmed" when the latest sent version is newer than the one in force |
| Live region | — | polite: refresh errors, start/stop results, save results |

Responsive behavior: at 1280 px the services table spans the width, the
three config cards sit below it in a three-column grid. At 768 px the cards
stack in one column; the table keeps its columns and scrolls inside its own
container if needed. At 320 px the same column.
Accessibility: WCAG 2.2 AA; real `<table>` with header cells; state never by
color alone (badge text); every control has a visible label and focus; field
errors linked with `aria-describedby` and announced; 44 px targets; the 5 s
refresh never steals focus and does not re-announce unchanged rows.
Tokens: only from the design system (`--color-ok`, `--color-warning`,
`--color-danger`, `--color-fg-muted` for unknown and not monitored); new
tokens proposed here: none.

## Data and API
Entities and fields: ServiceStatus and the config payloads of `proto/`, plus
the new `Ros2PublisherConfig`; no database.

Service list (fixed, in the server): api, propagator, store, ros2-publisher,
viz-web (controllable: the deployment of the same name); control-web,
postgres, nats (read-only).

Contract changes (applied by backend to `services/control-web/server/openapi.yaml`):
- `GET /api/services` → 200 `{bus: "connected"|"disconnected", adapter:
  "kubernetes"|"fake", adapter_error: string|null, services: [{name,
  controllable: bool, replicas: {ready, desired}|null, state:
  "ok"|"degraded"|"down"|"unknown"|"not_monitored", detail, version,
  config_version, last_heartbeat_at, instances: [{instance, state, detail,
  version, config_version, sent_at}]}]}`.
- `POST /api/services/{name}/start` and `/stop` → 200 `{name, replicas}`;
  404 unknown name; 409 read-only service; 502 adapter failure.
- `GET /api/config/{service}` (`propagator`, `store`, `ros2-publisher`) →
  200 `{service, in_force: {config_version, applied_at, values}|null,
  latest_set: {config_version, values}|null, instances: [{instance,
  config_version, ok, error, applied_at}], defaults}`; values never contain
  credentials (store: `{table_prefix}` only).
- `PUT /api/config/{service}` with `{values}` (propagator:
  `{propagation_time_s, sample_step_s}`; store: `{table_prefix, db_user?,
  db_password?}`, both or neither; ros2-publisher: `{domain_id: integer|null, static_peers: [string],
  trajectory_topic}`) → 200
  `{config_version, applied}`; 422 every bad field (problem+json, as the api);
  409 version conflict or refused by the service (with its error); 503 bus
  down; 504 no confirmation in 5 s.
- Errors: `application/problem+json` everywhere under `/api`.
- `/` serves the built UI (`@fastify/static`), Vite proxies `/api` in dev.
- `status.control-web` heartbeat every 5 s, like every service.

Server environment: `NATS_URL`, `STORE_CONFIG_KEY` (base64, 32 bytes; never
logged), `CONTROL_WEB_ADAPTER` (`fake` | `kubernetes`, default `fake`),
`KUBE_NAMESPACE` (for `kubernetes`). Deployment names equal the service names
(an M6 alignment item).

Kubernetes adapter (`kubernetes`): the server runs the `kubectl` binary with
`execFile` (argument array, never a shell), a 5 s timeout and JSON output:
`kubectl get deployments,statefulsets -n <ns> -o json` for the replicas
(`status.readyReplicas`, `spec.replicas`), `kubectl scale deployment/<name>
--replicas=<0|1> -n <ns>` for start/stop. A non-zero exit or a timeout is an
adapter error (stderr logged, never passed to the UI as is). The fake adapter
keeps the replicas in memory, one per service at start.

`proto/` change (backend, `[proto]`, additive, `buf breaking` passes):
`trajectory.v1.Ros2PublisherConfig`, new oneof members
`ConfigSet.ros2_publisher = 5` and `ConfigApplied.ros2_publisher = 9`, the
validation rules and defaults in `proto/README.md` > Config payloads;
`@albertoriorda95/trajectory-proto` 0.3.0 (minor; the task bumps the
version and writes the changelog, the user pushes the tag and publishes the
package). The control-web server
moves to 0.3.0; the other consumers may stay on 0.2.0 (an unknown oneof
member is ignored).

`Ros2PublisherConfig`:
| Field | Type | Rule | Default (no config: version 0) |
|---|---|---|---|
| `domain_id = 1` | `optional uint32` | 0–232; unset = no ROS2 network (the publisher stays `degraded`) | `ROS_DOMAIN_ID` of the environment, else unset |
| `static_peers = 2` | `repeated string` | 0–8 entries, each a hostname or an IPv4 address; given to the node as `ROS_STATIC_PEERS` | `ROS_STATIC_PEERS` of the environment, else empty |
| `trajectory_topic = 3` | `string` | absolute ROS2 name `^(/[a-z][a-z0-9_]*)+$`, at most 128 characters, no `__` | `/trajectory` |
More topics are added by ros2-publishing (M5) as new fields (not breaking),
each with its form field in a task of that spec.

`docs/api/openapi.yaml`: unchanged.
Breaking for existing clients: no (new routes, additive proto fields).

## Acceptance criteria
- [ ] The table lists the eight rows; with the stack up every pipeline service shows `ok` within 10 s of opening the page.
- [ ] A service whose heartbeat stops shows `unknown` within 20 s (15 s timeout + 5 s refresh).
- [ ] Stop → confirm → the row shows 0/0 at the next refresh; Start → confirm → 1/1 and `ok`; Cancel changes nothing.
- [ ] PostgreSQL, NATS and control-web have no Start/Stop.
- [ ] With the fake adapter the header shows "Simulated: no Kubernetes".
- [ ] Saving propagation time 120 s shows "Applied as version n", and the next `POST /launches` carries 120 in its snapshot.
- [ ] Propagation time 3601, sample step 0.0001 or a ratio above 100000 is refused in the form and, if sent anyway, with 422.
- [ ] A new table prefix asks a confirmation; after Save the viewer's history is empty for the new prefix.
- [ ] The ROS2 card validates its fields, and a save puts a `ConfigSet` with the `ros2_publisher` payload on `config.ros2-publisher.set` (seen with `nats sub`).
- [ ] The DB password is never in a response, a log line or the page after Save.
- [ ] With NATS stopped the bus banner appears and Save answers 503.
- [ ] axe passes at 320, 768 and 1280 px; every action works from the keyboard.

## Test seams
- Server: every route through Fastify `inject` with a fake bus and the fake adapter (Vitest): catches the aggregation (worst state, 15 s timeout), validation, version assignment, sealing (decrypts with the key), the status codes and problem bodies; misses real NATS and Kubernetes.
- Kubernetes adapter: the `kubernetes` adapter with a fake `kubectl` executable first on `PATH` (a script that records its arguments and prints canned JSON, exits non-zero or hangs on demand; Vitest): catches the arguments, the parsing, timeouts and errors; misses a real cluster (M6 on minikube).
- Integration: the server against real NATS (Testcontainers) with the streams of `proto/nats/streams/` and a scripted fake service answering `config.*.set`: catches the subjects, the optimistic version check, the 5 s wait, heartbeats from the wire; misses the real services.
- proto: `buf lint`, `buf breaking`, the library's round-trip test for the new payload: catches field numbers and generation; misses the publisher.
- UI page: Playwright + axe at 320, 768 and 1280 px, `/api` mocked with `page.route()`: catches states, dialogs, form validation, focus, refresh without focus loss; misses real data.

## Reuse
- Team library `@albertoriorda95/trajectory-proto` 0.3.0 (0.2.0 plus `Ros2PublisherConfig`, made by row 1 in `libs/trajectory-proto/`, the `proto` service): `ServiceStatus`, `ConfigSet`, `ConfigApplied`, `PropagatorConfig`, `StoreConfig`, `Ros2PublisherConfig`, `statusSubject`, `configSetSubject`, `configAppliedSubject`, `SERVICE_NAMES`; the control-web rows only consume it.
- NATS: nats.js v3, as in viz-web.
- Sealing: `node:crypto` AES-256-GCM (persistence.md), no dependency.
- Kubernetes: the `kubectl` binary through `node:child_process` `execFile`, pinned in the image with its checksum (Apache-2.0); no client library (user's choice).
- Serving the UI: `@fastify/static` (as viz-web); UI types: `openapi-typescript`.
- Status aggregation, validation, dialog: written here (small).

## Decisions
- 2026-11-28 — Eight fixed rows; Start/Stop on api, propagator, store, ros2-publisher, viz-web; control-web, PostgreSQL and NATS read-only — stopping control-web would kill the page; the infrastructure is not the operator's to stop.
- 2026-11-28 — Config forms for propagator, store and ros2-publisher in M4; `Ros2PublisherConfig` is added to `proto/` as a minor change (trajectory-proto 0.3.0), the publisher applies it in M5 — the brief puts the ROS2 form in M4 (user).
- 2026-11-28 — The Kubernetes adapter runs the `kubectl` binary (`execFile`), tested with a fake `kubectl` on `PATH`; the fake adapter in compose and CI, shown by a "Simulated: no Kubernetes" badge — user's choice, no client library.
- 2026-11-28 — Start scales to 1, Stop to 0, both after a confirmation dialog; restoring replicas > 1 is left to M6 — project.md.
- 2026-11-28 — NATS state from the server's own connection; PostgreSQL shows replicas and "not monitored" (store's heartbeat reports database problems) — neither sends a heartbeat.
- 2026-11-28 — Save: server-side validation, next version with an optimistic check on the `CONFIG` stream (409 on conflict), wait up to 5 s for `ConfigApplied` (200/409/504), disabled while the service has no ready replica, prefix change confirmed, credentials write-only — no silent lost update, no config sent to a stopped service.

- 2026-11-28 — `Ros2PublisherConfig` has `domain_id` (optional, 0–232), `static_peers` (≤ 8) and `trajectory_topic` (default `/trajectory`); the environment gives the version-0 defaults; M5 adds more topics as new fields — the ROS2 topics are M5's design, M4 adds only what the form needs.
- 2026-11-28 — A ros2-publisher save uses the same flow as the others and ends in "no confirmation" until M5 — one code path, M5 changes nothing in control-web.
- 2026-11-28 — A pinned `kubectl` with a verified checksum ships in the control-web image in M4 — the image is ready for M6; compose keeps the fake adapter.

## Open questions
- (none)

## Task breakdown
| # | Role | Task | Depends on | Issue |
|---|---|---|---|---|
| 1 | backend | [proto] `Ros2PublisherConfig` and the oneof members `ConfigSet.ros2_publisher = 5`, `ConfigApplied.ros2_publisher = 9`; `proto/README.md` > Config payloads (rules, defaults); `libs/trajectory-proto`: version bumped to 0.3.0 and changelog entry, round-trip test for the new payload (the user pushes the tag and publishes the package); alignment entry | — | - |
| 2 | backend | [control-web] Server contract and status: `server/openapi.yaml` with every route of this spec; heartbeat aggregation from `status.*`; adapter port with the fake and the `kubectl` adapter (fake `kubectl` in tests); `GET /api/services`, start/stop; `status.control-web`; serving the built UI; Vitest with fakes, integration on NATS | — | - |
| 3 | backend | [control-web] Server config, consuming trajectory-proto 0.3.0: `GET`/`PUT /api/config/{service}` for propagator, store and ros2-publisher, validation, version with the optimistic check, sealing with `STORE_CONFIG_KEY`, wait for `ConfigApplied`, `latest_set`; Vitest, integration on NATS with a scripted service | 1, 2 | - |
| 4 | devops | [repo] compose: control-web gets `NATS_URL`, `STORE_CONFIG_KEY`, `CONTROL_WEB_ADAPTER=fake`, depends on `nats-init`; the image builds the UI, ships `dist/` and a pinned `kubectl` binary with its checksum verified | 2 | - |
| 5 | frontend | [control-web] Page and services table: header badges, table with 5 s refresh, Start/Stop with the confirmation dialog, Vite `/api` proxy, `openapi-typescript` types, Playwright + axe with mocks | 2 | - |
| 6 | frontend | [control-web] Config cards for propagator, store and ros2-publisher: validation, save states (including "sent, not confirmed"), prefix confirmation, write-only credentials, Playwright + axe with mocks | 3, 5 | - |

## Readiness checklist
- [x] goal, users and out of scope agreed
- [x] every flow has its error and edge cases
- [x] every screen has empty, loading, error and success states
- [x] contract changes written, breaking changes approved by the user
- [x] acceptance criteria are observable
- [x] test seams agreed
- [x] reuse decided: team libraries and new dependencies named, or "none" (trajectory-proto 0.3.0 from row 1; nats.js, node:crypto, kubectl binary, @fastify/static, openapi-typescript)
- [x] task breakdown with roles and dependencies
- [x] no open questions
