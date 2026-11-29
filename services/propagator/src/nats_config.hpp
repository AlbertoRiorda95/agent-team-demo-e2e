// The NATS adapter of the config use case (config.hpp): the subscription to
// `config.propagator.set`, the `ConfigApplied` answers on
// `config.propagator.applied` (JetStream, the `CONFIG` stream), the read of
// the latest `ConfigSet` of the stream at start-up and the answer of the config
// it puts in force. Internal to the service.
#pragma once

#include <nats/nats.h>

#include <cstdint>
#include <filesystem>
#include <ostream>
#include <string>
#include <string_view>

#include "propagator/config.hpp"

namespace propagator {

class NatsConfig {
 public:
  /// `connection` stays owned by the caller and must outlive this object.
  /// `loaded` is what start-up read from `path`.
  NatsConfig(natsConnection* connection, std::ostream& log, std::string instance,
             std::filesystem::path path, const LoadedConfig& loaded);
  ~NatsConfig();
  NatsConfig(const NatsConfig&) = delete;
  NatsConfig& operator=(const NatsConfig&) = delete;
  NatsConfig(NatsConfig&&) = delete;
  NatsConfig& operator=(NatsConfig&&) = delete;

  /// Subscribes to `config.propagator.set`, then reads the latest `ConfigSet`
  /// of the `CONFIG` stream and puts the start-up config in force (the local
  /// file only when the stream holds none), then publishes its `ConfigApplied`;
  /// each step not done yet is retried on the next call when it fails. Then
  /// handles every `ConfigSet` already received, without waiting.
  void poll();

  /// True once the start-up config is in force (the stream was read): only
  /// then may the service consume launches.
  [[nodiscard]] bool ready() const noexcept { return stream_read_; }

  /// The version of the config in force.
  [[nodiscard]] std::uint64_t version() const noexcept { return in_force_.version; }

  /// Why the config is degraded (local file corrupt or unwritable, stream not
  /// read yet, answer not published), empty when it is fine.
  [[nodiscard]] std::string problem() const;

 private:
  bool ensure_started();
  bool read_stream();
  /// Saves and puts in force the config of an `apply` decision.
  void put_in_force(const ConfigDecision& decision);
  void handle(natsMsg* message);
  bool publish_applied(bool ok, std::string_view error);
  void publish_error(std::string_view error);

  natsConnection* connection_;
  std::ostream& log_;
  std::string instance_;
  std::filesystem::path path_;
  ConfigInForce in_force_;
  jsCtx* js_ = nullptr;
  natsSubscription* subscription_ = nullptr;
  /// The start-up config is chosen (the latest set of the stream read).
  bool stream_read_ = false;
  /// The start-up answer is published.
  bool startup_published_ = false;
  /// The start-up answer: ok, or why the stream's latest set was refused.
  bool startup_ok_ = true;
  std::string startup_error_;
  /// Why the stream cannot be read, empty once it was.
  std::string stream_problem_;
  /// The local file problem: corrupt at start-up, or the last save failed.
  std::string file_problem_;
  /// The last failed publish of a `ConfigApplied`, empty once one succeeds.
  std::string publish_problem_;
};

}  // namespace propagator
