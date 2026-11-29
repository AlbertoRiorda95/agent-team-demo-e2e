// The NATS adapter of the config use case (config.hpp): the subscription to
// `config.ros2-publisher.set`, the `ConfigApplied` answers on
// `config.ros2-publisher.applied` (JetStream, the `CONFIG` stream) and the
// one of the config in force at start-up. Internal to the service.
#pragma once

#include <nats/nats.h>

#include <cstdint>
#include <filesystem>
#include <ostream>
#include <string>
#include <string_view>

#include "ros2_publisher/config.hpp"

namespace ros2_publisher {

class NatsConfig {
 public:
  /// `connection` and `target` stay owned by the caller and must outlive this
  /// object. `loaded` is the config in force at start-up (read from `path`,
  /// or the defaults) and its problem.
  NatsConfig(natsConnection* connection, std::ostream& log, std::string instance, std::filesystem::path path,
             const LoadedConfig& loaded, ConfigTarget& target);
  ~NatsConfig();
  NatsConfig(const NatsConfig&) = delete;
  NatsConfig& operator=(const NatsConfig&) = delete;
  NatsConfig(NatsConfig&&) = delete;
  NatsConfig& operator=(NatsConfig&&) = delete;

  /// Subscribes to `config.ros2-publisher.set` and publishes the start-up
  /// `ConfigApplied` when not done yet (retried on the next call when that
  /// fails), then handles every `ConfigSet` already received, without waiting.
  void poll();

  /// The version of the config in force.
  [[nodiscard]] std::uint64_t version() const noexcept { return in_force_.version; }

  /// Why the config is degraded (environment or local file unusable, local
  /// file unwritable, answer not published), empty when it is fine.
  [[nodiscard]] std::string problem() const;

 private:
  bool ensure_started();
  void handle(natsMsg* message);
  bool publish_applied(bool ok, std::string_view error);

  natsConnection* connection_;
  std::ostream& log_;
  std::string instance_;
  std::filesystem::path path_;
  Ros2Config in_force_;
  ConfigTarget& target_;
  jsCtx* js_ = nullptr;
  natsSubscription* subscription_ = nullptr;
  bool startup_published_ = false;
  /// The start-up problem (environment or file), or the last failed save;
  /// cleared once a config is applied and saved.
  std::string file_problem_;
  /// The last failed publish of a `ConfigApplied`, empty once one succeeds.
  std::string publish_problem_;
};

}  // namespace ros2_publisher
