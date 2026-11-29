#include "ros2_publisher/ros_sink.hpp"

#include <exception>
#include <stdexcept>
#include <utility>

#include "ros2_publisher/to_ros.hpp"

namespace ros2_publisher {

using ros2_publisher_msgs::msg::Trajectory;

rclcpp::QoS trajectory_qos() { return rclcpp::QoS(rclcpp::KeepLast(1)).reliable().transient_local(); }

RosTrajectorySink::RosTrajectorySink(NetworkConfig network, std::string topic)
    : network_(std::move(network)), topic_(std::move(topic)) {
  if (!network_.configured()) {
    return;
  }
  const auto domain = parse_domain_id(*network_.domain_id);
  if (!domain) {
    problem_ = "ROS2 context failed to start: ROS_DOMAIN_ID \"" + *network_.domain_id +
               "\" is not a domain id (0-232)";
    return;
  }
  try {
    rclcpp::InitOptions options;
    options.set_domain_id(*domain);
    context_ = std::make_shared<rclcpp::Context>();
    context_->init(0, nullptr, options);
    node_ = std::make_shared<rclcpp::Node>(node_name, rclcpp::NodeOptions().context(context_));
    publisher_ = node_->create_publisher<Trajectory>(topic_, trajectory_qos());
  } catch (const std::exception& error) {
    problem_ = std::string{"ROS2 context failed to start: "} + error.what();
    shutdown();
  }
}

RosTrajectorySink::~RosTrajectorySink() { shutdown(); }

void RosTrajectorySink::shutdown() noexcept {
  publisher_.reset();
  node_.reset();
  if (context_) {
    try {
      if (context_->is_valid()) {
        context_->shutdown("ros2-publisher: sink closed");
      }
    } catch (const std::exception& /*error*/) {
      // shutting down: nothing left to report to
    }
    context_.reset();
  }
}

bool RosTrajectorySink::network_configured() const { return network_.configured(); }

std::string RosTrajectorySink::problem() const { return problem_; }

void RosTrajectorySink::send(const trajectory::v1::TrajectoryComputed& computed) {
  if (!publisher_) {
    throw std::runtime_error(problem_.empty() ? "no ROS2 publisher" : problem_);
  }
  // PERF: the whole trajectory (up to about 9 MB) in one message, by unique_ptr
  // so rclcpp does not copy it once more.
  publisher_->publish(std::make_unique<Trajectory>(to_ros(computed)));
}

std::string RosTrajectorySink::describe() const {
  return "publishing on " + topic_ + ", " + std::to_string(subscribers()) + " subscribers";
}

std::size_t RosTrajectorySink::subscribers() const {
  return publisher_ ? publisher_->get_subscription_count() : 0;
}

}  // namespace ros2_publisher
