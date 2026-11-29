// The trajectory use case of ros2-publisher (docs/design/ros2-publishing.md >
// User flows 1, 3 and 5), without NATS or ROS2: decode and validate a
// `TrajectoryComputed` at the edge, decide what to do with it (publish,
// duplicate, no network, rejected, retry) and build the messages the service
// sends on NATS. The NATS adapter (src/nats_pipeline.hpp) only moves bytes
// and acks; the ROS2 side is behind `TrajectorySink` (ros_sink.hpp).
#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_set>

#include "trajectory/v1/service.pb.h"
#include "trajectory/v1/trajectory.pb.h"

namespace ros2_publisher {

/// Subjects and names of proto/README.md > NATS subjects and Streams.
inline constexpr std::string_view service_name = "ros2-publisher";
inline constexpr std::string_view trajectories_stream = "TRAJECTORIES";
inline constexpr std::string_view trajectories_computed_subject = "trajectories.computed";
inline constexpr std::string_view pipeline_errors_subject = "pipeline.errors";
inline constexpr std::string_view status_subject = "status.ros2-publisher";
/// The durable pull consumer on `TRAJECTORIES`, shared by the replicas.
inline constexpr std::string_view consumer_name = "ros2-publisher";

/// How many published launch ids are remembered for idempotency.
inline constexpr std::size_t recent_launch_ids_capacity = 256;

/// The reason why `computed` must not reach ROS2, or nothing when it is
/// valid: an empty `launch_id`, an `end_reason` or a sample `phase` that is
/// `*_UNSPECIFIED` (or a value no constant names), no samples.
[[nodiscard]] std::optional<std::string> validate_trajectory(
    const trajectory::v1::TrajectoryComputed& computed);

/// The last `capacity` launch ids, oldest forgotten first.
class RecentLaunchIds {
 public:
  explicit RecentLaunchIds(std::size_t capacity = recent_launch_ids_capacity);

  /// True when `launch_id` is one of the remembered ones.
  [[nodiscard]] bool contains(const std::string& launch_id) const;

  /// Remembers `launch_id` (no-op when already there), forgetting the oldest
  /// one when full.
  void add(const std::string& launch_id);

  [[nodiscard]] std::size_t size() const noexcept { return order_.size(); }

 private:
  std::size_t capacity_;
  std::deque<std::string> order_;
  std::unordered_set<std::string> ids_;
};

/// Where a valid trajectory goes: the ROS2 topic (ros_sink.hpp), or a fake
/// in the unit tests.
class TrajectorySink {
 public:
  TrajectorySink() = default;
  virtual ~TrajectorySink() = default;
  TrajectorySink(const TrajectorySink&) = delete;
  TrajectorySink& operator=(const TrajectorySink&) = delete;
  TrajectorySink(TrajectorySink&&) = delete;
  TrajectorySink& operator=(TrajectorySink&&) = delete;

  /// False when no ROS2 network is configured: nothing can be sent.
  [[nodiscard]] virtual bool network_configured() const = 0;

  /// Why the ROS2 side cannot be used although a network is configured (the
  /// context failed to start), empty when it works.
  [[nodiscard]] virtual std::string problem() const = 0;

  /// Sends one valid trajectory. Throws (any std::exception) on failure.
  virtual void send(const trajectory::v1::TrajectoryComputed& computed) = 0;

  /// The heartbeat detail when everything is fine, for example
  /// "publishing on /trajectory, 2 subscribers".
  [[nodiscard]] virtual std::string describe() const = 0;
};

/// What happened to one `TrajectoryComputed`, and what to do with the input.
struct TrajectoryOutcome {
  enum class Kind : std::uint8_t {
    published,   ///< sent on ROS2: ack
    duplicate,   ///< sent already (recent launch id): ack, nothing sent
    no_network,  ///< no ROS2 network configured: ack and drop, no error
    rejected,    ///< invalid: send `error` on pipeline.errors, terminate
    retry,       ///< ROS2 failed: nak with a delay (redelivered)
  };
  Kind kind = Kind::rejected;
  /// The launch id of the input, possibly empty when rejected.
  std::string launch_id;
  /// The number of samples of the input (0 when it did not decode).
  int samples = 0;
  /// Why it was rejected or must be retried; empty otherwise.
  std::string reason;
  /// The `PipelineError` to send when rejected.
  trajectory::v1::PipelineError error;
};

/// "published", "duplicate", "no network", "rejected" or "retry": the
/// `outcome` of the log line.
[[nodiscard]] std::string_view to_string(TrajectoryOutcome::Kind kind) noexcept;

/// Decodes `payload` (the binary Protobuf of a `TrajectoryComputed`),
/// validates it, then sends it to `sink` unless it is in `recent` or no
/// network is configured; remembers it in `recent` once sent. `now` stamps
/// `occurred_at` of the error. Never throws: a bad input is `rejected`, a
/// failing sink is `retry`.
[[nodiscard]] TrajectoryOutcome handle_trajectory(std::string_view payload, TrajectorySink& sink,
                                                  RecentLaunchIds& recent,
                                                  std::chrono::system_clock::time_point now);

/// The state of the service seen by the heartbeat; an empty string is no
/// problem.
struct HealthInputs {
  bool nats_connected = true;
  std::string consumer_problem;
  /// The config: environment or local file unusable, file unwritable, answer
  /// not published (nats_config.hpp).
  std::string config_problem;
  bool network_configured = true;
  std::string ros_problem;
  std::string send_problem;
};

/// Why the service is degraded, by priority (NATS, consumer, config, ROS2
/// context, no network, last send), or empty when it is not.
[[nodiscard]] std::string degraded_reason(const HealthInputs& inputs);

/// The heartbeat on `status.ros2-publisher`: `STATE_OK` with `ok_detail`
/// when `degraded_reason` is empty, else `STATE_DEGRADED` with it as the
/// detail.
[[nodiscard]] trajectory::v1::ServiceStatus make_status(std::string_view instance,
                                                        std::string_view degraded_reason,
                                                        std::string_view ok_detail,
                                                        std::uint64_t config_version,
                                                        std::chrono::system_clock::time_point now);

/// The version of the service, on the heartbeat.
[[nodiscard]] std::string_view version() noexcept;

}  // namespace ros2_publisher
