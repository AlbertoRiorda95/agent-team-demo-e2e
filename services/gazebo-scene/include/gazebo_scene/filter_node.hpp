// The filter node of gazebo-scene (docs/design/gazebo-scene.md > User flows
// 3): listens to the trajectories of ros2-publisher, keeps one sample every
// `keep_every_n` plus the last, and publishes the path on
// /gazebo_scene/path. It never publishes on the trajectory topic.
#pragma once

#include <cstddef>
#include <nav_msgs/msg/path.hpp>
#include <rclcpp/rclcpp.hpp>
#include <ros2_publisher_msgs/msg/trajectory.hpp>

namespace gazebo_scene {

/// The node name on the ROS2 graph.
inline constexpr const char* filter_node_name = "gazebo_scene_filter";
/// The trajectory topic of ros2-publisher (its default); a ROS2 remap
/// (`-r /trajectory:=/other`) follows another `trajectory_topic`.
inline constexpr const char* trajectory_topic = "/trajectory";
/// The output topic.
inline constexpr const char* path_topic = "/gazebo_scene/path";

/// The QoS of both topics: reliable, transient local, keep last 1, as
/// ros2-publisher's. The node gets the latest trajectory when it joins late,
/// and the scene gets the latest path when it joins late.
[[nodiscard]] rclcpp::QoS latest_qos();

class FilterNode final : public rclcpp::Node {
 public:
  /// Declares the read-only parameter `keep_every_n` (default 10). Throws
  /// `std::invalid_argument` with the reason when it is not an integer >= 1.
  explicit FilterNode(const rclcpp::NodeOptions& options = rclcpp::NodeOptions());

  [[nodiscard]] std::size_t keep_every_n() const noexcept { return keep_every_n_; }

 private:
  void on_trajectory(const ros2_publisher_msgs::msg::Trajectory& trajectory);

  std::size_t keep_every_n_;
  rclcpp::Publisher<nav_msgs::msg::Path>::SharedPtr publisher_;
  rclcpp::Subscription<ros2_publisher_msgs::msg::Trajectory>::SharedPtr subscription_;
};

}  // namespace gazebo_scene
