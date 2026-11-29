#!/usr/bin/env bash
# ci/ros2-publisher.sh: builds (and tests) the two colcon packages of
# services/ros2-publisher (the node `ros2_publisher` at `.`, the interface
# package `ros2_publisher_msgs` at `msg/`), inside a ROS2 Jazzy image. Used by
# the CI `ros2-publisher` job and by services/ros2-publisher/Dockerfile, so CI
# and the image build the same way.
#
#   ci/ros2-publisher.sh build [install-base]   # Release build, no tests
#   ci/ros2-publisher.sh test                   # build with tests, colcon test
#
# Env: SRC (default: services/ros2-publisher next to this script),
# CONAN_VERSION (default 2.34.0), HOST_UID (when set: SRC is given back to
# that user on exit, as the script runs as root in the container).
# `test` reads NATS_TEST_URL (ci/nats-test.sh).
#
# When SRC/conanfile.py exists: Conan in a venv, `conan install` of it
# (C++20, Release, static libraries, so the runtime image needs no Conan
# file), and its conan_toolchain.cmake passed to the node package only (the
# interface package uses the ROS toolchain alone).
set -euo pipefail

mode=${1:-}
case "$mode" in
  build | test) ;;
  *)
    echo "usage: $0 build [install-base] | test" >&2
    exit 2
    ;;
esac

SRC=${SRC:-$(cd "$(dirname "$0")/.." && pwd)/services/ros2-publisher}
CONAN_VERSION=${CONAN_VERSION:-2.34.0}
cd "$SRC"
if [ -n "${HOST_UID:-}" ]; then
  trap 'chown -R "$HOST_UID:$HOST_UID" "$SRC"' EXIT
fi

# the ROS setup scripts read unset variables
set +u
# shellcheck disable=SC1091
source /opt/ros/jazzy/setup.bash
set -u

# system dependencies of both packages (package.xml); the base image has most
apt-get update
rosdep update --rosdistro jazzy
rosdep install --from-paths . msg --ignore-src -y --rosdistro jazzy

testing=OFF
[ "$mode" = test ] && testing=ON
common_args=(--cmake-args -DCMAKE_BUILD_TYPE=Release "-DBUILD_TESTING=$testing")
install_args=()
if [ "$mode" = build ] && [ -n "${2:-}" ]; then
  install_args=(--merge-install --install-base "$2")
fi

node_args=()
if [ -f conanfile.py ]; then
  # by its full path: the venv's python3 must not shadow the system one on
  # PATH (rosidl needs the ROS python modules)
  conan=/opt/conan/bin/conan
  if [ ! -x "$conan" ]; then
    apt-get install -y --no-install-recommends python3-venv
    python3 -m venv /opt/conan
    /opt/conan/bin/pip install --no-cache-dir "conan==${CONAN_VERSION}"
  fi
  "$conan" profile detect --force
  conan_out=$SRC/build/conan
  skip_test=()
  [ "$mode" = build ] && skip_test=(-c tools.graph:skip_test=True)
  "$conan" install . --build=missing --output-folder "$conan_out" \
    -s compiler.cppstd=20 -s build_type=Release -o '*:shared=False' "${skip_test[@]}"
  toolchain=$(find "$conan_out" -name conan_toolchain.cmake -print -quit)
  if [ -z "$toolchain" ]; then
    echo "conan install wrote no conan_toolchain.cmake (CMakeToolchain generator missing?)" >&2
    exit 1
  fi
  node_args=("-DCMAKE_TOOLCHAIN_FILE=$toolchain")
fi

# the interface package first, then the node with the Conan toolchain
colcon build --base-paths . msg --packages-select ros2_publisher_msgs \
  "${install_args[@]}" "${common_args[@]}"
colcon build --base-paths . msg --packages-select ros2_publisher \
  "${install_args[@]}" "${common_args[@]}" "${node_args[@]}"

if [ "$mode" = test ]; then
  colcon test --base-paths . msg --event-handlers console_direct+
  colcon test-result --verbose
fi
