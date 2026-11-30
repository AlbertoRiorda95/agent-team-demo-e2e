---
name: gazebo-image
description: gazebo-scene image gotchas - GZ_PARTITION needed for uid without a name, Xvfb smoke test from a sidecar container, rosdep without exec deps for CI (issue #29, 2026-11-30)
metadata:
  type: project
---

`services/gazebo-scene` (Gazebo Harmonic + ROS2 Jazzy) is built by
`ci/gazebo-scene.sh build|test`, shared by the CI job and the Dockerfile
(PR for issue #29, 2026-11-30). Runtime is `ros:jazzy-ros-core` + apt
`ros-jazzy-ros-gz-sim`: 3.1 GB, 0 HIGH/CRITICAL in trivy after removing
`linux-libc-dev`.

Gotchas found:
- gz-transport's default partition is `<hostname>:<user name>`; uid 10001 has
  no passwd entry and server, GUI and nodes never discover each other (empty
  `gz topic -l`, marker node waits for `/marker` forever). Fix:
  `ENV GZ_PARTITION=...` in the image. `GZ_IP` does not fix it.
- After `dpkg --remove --force-depends linux-libc-dev`, apt cannot install
  anything in that image (unmet deps): to smoke-test with a display, run Xvfb
  in a separate `ubuntu:24.04` container sharing a volume on `/tmp/.X11-unix`.
- `docker run` under `timeout` leaves the container running: use `-d --name`
  and `docker rm -f`.
- CI test: `rosdep --dependency-types build/buildtool/build_export/buildtool_export/test`
  skips Gazebo (exec_depend); the whole job takes ~2 min.

**Why:** the partition bug cost several probes and is invisible without a
running GUI.

**How to apply:** any image running gz-transport as a numeric uid needs
GZ_PARTITION. See [[ros2-conan-colcon]], [[image-vuln-gate]].
