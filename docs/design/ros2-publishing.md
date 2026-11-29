---
feature: ros2-publishing
ready: yes
updated: 2026-11-29
owner: designer
milestone: M5
features: ros2-publishing
---

# ROS2 publishing: the C++ ROS2 Jazzy publisher

## Goal
ros2-publisher turns every `TrajectoryComputed` on `trajectories.computed`
into one ROS2 message on the configured trajectory topic (default
`/trajectory`), whole, with no real-time pacing (`project.md`). It applies its
config from `config.ros2-publisher.set` (the M4 control-panel card), saves it
to a local file and confirms it on `config.ros2-publisher.applied`. With no
ROS2 network configured it stays up and reports `degraded` on
`status.ros2-publisher`. Its ROS2 message types are the contract that
gazebo-scene (Later) listens to.

Success: with compose and a ROS2 network set, a `POST /launches` makes one
trajectory appear on `ros2 topic echo /trajectory` in a sibling Jazzy
container within 2 s, with the same launch_id and samples; a save on the
control-web ROS2 card ends in "Applied"; with no network the service reports
`degraded` and keeps running.

## Out of scope
- Real-time pacing, per-sample streaming, extra topics (for example a
  `nav_msgs/Path` for RViz). More topics are later new fields
  of `Ros2PublisherConfig` (not breaking).
- Gazebo and any consumer of the ROS2 messages (gazebo-scene, Later).
- Subscribing to anything on ROS2: the service only publishes.
- Kubernetes manifests, replicas > 1, JetStream as the config source at
  start-up (M6). The design must not prevent replicas (shared durable
  consumer), but M5 runs one instance.
- Any change to control-web: its ROS2 card (M4) turns "no confirmation" into
  "Applied" by itself once the publisher answers.

## User flows
1. **Trajectory published.** ros2-publisher pulls a `TrajectoryComputed`
   from its durable consumer on `trajectories.computed`, validates it,
   converts it to `ros2_publisher_msgs/msg/Trajectory`, publishes it on the
   trajectory topic, then acks the input.
2. **Config applied.** A `ConfigSet` with the `ros2_publisher` payload
   arrives on `config.ros2-publisher.set`. The publisher validates it
   (`proto/README.md` > Ros2-publisher config, and the version rule of
   propagation), writes it atomically to its local file, puts it in force and
   answers `ConfigApplied` (ok = true, the config in force). A new topic
   recreates the ROS2 publisher; a new domain id or static peers restart the
   ROS2 context inside the process, NATS untouched. Invalid:
   ok = false with the reason, the config in force unchanged.
3. **No ROS2 network.** `domain_id` unset (config, or `ROS_DOMAIN_ID` of the
   environment at version 0): no ROS2 context is started; trajectories are
   acked and dropped with a log line "no ROS2 network: trajectory <id> not
   published", no `PipelineError`; heartbeat `degraded`,
   detail "no ROS2 network configured".
4. **Restart.** At start-up the local file (none: the version-0 defaults
   from the environment), then a `ConfigApplied` of the config in force, as
   propagation does.
5. **Heartbeat.** Every 5 s a `ServiceStatus` on `status.ros2-publisher`:
   `ok` (detail "publishing on <topic>, <n> subscribers"), or `degraded` with
   the reason (no ROS2 network, consumer missing, local file unreadable or
   unwritable, ROS2 context failed to start); `config_version` = the version
   in force.

Edge and error cases:
- A `TrajectoryComputed` that does not decode, has an empty `launch_id`, an
  enum at `*_UNSPECIFIED`, or no samples: terminated (no redelivery), logged,
  a `PipelineError` (service `ros2-publisher`, subject
  `trajectories.computed`). Nothing is published on ROS2.
- The same launch delivered twice: the publisher keeps the last 256
  published launch_ids in memory; a duplicate is acked without publishing
  again (idempotent on `launch_id`). After a restart the set is empty: a
  redelivery is published once more, harmless (same content).
- ROS2 publish throws: nak with a delay (redelivered), status `degraded`.
- NATS down: reconnection with the foundations backoff; the ROS2 side keeps
  running; the process never exits because NATS is down.
- The ROS2 context fails to start with a new domain/peers (for example an
  rmw error): `ConfigApplied` ok = false with the reason, the previous
  config back in force.
- Largest trajectory (100000 samples, about 9 MB as a ROS2 message): published
  whole; the QoS below must carry it (checked by an integration test).

## Screens and states
None (no UI). The control-web ROS2 card (M4) is unchanged.

## Data and API
### ROS2 messages (new contract, `services/ros2-publisher/msg/`)
A separate interface package `ros2_publisher_msgs` (ament_cmake +
rosidl) in `services/ros2-publisher/msg/`, so that consumers (gazebo-scene)
depend on the types only. Field names and units mirror `trajectory.v1`. The package folder is
`services/ros2-publisher/msg/` (its `package.xml`, `CMakeLists.txt`, and the
files in `msg/msg/`); the node package `ros2_publisher` is the rest of
`services/ros2-publisher/`.

Stability: these two messages are a contract that gazebo-scene reuses
unchanged. In ROS2 Jazzy any edit of a message (even an added field) changes
its type hash and breaks mixed builds, so once row 1 is merged they are not
edited: a new need is a new message type on a new topic (a new
`Ros2PublisherConfig` field). Any change to them is an alignment change
(affected role: whoever owns gazebo-scene) and needs the user's approval.

`Trajectory.msg`:
```
# One computed trajectory, whole. Frame ENU (x east, y north, z up), SI units.
uint8 END_REASON_GROUND=1
uint8 END_REASON_TIME_LIMIT=2

std_msgs/Header header                    # stamp = computed_at, frame_id = "world"
string launch_id
builtin_interfaces/Time accepted_at
# the launch as requested
float64 mass_kg
float64 x_m
float64 y_m
float64 z_m
float64 azimuth_deg
float64 elevation_deg
float64 force_n
float64 burn_duration_s
# the propagation settings used
float64 propagation_time_s
float64 sample_step_s
float64 gravity_mps2
uint64 config_version
# the result
uint8 end_reason
float64 flight_time_s
float64 max_height_m
float64 range_m
TrajectorySample[] samples                # in order of seq
```
`TrajectorySample.msg`:
```
uint8 PHASE_BURN=1
uint8 PHASE_BALLISTIC=2

uint32 seq
float64 t_s
float64 x_m
float64 y_m
float64 z_m
float64 vx_mps
float64 vy_mps
float64 vz_mps
uint8 phase
```
Topic: `trajectory_topic` of the config (default `/trajectory`). QoS:
reliable, transient local, keep last 1 — a subscriber that joins late gets
the latest trajectory ("live" = the latest).
Documented in `services/ros2-publisher/README.md` (topic, QoS, messages),
the reference for gazebo-scene.

### NATS (`proto/`, unchanged)
- In: `trajectories.computed` (`TrajectoryComputed`), durable pull consumer
  `ros2-publisher` on the `TRAJECTORIES` stream, filter
  `trajectories.computed`, explicit ack, ack wait 30 s, shared by replicas
  (M6).
- Config: a subscription to `config.ros2-publisher.set` per instance,
  delivering only new messages (M6 changes it to the latest of the stream);
  answers on `config.ros2-publisher.applied` with the `ros2_publisher`
  member.
- Out: `pipeline.errors`, `status.ros2-publisher`.
No proto change: `Ros2PublisherConfig` exists since M4.

Config version: higher applied, equal re-acknowledged (ok = true, no
change), lower ok = false `stale version` (as propagation).

Config validation (as in `proto/README.md` > Ros2-publisher config):
`domain_id` 0–232 or unset; `static_peers` 0–8 entries, each a hostname or
an IPv4 address; `trajectory_topic` `^(/[a-z][a-z0-9_]*)+$`, at most 128
characters, no `__`; `service` = `ros2-publisher` and the payload
`ros2_publisher` set.

Local file: JSON `{"config_version", "domain_id" (number or null),
"static_peers", "trajectory_topic"}` at `ROS2_PUBLISHER_CONFIG_PATH` (default
`/var/lib/ros2-publisher/config.json`), written to a temporary file and
renamed. Unreadable or corrupt at start-up: log it, start with the version-0
defaults, `degraded` until a valid set is applied.

Environment: new `NATS_URL`, `ROS2_PUBLISHER_CONFIG_PATH`; existing
`ROS_DOMAIN_ID`, `ROS_STATIC_PEERS` (the version-0 defaults only).

Logs: structured JSON, one line per trajectory (launch_id, outcome:
published / duplicate / no network / rejected, samples, duration) and per
config set (version, ok). The ROS2 logs (rcl) keep going to ROS_HOME.

Breaking for existing clients: no (the ROS2 messages are new).

## Acceptance criteria
- [ ] Unit: the conversion of a `TrajectoryComputed` to `Trajectory` keeps every field and sample (launch_id, request, config, end reason, summary, seq order, phases).
- [ ] Unit: config validation accepts the limits (domain 0 and 232, 8 peers, a 128-character topic) and refuses just outside them, `__`, a relative topic; the version rule; the local file load/save (atomic, corrupt file → defaults and `degraded`).
- [ ] Integration (real NATS and ROS2 in the test process): a `TrajectoryComputed` on `trajectories.computed` gives one `Trajectory` on `/trajectory` received by a test subscriber, and the input is acked; the same launch again gives no second message.
- [ ] Integration: an invalid `TrajectoryComputed` gives a `PipelineError`, nothing on ROS2, and is not redelivered.
- [ ] Integration: a 100000-sample trajectory is received whole by the test subscriber.
- [ ] Integration: a `ConfigSet` with a new topic gives `ConfigApplied` ok = true and the next trajectory on the new topic; a new domain id makes the next trajectory visible to a subscriber on that domain and not on the old one; an invalid set gives ok = false and the config in force unchanged; after a restart the heartbeat carries the saved version.
- [ ] Integration: with `domain_id` unset, a trajectory is acked, nothing is published, the heartbeat is `degraded` with "no ROS2 network configured".
- [ ] `status.ros2-publisher` receives a heartbeat every 5 s (± 1 s).
- [ ] With compose and `ROS_DOMAIN_ID` set: `POST /launches`, then `ros2 topic echo /trajectory` in a sibling `ros:jazzy` container shows the trajectory within 2 s; a save on the control-web ROS2 card ends in "Applied".

## Test seams
- Library: the conversion `to_ros(TrajectoryComputed)` and the config module (`validate`, version rule, file load/save), GoogleTest via `ament_cmake_gtest`: catches the mapping, the limits, atomic writes and corrupt files; misses NATS and DDS.
- Integration: the service's handlers against a real NATS with JetStream and the `proto/nats/streams/` streams (`NATS_TEST_URL`), with an rclcpp test subscriber in the same test on an isolated domain id (colcon test in the CI `ros2-publisher` job): catches consume, ack, term, idempotency, publish on ROS2, QoS and size, config set/applied and the network switch, the heartbeat; misses compose wiring and discovery across containers.
- Compose: by hand, the last acceptance criterion: catches discovery across containers and the control-web round trip.

## Reuse
- ROS2 Jazzy `rclcpp`, `rosidl_default_generators`, `std_msgs`, `builtin_interfaces` (Apache-2.0), ament_cmake, ament_cmake_gtest: from foundations and the ROS base image.
- NATS client and Protobuf runtime: `cnats` 3.14.0 and `protobuf` 6.33.5 from ConanCenter, as the propagator, with the generated C++ code of `trajectory.v1` committed in the service (its own `buf.gen.yaml`, plugin v33.5, `--check` script), the Conan toolchain passed to colcon. Rejected: Ubuntu noble's apt packages (`libnats-dev` 3.7.0 with a broken CMake static target, `libprotobuf-dev` 3.21.12: a second gencode version).
- JSON for the local file: `nlohmann_json` 3.12.0 from Conan, as the propagator.
- Structured JSON log writer: written here, as in the propagator (no shared C++ library between the two services).

## Decisions
- 2026-11-29 — The whole trajectory in one ROS2 message, no pacing — `project.md` (default: whole, no real-time pacing).
- 2026-11-29 — Config version rule, local file and start-up `ConfigApplied` as the propagator — one config behaviour across services.
- 2026-11-29 — Separate interface package `ros2_publisher_msgs` (`Trajectory`, `TrajectorySample`) mirroring every field of `TrajectoryComputed` with the proto's names — consumers depend on the types only; one vocabulary across NATS and ROS2.
- 2026-11-29 — The ROS2 messages are stable: never edited once merged, new needs are new types and topics — gazebo-scene reuses them unchanged, and a Jazzy type hash changes with any edit.
- 2026-11-29 — One topic, the whole trajectory, no pacing, no `nav_msgs/Path` in M5 — no proto or control-web change; more topics later as new fields.
- 2026-11-29 — QoS reliable, transient local, keep last 1 — a late subscriber gets the latest trajectory ("live" = the latest).
- 2026-11-29 — No ROS2 network: trajectories acked and dropped with a log line, no `PipelineError`; the service stays up, `degraded`, detail "no ROS2 network configured" — a configured state, not a fault; no flood of old trajectories when a network is set later.
- 2026-11-29 — A new domain id or static peers restart the ROS2 context inside the process (NATS untouched); a new topic recreates only the publisher — no `down` gap, the `ConfigApplied` comes from the running instance.
- 2026-11-29 — `cnats` 3.14.0, `protobuf` 6.33.5, `nlohmann_json` 3.12.0 from Conan, the same versions as the propagator, generated code committed — one gencode version; noble's apt packages are too old.
- 2026-11-29 — A ROS2 test subscriber in the integration test on an isolated domain id; no cross-container ROS2 test in CI — DDS discovery between CI containers is fragile; compose covers it by hand.

## Open questions
- (none)

## Task breakdown
| # | Role | Task | Depends on | Issue |
|---|---|---|---|---|
| 1 | backend | [ros2-publisher] Interface package `ros2_publisher_msgs` in `services/ros2-publisher/msg/` (`Trajectory`, `TrajectorySample` as in this spec, rosidl, no other dependency), built by colcon next to the node; `services/ros2-publisher/README.md` with the topic, QoS, messages and their stability rule | — | - |
| 2 | devops | [repo] CI `ros2-publisher` job: `ros:jazzy` pinned by digest, Conan 2.34.0 and `conan install` of `services/ros2-publisher/conanfile.py` when it exists, a NATS server with JetStream and the streams applied (`NATS_TEST_URL`); Dockerfile builds both packages (with the Conan dependencies when the conanfile exists), runtime non-root as today; compose: `NATS_URL`, a named writable volume for `ROS2_PUBLISHER_CONFIG_PATH`, `ROS_DOMAIN_ID` from `.env` (unset by default) | 1 | - |
| 3 | backend | [ros2-publisher] `conanfile.py` (cnats 3.14.0, protobuf 6.33.5, nlohmann_json 3.12.0, the propagator's versions) wired into colcon, the committed generated C++ code of `trajectory.v1` (own `buf.gen.yaml`, plugin v33.5, `--check` script), the conversion `to_ros(TrajectoryComputed)`, unit tests | 1, 2 | - |
| 4 | backend | [ros2-publisher] The pipeline: durable consumer on `trajectories.computed`, publish on ROS2 with the QoS, ack/nak/term, idempotency on the last 256 launch_ids, `PipelineError`, no-network drop, `status.ros2-publisher` heartbeat, JSON logs, integration tests (NATS and a ROS2 test subscriber) | 3 | - |
| 5 | backend | [ros2-publisher] The config: `config.ros2-publisher.set` validated with the version rule, saved atomically to `ROS2_PUBLISHER_CONFIG_PATH`, topic switch and in-process ROS2 context restart for a new domain/peers, `config.ros2-publisher.applied`, start-up from the file with its `ConfigApplied`, unit and integration tests | 4 | - |

## Readiness checklist
- [x] goal, users and out of scope agreed
- [x] every flow has its error and edge cases
- [x] every screen has empty, loading, error and success states (no UI)
- [x] contract changes written, breaking changes approved by the user
- [x] acceptance criteria are observable
- [x] test seams agreed
- [x] reuse decided: team libraries and new dependencies named, or "none"
- [x] task breakdown with roles and dependencies
- [x] no open questions
