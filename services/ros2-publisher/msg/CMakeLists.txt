cmake_minimum_required(VERSION 3.22)
project(ros2_publisher_msgs)

# The ROS2 message types of ros2_publisher: a separate interface package, so
# that consumers (gazebo-scene) depend on the types only. Stable contract:
# never edit these messages, add new types instead (README.md > Stability).

find_package(ament_cmake REQUIRED)
find_package(rosidl_default_generators REQUIRED)
find_package(builtin_interfaces REQUIRED)
find_package(std_msgs REQUIRED)

rosidl_generate_interfaces(${PROJECT_NAME}
  "msg/TrajectorySample.msg"
  "msg/Trajectory.msg"
  DEPENDENCIES builtin_interfaces std_msgs
)

ament_export_dependencies(rosidl_default_runtime)
ament_package()
