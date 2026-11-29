// The NATS adapter of the trajectory use case (pipeline.hpp): the durable
// pull consumer on `trajectories.computed`, the ack / nak / term of the
// input, the `PipelineError` and the heartbeat. Internal to the service.
#pragma once

#include <nats/nats.h>

#include <chrono>
#include <cstdint>
#include <ostream>
#include <string>

#include "ros2_publisher/pipeline.hpp"

namespace ros2_publisher {

class NatsPipeline {
 public:
  /// `connection` and `sink` stay owned by the caller and must outlive this object.
  NatsPipeline(natsConnection* connection, std::ostream& log, std::string instance, TrajectorySink& sink);
  ~NatsPipeline();
  NatsPipeline(const NatsPipeline&) = delete;
  NatsPipeline& operator=(const NatsPipeline&) = delete;
  NatsPipeline(NatsPipeline&&) = delete;
  NatsPipeline& operator=(NatsPipeline&&) = delete;

  /// Fetches at most one `TrajectoryComputed`, waiting up to `wait`, and
  /// handles it. Creates the consumer and the subscription first when they
  /// are missing (retried on the next call when that fails).
  void poll(std::chrono::milliseconds wait);

  /// Sends one `ServiceStatus` on `status.ros2-publisher` (core NATS), with
  /// the version of the config in force and its problem (empty: none).
  void heartbeat(bool nats_connected, std::uint64_t config_version, const std::string& config_problem);

 private:
  bool ensure_subscription();
  void drop_subscription();
  void handle(natsMsg* message);

  natsConnection* connection_;
  std::ostream& log_;
  std::string instance_;
  TrajectorySink& sink_;
  RecentLaunchIds recent_;
  jsCtx* js_ = nullptr;
  natsSubscription* subscription_ = nullptr;
  /// Why the consumer is unusable, empty when it works.
  std::string consumer_problem_;
  /// The last failed send on ROS2, empty once one succeeds again.
  std::string send_problem_;
};

}  // namespace ros2_publisher
