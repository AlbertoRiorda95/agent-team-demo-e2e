---
name: gazebo-jazzy
description: Gazebo Harmonic on ROS2 Jazzy for gazebo-scene — vendor package CMake quirk, the /marker service shape, what Xvfb can and cannot show
metadata:
  type: project
---

Found while building `services/gazebo-scene/` (issue #28, 2026-11-29):
- gz-transport 13 / gz-msgs 10 come as ROS vendor packages (`gz_transport_vendor`, `gz_msgs_vendor`, under `/opt/ros/jazzy/opt/`). `find_package(gz_msgs_vendor)` then `find_package(gz-msgs)` gives `gz-msgs::core` (same for transport). After `rosdep install` you must **source `/opt/ros/jazzy/setup.bash` again**, or CMake cannot find `gz-msgs10`.
- Gazebo's `/marker` service (MarkerManager of the default GUI) is one-way: `Marker` in, `Empty` out. Use `Node::Request(service, marker)`, not the `Boolean` reply form, and check that it exists with `ServiceInfo`. `/marker_array` is `Marker_V` → `Boolean`.
- Gazebo in `ros:jazzy` + Xvfb + `LIBGL_ALWAYS_SOFTWARE=1` starts and serves `/marker`, but a screenshot (`import -window root`) shows only the grid: no SDF visuals, no markers. You can't check the scene visually on the runner.
- Wrap `ros2 launch` of Gazebo in `timeout -k 5` and write its output to a file: piping it into grep hangs (gz children keep the pipe open). Run long checks in a detached named container and remove only your own containers (removing all of them is denied).
- A launch_ros `on_exit` callable that raises makes `ros2 launch` exit 1; `on_exit=Shutdown()` exits 0.

**Why:** these cost several container rounds to find.
**How to apply:** for any gazebo-scene work (or devops's image/CI for it), start from these facts. See [[ci-runner-env]].
