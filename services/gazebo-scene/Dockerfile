# syntax=docker/dockerfile:1
# services/gazebo-scene: shows the path of the latest trajectory in Gazebo
# Harmonic (C++20, ROS2 Jazzy, colcon). docs/design/gazebo-scene.md.
# Build from the repository root (the context of every service image):
#   docker build -f services/gazebo-scene/Dockerfile -t gazebo-scene .
# The unit tests run in the CI `gazebo-scene` job, not in the image build.
# Runtime: non-root (uid 10001); ROS logs under ROS_HOME and Gazebo's and Qt's
# files under HOME, both in /tmp (a tmpfs in compose), so the root filesystem
# can be read-only. Needs the host display (DISPLAY and the X socket, see
# compose.yml, profile `gazebo`): without DISPLAY the launch file exits at
# once with a message naming it. Built by ci/gazebo-scene.sh, as in CI.

ARG ROS_BASE_IMAGE=ros:jazzy-ros-base@sha256:5147d3ae250ce754afd399f6bfec15b33dd4e473ca357e30432a3182031bfad6
ARG ROS_CORE_IMAGE=ros:jazzy-ros-core@sha256:d0b8e70ceecc98a1d475c6b9ca96de9c90bf4e91e7163bf4c7543b794ff7d1f2

FROM ${ROS_BASE_IMAGE} AS build
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
WORKDIR /src
COPY ci/gazebo-scene.sh /usr/local/bin/gazebo-scene-build
COPY services/ros2-publisher/msg ./services/ros2-publisher/msg
COPY services/gazebo-scene/package.xml services/gazebo-scene/CMakeLists.txt ./services/gazebo-scene/
COPY services/gazebo-scene/include ./services/gazebo-scene/include
COPY services/gazebo-scene/src ./services/gazebo-scene/src
COPY services/gazebo-scene/launch ./services/gazebo-scene/launch
COPY services/gazebo-scene/worlds ./services/gazebo-scene/worlds
# gazebo_scene and ros2_publisher_msgs: the same script as the CI job
RUN REPO=/src gazebo-scene-build build /opt/gazebo_scene

FROM ${ROS_CORE_IMAGE}
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
# The run-time dependencies of package.xml: Gazebo Harmonic with its ROS
# launch (ros_gz_sim, which brings gz-sim, gz-transport and gz-msgs from the
# ROS vendor packages) and nav_msgs. From the ROS apt repository of the base
# image, not pinned by version: that repository keeps only the latest build
# of each package, as for rosdep in ci/gazebo-scene.sh.
# linux-libc-dev holds the kernel headers: a build-time file set pulled in by
# libc6-dev, never used at runtime, and the source of the base image's
# HIGH/CRITICAL findings (kernel CVEs, which concern the host kernel). Removed
# without its dependents, after the last apt-get of this stage.
# hadolint ignore=DL3008
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ros-jazzy-ros-gz-sim \
    ros-jazzy-nav-msgs \
    ros-jazzy-launch-ros \
  && rm -rf /var/lib/apt/lists/* \
  && dpkg --remove --force-depends linux-libc-dev
COPY --from=build /opt/gazebo_scene /opt/gazebo_scene
# GZ_PARTITION: gz-transport's default partition is <hostname>:<user name>,
# and uid 10001 has no user name, so Gazebo's server, GUI and the marker node
# never discovered each other (no /marker service). One fixed partition.
ENV ROS_HOME=/tmp/ros \
    HOME=/tmp/gazebo-scene \
    QT_X11_NO_MITSHM=1 \
    GZ_PARTITION=gazebo_scene
USER 10001:10001
# No health endpoint (Gazebo's GUI and two nodes): liveness of PID 1 (the
# launch, exec'd by the entrypoint below), which stops when a node exits.
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=3 \
  CMD ["sh", "-c", "kill -0 1"]
ENTRYPOINT ["/bin/bash", "-c", "mkdir -p \"$HOME\" && source /opt/ros/jazzy/setup.bash && source /opt/gazebo_scene/setup.bash && exec ros2 launch gazebo_scene scene.launch.py \"$@\"", "gazebo-scene"]
CMD []
