#include "gazebo_scene/filter_node.hpp"

#include <rcl_interfaces/msg/parameter_descriptor.hpp>

#include "gazebo_scene/filter.hpp"

namespace gazebo_scene {

rclcpp::QoS latest_qos() { return rclcpp::QoS(rclcpp::KeepLast(1)).reliable().transient_local(); }

namespace {

std::size_t declare_keep_every_n(rclcpp::Node& node) {
  rcl_interfaces::msg::ParameterDescriptor descriptor;
  descriptor.description = "Keep one sample every N (and always the last one); an integer >= 1";
  descriptor.read_only = true;
  // any type is accepted at declaration, so that a wrong one is refused with
  // our reason rather than rclcpp's
  descriptor.dynamic_typing = true;
  const auto value = node.declare_parameter(
      "keep_every_n", rclcpp::ParameterValue(static_cast<std::int64_t>(default_keep_every_n)), descriptor);
  return parse_keep_every_n(value);
}

}  // namespace

FilterNode::FilterNode(const rclcpp::NodeOptions& options)
    : rclcpp::Node(filter_node_name, options), keep_every_n_(declare_keep_every_n(*this)) {
  publisher_ = create_publisher<nav_msgs::msg::Path>(path_topic, latest_qos());
  subscription_ = create_subscription<ros2_publisher_msgs::msg::Trajectory>(
      trajectory_topic, latest_qos(),
      [this](const ros2_publisher_msgs::msg::Trajectory& trajectory) { on_trajectory(trajectory); });
  RCLCPP_INFO(get_logger(), "waiting for trajectories on %s (keep_every_n %zu, path on %s)", trajectory_topic,
              keep_every_n_, path_topic);
}

void FilterNode::on_trajectory(const ros2_publisher_msgs::msg::Trajectory& trajectory) {
  // validated at the edge: a message that cannot be shown is dropped, and the
  // path already published stays (transient local keeps it)
  if (const auto reason = unreadable_reason(trajectory)) {
    RCLCPP_WARN(get_logger(), "dropped trajectory '%s': %s", trajectory.launch_id.c_str(), reason->c_str());
    return;
  }
  const auto path = to_path(trajectory, keep_every_n_);
  publisher_->publish(path);
  if (path.poses.size() == 1) {
    RCLCPP_INFO(get_logger(),
                "trajectory '%s' has one sample (no lift-off): a path of one pose, no line to show",
                trajectory.launch_id.c_str());
  } else {
    RCLCPP_INFO(get_logger(), "trajectory '%s': %zu of %zu samples on %s", trajectory.launch_id.c_str(),
                path.poses.size(), trajectory.samples.size(), path_topic);
  }
}

}  // namespace gazebo_scene
