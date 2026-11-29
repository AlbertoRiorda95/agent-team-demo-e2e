#include "gazebo_scene/path_marker.hpp"

#include <vector>

#include "gazebo_scene/filter_node.hpp"

namespace gazebo_scene {

namespace {

using namespace std::chrono_literals;

}  // namespace

gz::msgs::Marker to_marker(const nav_msgs::msg::Path& path) {
  gz::msgs::Marker marker;
  marker.set_ns(marker_namespace);
  marker.set_id(marker_id);
  marker.set_action(gz::msgs::Marker::ADD_MODIFY);
  marker.set_type(gz::msgs::Marker::LINE_STRIP);
  marker.set_visibility(gz::msgs::Marker::GUI);
  // no lifetime: shown until the next path replaces it
  for (const auto& pose : path.poses) {
    auto* point = marker.add_point();
    point->set_x(pose.pose.position.x);
    point->set_y(pose.pose.position.y);
    point->set_z(pose.pose.position.z);
  }
  return marker;
}

PathMarkerNode::PathMarkerNode(const rclcpp::NodeOptions& options) : rclcpp::Node(marker_node_name, options) {
  subscription_ = create_subscription<nav_msgs::msg::Path>(
      path_topic, latest_qos(), [this](const nav_msgs::msg::Path& path) { on_path(path); });
  retry_timer_ = create_wall_timer(2s, [this] { send_pending(); });
  RCLCPP_INFO(get_logger(), "waiting for paths on %s, drawn through the Gazebo service %s", path_topic,
              marker_service);
}

void PathMarkerNode::on_path(const nav_msgs::msg::Path& path) {
  {
    const std::lock_guard lock(mutex_);
    pending_ = to_marker(path);  // only the latest path matters
  }
  send_pending();
}

void PathMarkerNode::send_pending() {
  std::optional<gz::msgs::Marker> marker;
  {
    const std::lock_guard lock(mutex_);
    marker = pending_;
  }
  if (!marker) {
    return;
  }
  // a one-way service (Marker in, Empty out): it can only be checked to exist
  std::vector<gz::transport::ServicePublisher> providers;
  if (!gz_node_.ServiceInfo(marker_service, providers) || providers.empty()) {
    RCLCPP_WARN(get_logger(), "Gazebo's %s service is not there yet (is the GUI up?); trying again in 2 s",
                marker_service);
    return;
  }
  if (!gz_node_.Request(marker_service, *marker)) {
    RCLCPP_WARN(get_logger(), "the path could not be sent to %s; trying again in 2 s", marker_service);
    return;
  }
  const std::lock_guard lock(mutex_);
  // a newer path may have arrived meanwhile: keep it pending
  if (pending_ && pending_->SerializeAsString() == marker->SerializeAsString()) {
    pending_.reset();
  }
  RCLCPP_INFO(get_logger(), "path of %d points shown in Gazebo", marker->point_size());
}

}  // namespace gazebo_scene
