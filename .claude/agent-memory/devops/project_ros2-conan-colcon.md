---
name: ros2-conan-colcon
description: ros2-publisher builds via ci/ros2-publisher.sh in ros:jazzy; Conan venv must not go on PATH (rosidl needs system python); CI job is docker run, not container job
metadata:
  type: project
---

ros2-publisher (two colcon packages: node at `.`, `ros2_publisher_msgs` at `msg/`)
is built by `ci/ros2-publisher.sh build|test`, shared by the CI job and the
Dockerfile (PR #139, issue #134, 2026-11-29). Conan toolchain only for the node.

Gotchas found:
- Putting the Conan venv's `bin/` on PATH breaks rosidl (`No module named 'em'`):
  the venv python3 shadows the system one. Call `/opt/conan/bin/conan` by path.
- A `container:` job has no Docker, so `ci/nats-test.sh` cannot run there: the
  job does `docker run --network host ros:jazzy@sha...` after starting NATS.
- The script runs as root in the container: `HOST_UID` makes it chown the
  outputs back on exit.

**Why:** these cost a build cycle each to discover.

**How to apply:** when touching the ros2-publisher build or adding ROS2 jobs,
reuse the script and keep these. See [[workflow-push-blocked]], [[compose-nats]].
