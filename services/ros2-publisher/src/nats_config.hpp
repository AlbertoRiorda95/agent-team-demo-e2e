// The NATS adapter of the config use case (config.hpp): the subscription to
// `config.ros2-publisher.set`, the start-up read of the latest set kept by the
// `CONFIG` stream, the `ConfigApplied` answers on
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

  /// Subscribes to `config.ros2-publisher.set`, then once reads the latest
  /// set of the `CONFIG` stream and handles it as a live one (none: the
  /// config of the local file or the defaults stays; refused: also a
  /// `PipelineError`), then publishes the start-up `ConfigApplied` (the
  /// outcome of that set, or ok for the config in force) when not done yet;
  /// each step is retried on the next call when it fails. Then handles every
  /// `ConfigSet` already received, without waiting.
  void poll();

  /// True once the latest set of the stream was read and handled (or the
  /// stream holds none): only then may the service consume work
  /// (docs/design/kubernetes-deployment.md > User flows 5).
  [[nodiscard]] bool ready() const noexcept { return startup_read_; }

  /// The version of the config in force.
  [[nodiscard]] std::uint64_t version() const noexcept { return in_force_.version; }

  /// Why the config is degraded (environment or local file unusable, local
  /// file unwritable, answer not published), empty when it is fine.
  [[nodiscard]] std::string problem() const;

 private:
  bool ensure_started();
  bool read_latest_set();
  void handle(natsMsg* message);
  void publish_config_error(std::string_view error);
  bool publish_applied(bool ok, std::string_view error);

  natsConnection* connection_;
  std::ostream& log_;
  std::string instance_;
  std::filesystem::path path_;
  Ros2Config in_force_;
  ConfigTarget& target_;
  jsCtx* js_ = nullptr;
  natsSubscription* subscription_ = nullptr;
  bool startup_read_ = false;
  bool startup_published_ = false;
  /// The start-up answer: ok for the config in force, or the outcome of the
  /// latest set of the stream.
  bool startup_ok_ = true;
  std::string startup_error_;
  /// The start-up problem (environment or file), or the last failed save;
  /// cleared once a config is applied and saved.
  std::string file_problem_;
  /// The last failed publish of a `ConfigApplied`, empty once one succeeds.
  std::string publish_problem_;
};

}  // namespace ros2_publisher
