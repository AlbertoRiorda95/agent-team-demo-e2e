"""Conan 2 recipe of ros2-publisher: the non-ROS dependencies.

The ROS2 side (rclcpp, rosidl, ament) comes from the ROS image and rosdep;
these come from ConanCenter at the propagator's versions (noble's apt
packages are too old: docs/design/ros2-publishing.md > Reuse).
ci/ros2-publisher.sh runs `conan install` of this file (C++20, Release,
static libraries) and passes its conan_toolchain.cmake to colcon for the
`ros2_publisher` package only. The tests use ament_cmake_gtest from ROS, so
no gtest here.
"""

from conan import ConanFile


class Ros2PublisherConan(ConanFile):
    name = "ros2_publisher"
    settings = "os", "arch", "compiler", "build_type"
    generators = "CMakeToolchain", "CMakeDeps"

    # The dev stack and minikube run NATS without TLS: no OpenSSL until a
    # deployment needs it.
    default_options = {"cnats/*:with_tls": False}

    def requirements(self):
        self.requires("cnats/3.14.0")
        # The runtime of the committed generated code (src/gen/): the C++
        # gencode checks that the runtime is exactly its version (buf.gen.yaml).
        self.requires("protobuf/6.33.5")
        # The local config file (ROS2_PUBLISHER_CONFIG_PATH): header-only, MIT.
        self.requires("nlohmann_json/3.12.0")
