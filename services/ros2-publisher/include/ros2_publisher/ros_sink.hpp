// The ROS2 side of ros2-publisher (docs/design/ros2-publishing.md > Data and
// API): its own rclcpp context on the configured domain, one node and one
// publisher of `ros2_publisher_msgs/msg/Trajectory` on the trajectory topic.
#pragma once

#include <cstddef>
#include <memory>
#include <rclcpp/rclcpp.hpp>
#include <ros2_publisher_msgs/msg/trajectory.hpp>
#include <string>
#include <string_view>

#include "ros2_publisher/network_config.hpp"
#include "ros2_publisher/pipeline.hpp"

namespace ros2_publisher {

/// The node name on the ROS2 graph.
inline constexpr const char* node_name = "ros2_publisher";

/// The trajectory topic at version 0 (`Ros2PublisherConfig.trajectory_topic`).
inline constexpr std::string_view default_trajectory_topic = "/trajectory";

/// The QoS of the trajectory topic: reliable, transient local, keep last 1,
/// so a subscriber that joins late gets the latest trajectory.
[[nodiscard]] rclcpp::QoS trajectory_qos();

/// A `TrajectorySink` on ROS2. With no domain id there is no network: no
/// context is started and nothing can be sent. A domain id that is not valid,
/// or a context that fails to start, is a `problem()` and every `send` throws.
/// The static peers come from `ROS_STATIC_PEERS` of the environment, read by
/// rcl when the context starts (version 0).
class RosTrajectorySink final : public TrajectorySink {
 public:
  explicit RosTrajectorySink(NetworkConfig network,
                             std::string topic = std::string{default_trajectory_topic});
  ~RosTrajectorySink() override;
  RosTrajectorySink(const RosTrajectorySink&) = delete;
  RosTrajectorySink& operator=(const RosTrajectorySink&) = delete;
  RosTrajectorySink(RosTrajectorySink&&) = delete;
  RosTrajectorySink& operator=(RosTrajectorySink&&) = delete;

  [[nodiscard]] bool network_configured() const override;
  [[nodiscard]] std::string problem() const override;
  void send(const trajectory::v1::TrajectoryComputed& computed) override;
  [[nodiscard]] std::string describe() const override;

  /// The subscriptions matched on the topic (0 with no publisher).
  [[nodiscard]] std::size_t subscribers() const;
  [[nodiscard]] const std::string& topic() const noexcept { return topic_; }

 private:
  void shutdown() noexcept;

  NetworkConfig network_;
  std::string topic_;
  std::string problem_;
  rclcpp::Context::SharedPtr context_;
  rclcpp::Node::SharedPtr node_;
  rclcpp::Publisher<ros2_publisher_msgs::msg::Trajectory>::SharedPtr publisher_;
};

}  // namespace ros2_publisher
