// Test helpers: valid trajectories and a ROS2 test subscriber on its own
// context (an isolated domain id), shared by the tests of this package.
#pragma once

#include <unistd.h>

#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <functional>
#include <memory>
#include <mutex>
#include <rclcpp/rclcpp.hpp>
#include <ros2_publisher_msgs/msg/trajectory.hpp>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "trajectory/v1/trajectory.pb.h"

namespace test_support {

/// A valid `TrajectoryComputed` with `samples` samples (the first one in burn).
inline trajectory::v1::TrajectoryComputed valid_trajectory(const std::string& launch_id, int samples = 3) {
  using trajectory::v1::Sample;
  using trajectory::v1::TrajectoryComputed;
  TrajectoryComputed computed;
  computed.set_launch_id(launch_id);
  computed.mutable_accepted_at()->set_seconds(1'790'000'000);
  computed.mutable_computed_at()->set_seconds(1'790'000'001);
  auto* request = computed.mutable_request();
  request->set_mass_kg(1.0);
  request->set_azimuth_deg(10.0);
  request->set_elevation_deg(45.0);
  request->set_force_n(100.0);
  request->set_burn_duration_s(0.5);
  auto* config = computed.mutable_config();
  config->set_propagation_time_s(60.0);
  config->set_sample_step_s(0.01);
  config->set_gravity_mps2(9.80665);
  computed.set_end_reason(TrajectoryComputed::END_REASON_GROUND);
  computed.set_flight_time_s(1.0);
  for (int i = 0; i < samples; ++i) {
    auto* sample = computed.add_samples();
    sample->set_seq(static_cast<unsigned>(i));
    sample->set_t_s(0.01 * i);
    sample->set_z_m(1.0 * i);
    sample->set_phase(i == 0 ? Sample::PHASE_BURN : Sample::PHASE_BALLISTIC);
  }
  return computed;
}

/// A domain id for one test: per process (two test binaries running at the
/// same time do not see each other) and per `slot`, in 150-229.
inline std::size_t isolated_domain(std::size_t slot) {
  return 150 + (static_cast<std::size_t>(getpid()) * 7 + slot) % 80;
}

/// A ROS2 subscriber of the trajectory topic on its own context and domain,
/// spinning in its own thread until destroyed. Reliable and transient local,
/// as the publisher.
class TrajectoryProbe {
 public:
  using Trajectory = ros2_publisher_msgs::msg::Trajectory;

  TrajectoryProbe(std::size_t domain_id, const std::string& topic) {
    rclcpp::InitOptions options;
    options.set_domain_id(domain_id);
    // the service under test initializes the rcl logging: once per process
    options.auto_initialize_logging(false);
    context_ = std::make_shared<rclcpp::Context>();
    context_->init(0, nullptr, options);
    node_ = std::make_shared<rclcpp::Node>("trajectory_probe", rclcpp::NodeOptions().context(context_));
    subscription_ = node_->create_subscription<Trajectory>(
        topic, rclcpp::QoS(rclcpp::KeepLast(16)).reliable().transient_local(),
        [this](Trajectory::UniquePtr message) {
          const std::lock_guard lock(mutex_);
          received_.push_back(std::move(*message));
          changed_.notify_all();
        });
    rclcpp::ExecutorOptions executor_options;
    executor_options.context = context_;
    executor_ = std::make_unique<rclcpp::executors::SingleThreadedExecutor>(executor_options);
    executor_->add_node(node_);
    thread_ = std::thread([this] { executor_->spin(); });
  }

  ~TrajectoryProbe() {
    executor_->cancel();
    if (thread_.joinable()) {
      thread_.join();
    }
    executor_.reset();
    subscription_.reset();
    node_.reset();
    context_->shutdown("test done");
  }

  TrajectoryProbe(const TrajectoryProbe&) = delete;
  TrajectoryProbe& operator=(const TrajectoryProbe&) = delete;
  TrajectoryProbe(TrajectoryProbe&&) = delete;
  TrajectoryProbe& operator=(TrajectoryProbe&&) = delete;

  /// The trajectories received so far with `launch_id`.
  std::vector<Trajectory> with_launch_id(const std::string& launch_id) {
    const std::lock_guard lock(mutex_);
    std::vector<Trajectory> out;
    for (const auto& message : received_) {
      if (message.launch_id == launch_id) {
        out.push_back(message);
      }
    }
    return out;
  }

  /// Waits up to `timeout` for a trajectory with `launch_id`; true when one came.
  bool wait_for(const std::string& launch_id, std::chrono::milliseconds timeout) {
    std::unique_lock lock(mutex_);
    return changed_.wait_for(lock, timeout, [&] {
      for (const auto& message : received_) {
        if (message.launch_id == launch_id) {
          return true;
        }
      }
      return false;
    });
  }

  /// Waits up to `timeout` for the publisher to be matched.
  bool wait_for_publisher(std::chrono::milliseconds timeout) {
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    while (std::chrono::steady_clock::now() < deadline) {
      if (subscription_->get_publisher_count() > 0) {
        return true;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
    }
    return false;
  }

 private:
  rclcpp::Context::SharedPtr context_;
  rclcpp::Node::SharedPtr node_;
  rclcpp::Subscription<Trajectory>::SharedPtr subscription_;
  std::unique_ptr<rclcpp::executors::SingleThreadedExecutor> executor_;
  std::thread thread_;
  std::mutex mutex_;
  std::condition_variable changed_;
  std::vector<Trajectory> received_;
};

}  // namespace test_support
