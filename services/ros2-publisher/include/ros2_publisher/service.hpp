// The ros2-publisher process without its main: configuration, JSON logs, the
// NATS connection and the entry point that runs the pipeline
// (docs/design/ros2-publishing.md > User flows). Written here as in the
// propagator: no C++ library is shared between the two services.
#pragma once

#include <nats/nats.h>

#include <atomic>
#include <chrono>
#include <filesystem>
#include <initializer_list>
#include <memory>
#include <ostream>
#include <string>
#include <string_view>
#include <utility>

#include "ros2_publisher/config.hpp"
#include "ros2_publisher/network_config.hpp"

namespace ros2_publisher {

/// URL used when `NATS_URL` is not set (the local dev stack, `.env.example`).
inline constexpr std::string_view default_nats_url = "nats://localhost:4222";

/// Configuration read from the environment.
struct Config {
  /// NATS server URL (`NATS_URL`).
  std::string nats_url{default_nats_url};
  /// The ROS2 network at version 0 (`ROS_DOMAIN_ID`, `ROS_STATIC_PEERS`).
  NetworkConfig network;
  /// The local file of the config in force (`ROS2_PUBLISHER_CONFIG_PATH`).
  std::filesystem::path config_path{default_config_path};
};

/// Reads `NATS_URL` and `ROS2_PUBLISHER_CONFIG_PATH` (unset or empty: the
/// defaults) and the ROS2 network.
[[nodiscard]] Config config_from_env(const EnvLookup& env = process_env);

/// `url` without its credentials (`nats://user:pass@host` -> `nats://***@host`),
/// safe to log.
[[nodiscard]] std::string redact_url(std::string_view url);

/// Capped exponential backoff between connection attempts.
struct BackoffPolicy {
  std::chrono::milliseconds initial{500};
  std::chrono::milliseconds max{30'000};
};

/// Delay before retry number `attempt` (0 for the first retry):
/// `initial * 2^attempt`, never more than `max`.
[[nodiscard]] std::chrono::milliseconds backoff_delay(const BackoffPolicy& policy, unsigned attempt) noexcept;

/// One key/value field of a structured log line.
using LogField = std::pair<std::string_view, std::string_view>;

/// Writes one JSON log line:
/// {"level":...,"service":"ros2-publisher","msg":...,<fields>}.
void log_json(std::ostream& out, std::string_view level, std::string_view message,
              std::initializer_list<LogField> fields = {});

/// A connection to NATS that never throws on a failed connection; once
/// connected it reconnects on its own, for ever.
class NatsConnection {
 public:
  NatsConnection();
  ~NatsConnection();
  NatsConnection(const NatsConnection&) = delete;
  NatsConnection& operator=(const NatsConnection&) = delete;
  NatsConnection(NatsConnection&&) = delete;
  NatsConnection& operator=(NatsConnection&&) = delete;

  /// One connection attempt to `url`. Returns true when connected; on failure
  /// writes `error` (when not null).
  bool connect(const std::string& url, std::string* error = nullptr);

  /// True while connected, updated by the client's disconnect/reconnect callbacks.
  [[nodiscard]] bool connected() const noexcept;

  /// The cnats connection, null until `connect` succeeds; owned by this object.
  [[nodiscard]] natsConnection* native() const noexcept;

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

/// Interval of the heartbeat on `status.ros2-publisher`.
inline constexpr std::chrono::seconds heartbeat_interval{5};

/// The instance name on the heartbeat: the host name (the pod name on
/// Kubernetes), or "ros2-publisher" when it is unknown.
[[nodiscard]] std::string instance_name();

/// Entry point: reads the config in force from `config.config_path` (no
/// file: the version-0 defaults of `config.network`), starts the ROS2 side
/// for it (none when no domain id is set), connects to NATS (retrying with
/// `backoff`, a JSON error line on each failure), reads the latest
/// `ConfigSet` of the `CONFIG` stream and handles it as a live one (none: the
/// file or the defaults stay), publishes a `ConfigApplied` of the config in
/// force (or the refusal of that set, with a `PipelineError`), and only then,
/// until `stop` becomes true, applies the
/// `ConfigSet`s of `config.ros2-publisher.set`, pulls the
/// `TrajectoryComputed` messages of the durable consumer, sends each on ROS2
/// (or acks and drops it with no network, or sends a `PipelineError` and
/// terminates an invalid one) and sends a heartbeat every
/// `heartbeat_interval`. Never exits because NATS is down. Returns the
/// process exit code.
int run(const Config& config, const std::atomic<bool>& stop, std::ostream& log,
        const BackoffPolicy& backoff = {});

}  // namespace ros2_publisher
