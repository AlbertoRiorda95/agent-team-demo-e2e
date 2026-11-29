// Test helpers of gazebo_scene: trajectories as ros2-publisher sends them.
#pragma once

#include <cstddef>
#include <ros2_publisher_msgs/msg/trajectory.hpp>
#include <string>

namespace test_support {

/// A trajectory of `samples` samples; sample i is at t = 0.01 i s and
/// position (i, 2i, 3i) m, so a pose tells which sample it came from.
inline ros2_publisher_msgs::msg::Trajectory trajectory(std::size_t samples,
                                                       const std::string& launch_id = "l-1") {
  ros2_publisher_msgs::msg::Trajectory trajectory;
  trajectory.header.frame_id = "world";
  trajectory.header.stamp.sec = 1'790'000'001;
  trajectory.launch_id = launch_id;
  trajectory.end_reason = ros2_publisher_msgs::msg::Trajectory::END_REASON_GROUND;
  for (std::size_t i = 0; i < samples; ++i) {
    ros2_publisher_msgs::msg::TrajectorySample sample;
    sample.seq = static_cast<std::uint32_t>(i);
    sample.t_s = 0.01 * static_cast<double>(i);
    sample.x_m = static_cast<double>(i);
    sample.y_m = 2.0 * static_cast<double>(i);
    sample.z_m = 3.0 * static_cast<double>(i);
    sample.phase = i == 0 ? ros2_publisher_msgs::msg::TrajectorySample::PHASE_BURN
                          : ros2_publisher_msgs::msg::TrajectorySample::PHASE_BALLISTIC;
    trajectory.samples.push_back(sample);
  }
  return trajectory;
}

}  // namespace test_support
