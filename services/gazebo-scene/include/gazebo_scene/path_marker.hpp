// The marker node of gazebo-scene (docs/design/gazebo-scene.md > User flows
// 4): draws the latest path of /gazebo_scene/path in Gazebo as one line,
// through Gazebo's `/marker` service (gz-transport). Each path replaces the
// previous one: same namespace and id, action ADD_MODIFY.
#pragma once

#include <gz/msgs/marker.pb.h>

#include <chrono>
#include <cstdint>
#include <gz/transport/Node.hh>
#include <mutex>
#include <nav_msgs/msg/path.hpp>
#include <optional>
#include <rclcpp/rclcpp.hpp>
#include <string>

namespace gazebo_scene {

inline constexpr const char* marker_node_name = "gazebo_scene_marker";
/// Gazebo's marker service (the MarkerManager of the default GUI).
inline constexpr const char* marker_service = "/marker";
inline constexpr const char* marker_namespace = "gazebo_scene";
inline constexpr std::uint64_t marker_id = 1;

/// The line of `path`: a LINE_STRIP through its poses, in the GUI, forever,
/// with Gazebo's default marker material. The same namespace and id for every
/// path, so it replaces the previous line.
[[nodiscard]] gz::msgs::Marker to_marker(const nav_msgs::msg::Path& path);

class PathMarkerNode final : public rclcpp::Node {
 public:
  explicit PathMarkerNode(const rclcpp::NodeOptions& options = rclcpp::NodeOptions());

 private:
  void on_path(const nav_msgs::msg::Path& path);
  /// Sends the pending marker, if any; it stays pending when Gazebo does not
  /// answer (not started yet), and the timer tries again.
  void send_pending();

  gz::transport::Node gz_node_;
  std::mutex mutex_;
  std::optional<gz::msgs::Marker> pending_;
  rclcpp::Subscription<nav_msgs::msg::Path>::SharedPtr subscription_;
  rclcpp::TimerBase::SharedPtr retry_timer_;
};

}  // namespace gazebo_scene
