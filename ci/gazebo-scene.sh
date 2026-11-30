#!/usr/bin/env bash
# ci/gazebo-scene.sh: builds (and tests) the colcon package `gazebo_scene`
# (services/gazebo-scene) with the interface package it depends on,
# `ros2_publisher_msgs` (services/ros2-publisher/msg), inside a ROS2 Jazzy
# image. Used by the CI `gazebo-scene` job and by
# services/gazebo-scene/Dockerfile, so CI and the image build the same way.
#
#   ci/gazebo-scene.sh build [install-base]   # Release build, no tests
#   ci/gazebo-scene.sh test                   # build with tests, colcon test
#
# Env: REPO (default: the repository root next to this script), WS (the colcon
# workspace, default /tmp/gazebo-scene-ws: outside the repository, so a bind
# mount of the repository is only read).
#
# Only the build and test dependencies are installed (rosdep without exec
# dependencies): Gazebo itself (ros_gz_sim) is a run-time dependency of the
# launch file and is installed in the runtime image only. No Gazebo, no
# display in CI (docs/design/gazebo-scene.md > Decisions).
set -euo pipefail

mode=${1:-}
case "$mode" in
  build | test) ;;
  *)
    echo "usage: $0 build [install-base] | test" >&2
    exit 2
    ;;
esac

REPO=${REPO:-$(cd "$(dirname "$0")/.." && pwd)}
WS=${WS:-/tmp/gazebo-scene-ws}

# a fresh workspace with copies of both packages
rm -rf "$WS"
mkdir -p "$WS/src"
cp -r "$REPO/services/ros2-publisher/msg" "$WS/src/ros2_publisher_msgs"
cp -r "$REPO/services/gazebo-scene" "$WS/src/gazebo_scene"
# a local build folder copied along would point CMake at the wrong source
rm -rf "$WS/src/gazebo_scene/build" "$WS/src/gazebo_scene/install" "$WS/src/gazebo_scene/log"
cd "$WS"

# the ROS setup scripts read unset variables
set +u
# shellcheck disable=SC1091
source /opt/ros/jazzy/setup.bash
set -u

apt-get update
rosdep update --rosdistro jazzy
rosdep install --from-paths src --ignore-src -y --rosdistro jazzy \
  --dependency-types build --dependency-types buildtool \
  --dependency-types build_export --dependency-types buildtool_export \
  --dependency-types test

# again: the gz vendor packages just installed add their CMake paths
set +u
# shellcheck disable=SC1091
source /opt/ros/jazzy/setup.bash
set -u

testing=OFF
[ "$mode" = test ] && testing=ON
build_args=(--cmake-args -DCMAKE_BUILD_TYPE=Release "-DBUILD_TESTING=$testing")
if [ "$mode" = build ] && [ -n "${2:-}" ]; then
  build_args=(--merge-install --install-base "$2" "${build_args[@]}")
fi

colcon build --event-handlers console_direct+ "${build_args[@]}"

if [ "$mode" = test ]; then
  colcon test --packages-select gazebo_scene --event-handlers console_direct+
  colcon test-result --verbose
fi
