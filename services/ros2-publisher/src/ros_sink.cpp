#include "ros2_publisher/ros_sink.hpp"

#include <rcl/init_options.h>
#include <rmw/discovery_options.h>

#include <cstring>
#include <exception>
#include <memory>
#include <stdexcept>
#include <utility>

#include "ros2_publisher/to_ros.hpp"

namespace ros2_publisher {

using ros2_publisher_msgs::msg::Trajectory;

namespace {

// The rcl init options with `peers` as the static peers of the rmw discovery
// options: given there, rcl does not read ROS_STATIC_PEERS (rcl/src/rcl/init.c).
// The discovery range stays unset, so ROS_AUTOMATIC_DISCOVERY_RANGE still applies.
rclcpp::InitOptions init_options(const Ros2Config& config) {
  const rcl_allocator_t allocator = rcl_get_default_allocator();
  rcl_init_options_t raw = rcl_get_zero_initialized_init_options();
  if (rcl_init_options_init(&raw, allocator) != RCL_RET_OK) {
    rcl_reset_error();
    throw std::runtime_error("cannot create the rcl init options");
  }
  // finalized on every way out (rclcpp::InitOptions keeps its own copy)
  const auto fini = [](rcl_init_options_t* options) {
    if (rcl_init_options_fini(options) != RCL_RET_OK) {
      rcl_reset_error();
    }
  };
  const std::unique_ptr<rcl_init_options_t, decltype(fini)> owner(&raw, fini);

  if (!config.static_peers.empty()) {
    rmw_init_options_t* rmw = rcl_init_options_get_rmw_init_options(&raw);
    if (rmw == nullptr) {
      rcl_reset_error();
      throw std::runtime_error("cannot read the rmw init options");
    }
    // Fresh init options hold no peers (nothing to free). rmw_discovery_options_init
    // turns an unset range into LOCALHOST: put the unset range back afterwards.
    const auto range = rmw->discovery_options.automatic_discovery_range;
    if (rmw->discovery_options.static_peers_count != 0 || rmw->discovery_options.static_peers != nullptr) {
      throw std::runtime_error("the rmw discovery options already hold static peers");
    }
    rcutils_allocator_t peers_allocator = allocator;
    if (rmw_discovery_options_init(&rmw->discovery_options, config.static_peers.size(), &peers_allocator) !=
        RMW_RET_OK) {
      rmw_reset_error();
      throw std::runtime_error("cannot set the static peers");
    }
    rmw->discovery_options.automatic_discovery_range = range;
    for (std::size_t i = 0; i < config.static_peers.size(); ++i) {
      // validated: a hostname is at most 253 characters, the buffer 256
      auto& address = rmw->discovery_options.static_peers[i].peer_address;
      std::strncpy(address, config.static_peers[i].c_str(), sizeof(address) - 1);
      address[sizeof(address) - 1] = '\0';
    }
  }
  rclcpp::InitOptions options(raw);
  // checked by the caller: set only with a domain id
  options.set_domain_id(*config.domain_id);
  return options;
}

}  // namespace

rclcpp::QoS trajectory_qos() { return rclcpp::QoS(rclcpp::KeepLast(1)).reliable().transient_local(); }

RosTrajectorySink::RosTrajectorySink(const Ros2Config& config) : config_(config) {
  if (!config_.network_configured()) {
    return;
  }
  try {
    ros_ = start(config_);
  } catch (const std::exception& error) {
    problem_ = std::string{"ROS2 context failed to start: "} + error.what();
  }
}

RosTrajectorySink::~RosTrajectorySink() { stop(ros_); }

RosTrajectorySink::Ros RosTrajectorySink::start(const Ros2Config& config) {
  Ros ros;
  try {
    ros.context = std::make_shared<rclcpp::Context>();
    ros.context->init(0, nullptr, init_options(config));
    ros.node = std::make_shared<rclcpp::Node>(node_name, rclcpp::NodeOptions().context(ros.context));
    ros.publisher = ros.node->create_publisher<Trajectory>(config.trajectory_topic, trajectory_qos());
  } catch (...) {
    stop(ros);
    throw;
  }
  return ros;
}

void RosTrajectorySink::stop(Ros& ros) noexcept {
  ros.publisher.reset();
  ros.node.reset();
  if (ros.context) {
    try {
      if (ros.context->is_valid()) {
        ros.context->shutdown("ros2-publisher: ROS2 side closed");
      }
    } catch (const std::exception& /*error*/) {
      // shutting down: nothing left to report to
    }
    ros.context.reset();
  }
}

std::optional<std::string> RosTrajectorySink::apply(const Ros2Config& config) {
  const bool same_network =
      config.domain_id == config_.domain_id && config.static_peers == config_.static_peers;
  if (same_network && ros_.node) {
    if (config.trajectory_topic != config_.trajectory_topic) {
      try {
        // the new publisher first: the old one stays if it fails
        auto publisher = ros_.node->create_publisher<Trajectory>(config.trajectory_topic, trajectory_qos());
        ros_.publisher = std::move(publisher);
      } catch (const std::exception& error) {
        return std::string{"ROS2 publisher failed to start: "} + error.what();
      }
    }
    config_ = config;
    return std::nullopt;
  }
  if (!config.network_configured()) {
    stop(ros_);
    config_ = config;
    problem_.clear();
    return std::nullopt;
  }
  // A new domain or new peers (or no context yet): a new context next to the
  // old one, swapped in once it works.
  Ros next;
  try {
    next = start(config);
  } catch (const std::exception& error) {
    return std::string{"ROS2 context failed to start: "} + error.what();
  }
  stop(ros_);
  ros_ = std::move(next);
  config_ = config;
  problem_.clear();
  return std::nullopt;
}

bool RosTrajectorySink::network_configured() const { return config_.network_configured(); }

std::string RosTrajectorySink::problem() const { return problem_; }

void RosTrajectorySink::send(const trajectory::v1::TrajectoryComputed& computed) {
  if (!ros_.publisher) {
    throw std::runtime_error(problem_.empty() ? "no ROS2 publisher" : problem_);
  }
  // PERF: the whole trajectory (up to about 9 MB) in one message, by unique_ptr
  // so rclcpp does not copy it once more.
  ros_.publisher->publish(std::make_unique<Trajectory>(to_ros(computed)));
}

std::string RosTrajectorySink::describe() const {
  return "publishing on " + config_.trajectory_topic + ", " + std::to_string(subscribers()) + " subscribers";
}

std::size_t RosTrajectorySink::subscribers() const {
  return ros_.publisher ? ros_.publisher->get_subscription_count() : 0;
}

}  // namespace ros2_publisher
