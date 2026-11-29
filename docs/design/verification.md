---
feature: verification
ready: yes
updated: 2026-11-29
owner: designer
milestone: M6
---

# Verification

## Goal
The verification document shows that the system does what `project.md`
promises, requirement by requirement. For every requirement it says how it is
verified: by an automated test (named, with the CI job that runs it), or by a
procedure a person runs by hand on compose or minikube, with the expected
result. It also keeps a record of each verification run.

It is for the operator (the user), who runs the manual checks before a demo or
a release, and for the reviewers of the project. It works when every
requirement of `project.md` (core flows, errors, non-functional requirements)
appears in it with a method, and a run on minikube records pass or fail for
every manual check.

It is a team task (project.md): one agent who knows every role writes it and
runs what it can. It is not the writer's software documentation in
`docs/software/`.

## Out of scope
- New automated tests: the document links the existing ones. A requirement
  without a test, and without a way to check it by hand, is listed as a gap,
  and the gap becomes its own task.
- The Gazebo chapter (gazebo-scene, row 3: it adds a chapter to this
  document).
- Load or performance testing beyond the 2 s latency check.
- The manuals and the ICD (`docs/software/`, writer).

## User flows
1. **Read.** The operator opens `docs/verification/README.md`.
   It lists the requirements (an id, the text, the source in `project.md` or
   a spec, the method, the chapter) and the run records.
2. **Run a manual check.** The operator follows a chapter's procedure. Each
   step is a command to copy (`curl`, `kubectl`, the `nats` CLI) or a UI
   action, followed by the expected output. Then the operator writes the
   result in a new run record.
3. **Record a run.** A run is a file `docs/verification/runs/<yyyy-mm-dd>-<env>.md`
   (env is `compose` or `minikube`). It holds the commit, the environment
   versions, and for each manual check: pass, fail, or not verified, with a
   note. "Not verified" means the check was not run (for example, the agent
   had no minikube) and it is never counted as passed.
4. **Gaps.** When the team task finds a requirement without an automated test
   or a manual check, it lists it in a "Gaps" section. It does not write the
   test. The gap is reported to the user in the merge request.

Edge cases:
- A check that fails during the team task's own run is recorded as fail with
  what was seen, and reported in the merge request. The task does not fix the
  service (the owning role does, in its own task).
- A requirement that cannot be checked in an environment (Kubernetes RBAC on
  compose, for example) is marked "n/a on compose".
- The task agent cannot run minikube (or a browser, or a ROS2 network): it
  records those checks as "not verified", with the reason, and reports them
  in the merge request.

Known limits (a section of the README, listed and not fixed):
- store writes as the PostgreSQL superuser (`POSTGRES_USER`), in compose and
  in minikube. That is acceptable for local use only.

## Screens and states
None (a Markdown document). The checks of the UI (viewer, control panel) are
procedures in the browser, with the expected screen and states named after
their specs.

## Data and API
Document structure: `docs/verification/`
- `README.md`: the purpose, how to run the checks, the known limits, the
  gaps, and the traceability table
  (requirement id `VR-<n>`, requirement, source, method: `auto <test> (<CI
  job>)` or `manual <chapter>#<step>`, environments).
- One chapter per area: `setup.md` (compose and minikube from zero),
  `launch.md` (202/422/429/503), `propagation.md` (accuracy against closed
  forms, no lift-off, time limit), `storage.md` (idempotency, PostgreSQL down),
  `ros2.md` (topics, degraded without a network), `viewer.md` (live, history,
  playback, states, accessibility checks), `control.md` (status, start/stop,
  config, write-only credentials), `kubernetes.md` (replicas and work sharing,
  config at start-up, RBAC, Secrets, ingress, the 2 s latency),
  `non-functional.md` (logs as JSON, no secret in logs, browsers, WCAG
  through the axe tests).
- `runs/`: one file per run, as in flow 3.
- Gazebo adds `gazebo.md` and its rows (gazebo-scene row 3, issue #30,
  which stays a team task).

Routing: row 1 adds `docs/verification/ → team` to "How work is delegated"
in `AGENTS.md`. The folder had no owner before.

No contract change. Breaking for existing clients: no.

## Acceptance criteria
- [ ] Every core flow, error rule and non-functional requirement of
      `project.md` has a `VR-<n>` row with a method; a reviewer finds none
      missing.
- [ ] Every `auto` row names a test that exists and the CI job that runs it
      (the jobs of `ci.yml`).
- [ ] Every manual step has a command or UI action and an expected result
      that can be checked without interpretation.
- [ ] One run record for compose and one for minikube, written by the team
      task, with every manual check pass, fail, or not verified with a
      reason; nothing not run is recorded as pass.
- [ ] The README lists the known limits, at least store writing as the
      PostgreSQL superuser.
- [ ] The "Gaps" section lists the requirements without verification, or
      "none".

## Test seams
- The document itself: reviewed in the merge request against `project.md`
  and the specs. A review catches missing requirements and broken test
  names, but not checks that are wrong yet look plausible.
- The manual procedures: executed once by the team task (the run records).
  This catches procedures that do not work, but not drift over time: a
  procedure must be updated together with the behavior it checks.

## Reuse
- The automated tests of every service, as they are: linked, not copied.
- `compose.yml`, `deploy/k8s/up.sh` (kubernetes-deployment), the `nats` CLI
  of `natsio/nats-box`: the tools of the procedures. Nothing new.
- New dependencies: none.

## Decisions
- 2026-11-29 — The verification document is a traceability table plus
  manual procedures and run records, written by a team task — project.md
  (team, not writer); the Gazebo chapter plugs into it.
- 2026-11-29 — Gaps are listed, not fixed, by the verification task — one
  task per role and service (default).
- 2026-11-29 — In `docs/verification/`: a README, one chapter per area,
  `runs/`; `AGENTS.md` routes the folder to team — one place, and the Gazebo
  chapter plugs in (user).
- 2026-11-29 — The team task runs the checks on compose and minikube and
  writes both run records; a check it cannot run is "not verified", never
  passed (user).
- 2026-11-29 — Known limits are recorded, starting with store writing as the
  PostgreSQL superuser — acceptable for local use only (user).
- 2026-11-29 — The Gazebo chapter (#30) stays a team task — project brief
  (user).

## Open questions
- (none)

## Task breakdown
| # | Role | Task | Depends on | Issue |
|---|---|---|---|---|
| 1 | team | [repo] Verification document in `docs/verification/`: README with the traceability table, the known limits and the gaps; chapters for compose (setup, launch, propagation, storage, ros2, viewer, control, non-functional); a compose run record; the `docs/verification/ → team` routing line in `AGENTS.md` | — | - |
| 2 | team | [repo] Kubernetes chapter of the verification document (replicas, config at start-up, RBAC, Secrets, ingress, 2 s latency) and a minikube run record of every chapter | 1, kubernetes-deployment#1, kubernetes-deployment#2, kubernetes-deployment#3, kubernetes-deployment#4, kubernetes-deployment#6 | - |

## Readiness checklist
- [x] goal, users and out of scope agreed
- [x] every flow has its error and edge cases
- [x] every screen has empty, loading, error and success states (no screens)
- [x] contract changes written, breaking changes approved by the user (none)
- [x] acceptance criteria are observable
- [x] test seams agreed
- [x] reuse decided: team libraries and new dependencies named, or "none"
- [x] task breakdown with roles and dependencies
- [x] no open questions
