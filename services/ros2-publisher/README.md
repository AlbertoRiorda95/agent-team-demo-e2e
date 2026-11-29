# ros2-publisher

C++20, ROS2 Jazzy. Turns every `TrajectoryComputed` on the NATS subject
`trajectories.computed` into one ROS2 message, whole, with no real-time pacing.
Spec: `docs/design/ros2-publishing.md`.

This README is the reference for the consumers of the ROS2 side (gazebo-scene).

## Packages
Two colcon packages, built together:

| Package | Folder | What it is |
|---|---|---|
| `ros2_publisher_msgs` | `msg/` | Interface package (ament_cmake + rosidl): the message types only. Depends on `std_msgs` and `builtin_interfaces`, nothing else. Consumers depend on this package alone. |
| `ros2_publisher` | `.` (the rest of this folder) | The node. |

colcon does not look for packages inside a folder that is already a package,
so name both base paths:

```sh
cd services/ros2-publisher
source /opt/ros/jazzy/setup.bash
rosdep install --from-paths . msg --ignore-src -y
colcon build --base-paths . msg
colcon test --base-paths . msg && colcon test-result --verbose
source install/setup.bash
ros2 interface show ros2_publisher_msgs/msg/Trajectory
```

### Non-ROS dependencies and generated code
The node also needs `cnats` 3.14.0, `protobuf` 6.33.5 and `nlohmann_json`
3.12.0, from ConanCenter (`conanfile.py`, the propagator's versions).
`ci/ros2-publisher.sh build|test` (CI job and Dockerfile) runs `conan install`
and passes its `conan_toolchain.cmake` to the `ros2_publisher` package only;
by hand, run that script in `ros:jazzy` (see its header).

The C++ code of `trajectory.v1` is generated from `proto/` and committed
under `src/gen/trajectory/`, so the build needs neither buf nor the network.
After a change in `proto/`, from the repository root after `npm ci`:

```sh
services/ros2-publisher/scripts/generate-proto.sh          # rewrite src/gen/trajectory/
services/ros2-publisher/scripts/generate-proto.sh --check  # fail when it is stale
```

The plugin is `buf.build/protocolbuffers/cpp:v33.5` (`buf.gen.yaml`): C++
gencode builds only against the protobuf runtime of exactly its version.

### Tests
`colcon test` runs two GoogleTest binaries: `ros2_publisher_test` (the
conversion, validation, idempotency, heartbeat, and the ROS2 sink against a
test subscriber) and `ros2_publisher_integration_test` (the pipeline against
a real NATS with JetStream and the streams, `NATS_TEST_URL`, and a ROS2 test
subscriber on an isolated domain id; skipped when `NATS_TEST_URL` is unset).
By hand: `ci/nats-test.sh up`, then `ci/ros2-publisher.sh test` in
`ros:jazzy` with `--network host -e NATS_TEST_URL=nats://127.0.0.1:4222`.

## The pipeline (NATS side)
- In: durable pull consumer `ros2-publisher` on the stream `TRAJECTORIES`,
  filter `trajectories.computed`, explicit ack, ack wait 30 s, shared by
  replicas. One `TrajectoryComputed` at a time:

  | Input | What happens | Ack | Log `outcome` |
  |---|---|---|---|
  | valid, new launch_id | published on the topic | ack | `published` |
  | valid, one of the last 256 published launch_ids | nothing published (idempotent) | ack | `duplicate` |
  | valid, no ROS2 network | dropped, no `PipelineError` | ack | `no network` |
  | does not decode, empty `launch_id`, an enum at `*_UNSPECIFIED` (or unknown), no samples | `PipelineError` on `pipeline.errors` (service `ros2-publisher`, subject `trajectories.computed`), nothing published | term | `rejected` |
  | the ROS2 publish throws (or the context did not start) | redelivered after 5 s, `degraded` | nak with delay | `retry` |

  The idempotency set is in memory: after a restart a redelivery is
  published once more (same content).
- Heartbeat: a `ServiceStatus` every 5 s on `status.ros2-publisher` (core
  NATS): `ok` with "publishing on <topic>, <n> subscribers", or `degraded`
  with the first of: "NATS disconnected", "consumer missing: ...", "ROS2
  context failed to start: ...", "no ROS2 network configured", "ROS2 publish
  failed: ..." (until a publish succeeds). `config_version` 0 until the
  config (`config.ros2-publisher.set`, spec row 5) is implemented.
- NATS down: retried with a capped exponential backoff (0.5 s to 30 s) at
  start-up, then the client reconnects on its own; the ROS2 side keeps
  running and the process never exits because of NATS.
- Logs: one JSON line per event on stderr (`level`, `service`, `msg`, and per
  trajectory `launch_id`, `outcome`, `samples`, `duration_ms`). The rcl logs
  keep going to `ROS_HOME`.
- Environment: `NATS_URL` (default `nats://localhost:4222`), `ROS_DOMAIN_ID`
  (0–232; unset or empty: no ROS2 network), `ROS_STATIC_PEERS` (read by rcl
  when the context starts; without a domain id it starts no network).

## Topic and QoS
- Topic: `trajectory_topic` of `Ros2PublisherConfig` (`proto/README.md` >
  Ros2-publisher config), default `/trajectory`.
- Type: `ros2_publisher_msgs/msg/Trajectory`.
- QoS: reliable, transient local, keep last 1. A subscriber that joins late
  gets the latest trajectory ("live" = the latest). Subscribe with a
  compatible QoS (reliable; transient local to receive the latest on join):

  ```sh
  ros2 topic echo --qos-reliability reliable --qos-durability transient_local /trajectory
  ```
- One message per trajectory, whole: up to 100000 samples (about 9 MB).
- Domain: `domain_id` of the config (version 0: `ROS_DOMAIN_ID` of the
  environment); unset means no ROS2 network and nothing is published.

## Messages
Frame ENU (x east, y north, z up), SI units. Field names and units mirror
`trajectory.v1` (`proto/trajectory/v1/`).

### `ros2_publisher_msgs/msg/Trajectory`
One computed trajectory, whole.

| Field | Type | From `TrajectoryComputed` |
|---|---|---|
| `header.stamp` | `builtin_interfaces/Time` | `computed_at` |
| `header.frame_id` | `string` | always `"world"` |
| `launch_id` | `string` | `launch_id` |
| `accepted_at` | `builtin_interfaces/Time` | `accepted_at` |
| `mass_kg` | `float64` | `request.mass_kg` |
| `x_m`, `y_m`, `z_m` | `float64` | `request.position` (launch position) |
| `azimuth_deg`, `elevation_deg` | `float64` | `request.azimuth_deg`, `request.elevation_deg` |
| `force_n`, `burn_duration_s` | `float64` | `request.force_n`, `request.burn_duration_s` |
| `propagation_time_s`, `sample_step_s`, `gravity_mps2`, `config_version` | `float64` ×3, `uint64` | `config.*` (the propagation settings used) |
| `end_reason` | `uint8` | `end_reason`: `END_REASON_GROUND=1`, `END_REASON_TIME_LIMIT=2` |
| `flight_time_s`, `max_height_m`, `range_m` | `float64` | the summary |
| `samples` | `TrajectorySample[]` | `samples`, in order of `seq` |

### `ros2_publisher_msgs/msg/TrajectorySample`

| Field | Type | From `Sample` |
|---|---|---|
| `seq` | `uint32` | `seq` |
| `t_s` | `float64` | `t_s` |
| `x_m`, `y_m`, `z_m` | `float64` | position |
| `vx_mps`, `vy_mps`, `vz_mps` | `float64` | velocity |
| `phase` | `uint8` | `phase`: `PHASE_BURN=1`, `PHASE_BALLISTIC=2` |

The `*_UNSPECIFIED` (0) values of the proto enums never reach ROS2: such a
`TrajectoryComputed` is rejected before publishing.

The definitions are `msg/msg/Trajectory.msg` and `msg/msg/TrajectorySample.msg`.

## Stability
These two messages are a contract that gazebo-scene reuses unchanged. In ROS2
Jazzy any edit of a message, even an added field or constant, changes its type
hash and breaks mixed builds. So they are never edited: a new need is a new
message type on a new topic (a new `Ros2PublisherConfig` field). Any change to
them is an alignment change (affected role: whoever owns gazebo-scene) and
needs the user's approval.
