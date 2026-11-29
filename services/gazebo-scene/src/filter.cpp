#include "gazebo_scene/filter.hpp"

#include <cmath>
#include <cstdint>
#include <stdexcept>

namespace gazebo_scene {

std::vector<std::size_t> kept_indices(std::size_t count, std::size_t n) {
  if (n == 0) {
    throw std::invalid_argument("keep_every_n must be >= 1");
  }
  std::vector<std::size_t> kept;
  if (count == 0) {
    return kept;
  }
  kept.reserve(((count - 1) / n) + 2);
  for (std::size_t i = 0; i < count; i += n) {
    kept.push_back(i);
  }
  if (kept.back() != count - 1) {
    kept.push_back(count - 1);
  }
  return kept;
}

std::optional<std::string> unreadable_reason(const ros2_publisher_msgs::msg::Trajectory& trajectory) {
  if (trajectory.samples.empty()) {
    return "no samples";
  }
  for (const auto& sample : trajectory.samples) {
    if (!std::isfinite(sample.x_m) || !std::isfinite(sample.y_m) || !std::isfinite(sample.z_m)) {
      return "sample " + std::to_string(sample.seq) + " has a position that is not finite";
    }
    if (!std::isfinite(sample.t_s) || sample.t_s < 0.0) {
      return "sample " + std::to_string(sample.seq) + " has a time that is not finite or negative";
    }
  }
  return std::nullopt;
}

namespace {

builtin_interfaces::msg::Time to_time(double t_s) {
  const double whole = std::floor(t_s);
  auto nanos = static_cast<std::int64_t>(std::llround((t_s - whole) * 1e9));
  auto seconds = static_cast<std::int64_t>(whole);
  if (nanos >= 1'000'000'000) {  // rounding up to the next second
    nanos -= 1'000'000'000;
    seconds += 1;
  }
  builtin_interfaces::msg::Time time;
  time.sec = static_cast<std::int32_t>(seconds);
  time.nanosec = static_cast<std::uint32_t>(nanos);
  return time;
}

}  // namespace

nav_msgs::msg::Path to_path(const ros2_publisher_msgs::msg::Trajectory& trajectory, std::size_t n) {
  nav_msgs::msg::Path path;
  path.header.frame_id = path_frame;
  path.header.stamp = trajectory.header.stamp;
  for (const auto i : kept_indices(trajectory.samples.size(), n)) {
    const auto& sample = trajectory.samples[i];
    geometry_msgs::msg::PoseStamped pose;
    pose.header.frame_id = path_frame;
    pose.header.stamp = to_time(sample.t_s);
    pose.pose.position.x = sample.x_m;
    pose.pose.position.y = sample.y_m;
    pose.pose.position.z = sample.z_m;
    pose.pose.orientation.w = 1.0;  // identity; x, y, z are 0
    path.poses.push_back(pose);
  }
  return path;
}

std::size_t parse_keep_every_n(const rclcpp::ParameterValue& value) {
  if (value.get_type() != rclcpp::ParameterType::PARAMETER_INTEGER) {
    throw std::invalid_argument("keep_every_n must be an integer >= 1, got a " +
                                rclcpp::to_string(value.get_type()) + " (" + rclcpp::to_string(value) + ")");
  }
  const auto n = value.get<std::int64_t>();
  if (n < 1) {
    throw std::invalid_argument("keep_every_n must be an integer >= 1, got " + std::to_string(n));
  }
  return static_cast<std::size_t>(n);
}

}  // namespace gazebo_scene
