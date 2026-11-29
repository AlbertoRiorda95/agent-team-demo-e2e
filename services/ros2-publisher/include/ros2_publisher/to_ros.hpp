#pragma once

#include <builtin_interfaces/msg/time.hpp>
#include <ros2_publisher_msgs/msg/trajectory.hpp>

#include "trajectory/v1/trajectory.pb.h"

namespace ros2_publisher {

/// The frame of every published trajectory (ENU, `header.frame_id`).
inline constexpr const char* kFrameId = "world";

/// A protobuf timestamp as a ROS2 time (seconds, nanoseconds).
builtin_interfaces::msg::Time to_ros(const google::protobuf::Timestamp& stamp);

/// A computed trajectory as the ROS2 message published on the trajectory
/// topic: every field and every sample, in the order received (the order of
/// seq). The enums keep their numeric values (GROUND = 1, TIME_LIMIT = 2,
/// BURN = 1, BALLISTIC = 2). Precondition: the message was validated first
/// (no *_UNSPECIFIED enum, a launch_id, samples); an unspecified or unknown
/// enum maps to 0, which no constant of the ROS2 messages names.
ros2_publisher_msgs::msg::Trajectory to_ros(const trajectory::v1::TrajectoryComputed& computed);

}  // namespace ros2_publisher
