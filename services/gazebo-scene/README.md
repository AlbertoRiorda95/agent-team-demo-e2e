# gazebo-scene

C++20, ROS2 Jazzy, Gazebo Harmonic. Shows the path of the latest computed
trajectory in Gazebo, on a ground plane with the ENU axes. It reads only the
ROS2 trajectories of ros2-publisher: no NATS, no PostgreSQL, no status
heartbeat (it is not in the control panel).
Spec: `docs/design/gazebo-scene.md`.

## Package
One colcon package, `gazebo_scene`, with two nodes, a world and a launch file:

| Part | What it does |
|---|---|
| `gazebo_scene_filter_node` (node `gazebo_scene_filter`) | Trajectories in, keeps samples 0, N, 2N... and always the last one, publishes them as a `nav_msgs/Path`. |
| `gazebo_scene_marker_node` (node `gazebo_scene_marker`) | Draws the latest path in Gazebo as one line, through Gazebo's `/marker` service (gz-transport). Each path replaces the previous one. |
| `worlds/scene.sdf` | The world `gazebo_scene`: ground plane, ENU axes at the origin (x east red, y north green, z up blue, 1 m), no physics, no other models. |
| `launch/scene.launch.py` | Gazebo (`ros_gz_sim`) with the world, and both nodes. |

It depends on the interface package `ros2_publisher_msgs`
(`services/ros2-publisher/msg/`, see `services/ros2-publisher/README.md`), so
build both:

```sh
mkdir -p /tmp/ws/src && cd /tmp/ws
cp -r <repo>/services/ros2-publisher/msg src/ros2_publisher_msgs
cp -r <repo>/services/gazebo-scene src/gazebo_scene
source /opt/ros/jazzy/setup.bash
rosdep install --from-paths src --ignore-src -y
source /opt/ros/jazzy/setup.bash   # again: the gz vendor packages add their CMake paths
colcon build
colcon test --packages-select gazebo_scene && colcon test-result --verbose
```

Build dependencies: `rclcpp`, `nav_msgs`, `geometry_msgs`,
`ros2_publisher_msgs`, and Gazebo Harmonic's transport and messages libraries
(`gz_transport_vendor`, `gz_msgs_vendor`) for the marker node. Gazebo itself
(`ros_gz_sim`) is only needed at run time, for the launch file.

### Tests
`colcon test` runs one GoogleTest binary, `gazebo_scene_test`, without Gazebo
or a display:
- the filter: the kept samples (101 and 105 samples with N = 10, N = 1, fewer
  samples than N, one sample, none), the path (frame, positions, orientation,
  stamps), the unreadable trajectories, the `keep_every_n` rules;
- the filter node through ROS2 in the process, on an isolated domain id:
  the default and read-only parameter, a bad parameter refused, trajectories
  in and paths out, dropped messages, a late subscriber, and that it publishes
  only `/gazebo_scene/path`;
- the path → marker conversion.

The scene itself (Gazebo's window, a path replacing the previous one) is
checked by hand (the spec, Test seams).

## Running

```sh
ros2 launch gazebo_scene scene.launch.py                  # keep_every_n from GAZEBO_SCENE_KEEP_EVERY_N, else 10
ros2 launch gazebo_scene scene.launch.py keep_every_n:=5
ros2 run gazebo_scene gazebo_scene_filter_node --ros-args -p keep_every_n:=5   # the filter alone, no Gazebo
```

Environment:

| Variable | Use |
|---|---|
| `GAZEBO_SCENE_KEEP_EVERY_N` | The default of the launch argument `keep_every_n` (else 10). |
| `DISPLAY` | Required by the launch file: without it the launch fails at once with "DISPLAY is not set...". |
| `ROS_DOMAIN_ID` | The ROS2 domain; the same as ros2-publisher's. |

## Topics

| Topic | Direction | Type | QoS |
|---|---|---|---|
| `/trajectory` | in | `ros2_publisher_msgs/msg/Trajectory` | reliable, transient local, keep last 1 (as ros2-publisher: the latest trajectory arrives when the node joins late) |
| `/gazebo_scene/path` | out | `nav_msgs/msg/Path` | reliable, transient local, keep last 1 (a late subscriber gets the latest path) |

`/trajectory` is ros2-publisher's default `trajectory_topic`. If that topic is
changed, remap it: `--ros-args -r /trajectory:=/other` (with the launch file,
add the remap to the filter node). The node never publishes on the trajectory
topic and never changes the messages it receives.

### `/gazebo_scene/path`
One message per readable trajectory:
- `header.frame_id` = `world` (ENU: x east, y north, z up, metres);
  `header.stamp` = the trajectory's `header.stamp` (its `computed_at`).
- `poses`: one `PoseStamped` per kept sample, in order: `pose.position` =
  (`x_m`, `y_m`, `z_m`), `pose.orientation` = identity (w = 1),
  `header.frame_id` = `world`, `header.stamp` = `t_s` (the time since the
  launch, seconds and nanoseconds).
- Kept samples: indices 0, N, 2N... and always the last one. With N = 10, 101
  samples give 0, 10, ..., 100 (11 poses) and 105 samples give 0, 10, ...,
  100, 104 (12 poses). Fewer samples than N: the first and the last.
  One sample (no lift-off): a path of one pose, logged ("no line to show").

### Logs and edge cases
rclcpp logs (console and `ROS_HOME`):

| Case | What happens | Log |
|---|---|---|
| Start-up | waits | `waiting for trajectories on /trajectory (keep_every_n N, path on /gazebo_scene/path)` |
| A trajectory | path published | `trajectory '<launch_id>': <kept> of <samples> samples on /gazebo_scene/path` |
| One sample | a path of one pose published | `trajectory '<launch_id>' has one sample (no lift-off): ...` |
| No samples, a position not finite, a time not finite or negative | dropped, the path already published stays | warning `dropped trajectory '<launch_id>': <reason>` |
| `keep_every_n` not an integer, or < 1 | the node does not start (exit code 1); the launch stops everything and fails with exit code 1 | fatal `not starting: keep_every_n must be an integer >= 1, got ...` |
| Gazebo not up yet (marker node) | the path is kept and sent again every 2 s | warning `Gazebo's /marker service is not there yet ...` |

## Parameter

| Name | Type | Default | Rule |
|---|---|---|---|
| `keep_every_n` | integer | 10 | >= 1; read-only (set at start-up) |

From the launch file and the command line the value is read as YAML: `10` is
an integer, `2.5` a double and `ten` a string, and the last two are refused.

## In Gazebo
The marker node sends a `gz.msgs.Marker` to `/marker` (the MarkerManager of
Gazebo's default GUI): namespace `gazebo_scene`, id 1, `ADD_MODIFY`,
`LINE_STRIP` through the poses, visible in the GUI, no lifetime, Gazebo's
default marker material. The same namespace and id every time, so the next path
replaces the line. A one-pose path replaces it with a line of one point, which
shows nothing.
