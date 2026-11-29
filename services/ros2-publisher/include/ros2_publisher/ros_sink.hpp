// The ROS2 side of ros2-publisher (docs/design/ros2-publishing.md > Data and
// API): its own rclcpp context on the configured domain and static peers,
// one node and one publisher of `ros2_publisher_msgs/msg/Trajectory` on the
// trajectory topic. A new config changes them inside the process (User
// flows 2): a new topic recreates the publisher, a new domain id or static
// peers restart the context.
#pragma once

#include <cstddef>
#include <optional>
#include <rclcpp/rclcpp.hpp>
#include <ros2_publisher_msgs/msg/trajectory.hpp>
#include <string>

#include "ros2_publisher/config.hpp"
#include "ros2_publisher/pipeline.hpp"

namespace ros2_publisher {

/// The node name on the ROS2 graph.
inline constexpr const char* node_name = "ros2_publisher";

/// The QoS of the trajectory topic: reliable, transient local, keep last 1,
/// so a subscriber that joins late gets the latest trajectory.
[[nodiscard]] rclcpp::QoS trajectory_qos();

/// A `TrajectorySink` on ROS2, and the `ConfigTarget` of its config. With no
/// domain id there is no network: no context is started and nothing can be
/// sent. A context that fails to start in the constructor is a `problem()`
/// and every `send` throws until a later `apply` works. The static peers are
/// given to rmw through the init options (not `ROS_STATIC_PEERS`).
class RosTrajectorySink final : public TrajectorySink, public ConfigTarget {
 public:
  /// Starts the ROS2 side for `config` (its version is not used).
  explicit RosTrajectorySink(const Ros2Config& config);
  ~RosTrajectorySink() override;
  RosTrajectorySink(const RosTrajectorySink&) = delete;
  RosTrajectorySink& operator=(const RosTrajectorySink&) = delete;
  RosTrajectorySink(RosTrajectorySink&&) = delete;
  RosTrajectorySink& operator=(RosTrajectorySink&&) = delete;

  [[nodiscard]] bool network_configured() const override;
  [[nodiscard]] std::string problem() const override;
  void send(const trajectory::v1::TrajectoryComputed& computed) override;
  [[nodiscard]] std::string describe() const override;

  /// Puts `config` in force. The same domain and peers with a new topic:
  /// only the publisher is recreated. A new domain or new peers: a new
  /// context is started next to the old one and swapped in once it works.
  /// No domain id: the context is stopped. On failure the previous ROS2 side
  /// keeps running and the reason is returned.
  [[nodiscard]] std::optional<std::string> apply(const Ros2Config& config) override;

  /// The subscriptions matched on the topic (0 with no publisher).
  [[nodiscard]] std::size_t subscribers() const;
  [[nodiscard]] const std::string& topic() const noexcept { return config_.trajectory_topic; }

 private:
  using Publisher = rclcpp::Publisher<ros2_publisher_msgs::msg::Trajectory>;

  /// One running ROS2 side: context, node and publisher.
  struct Ros {
    rclcpp::Context::SharedPtr context;
    rclcpp::Node::SharedPtr node;
    Publisher::SharedPtr publisher;
  };

  /// Starts a context, a node and a publisher; throws on failure.
  static Ros start(const Ros2Config& config);
  static void stop(Ros& ros) noexcept;

  Ros2Config config_;
  std::string problem_;
  Ros ros_;
};

}  // namespace ros2_publisher
