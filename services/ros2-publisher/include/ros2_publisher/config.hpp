// The config use case of ros2-publisher (docs/design/ros2-publishing.md >
// User flows 2 and 4, Data and API), without NATS or ROS2: the version-0
// defaults from the environment, the validation of a `ConfigSet` with the
// version rule, the local JSON file (written atomically), the `ConfigApplied`
// answers, and the order of an apply (ROS2 side first, then the file). The
// NATS adapter (src/nats_config.hpp) only moves bytes; the ROS2 side is
// behind `ConfigTarget` (ros_sink.hpp).
#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "ros2_publisher/network_config.hpp"
#include "trajectory/v1/config.pb.h"
#include "trajectory/v1/service.pb.h"

namespace ros2_publisher {

/// Subjects of proto/README.md > NATS subjects (both on the `CONFIG` stream).
inline constexpr std::string_view config_set_subject = "config.ros2-publisher.set";
inline constexpr std::string_view config_applied_subject = "config.ros2-publisher.applied";

/// Where the config in force is kept when `ROS2_PUBLISHER_CONFIG_PATH` is not set.
inline constexpr std::string_view default_config_path = "/var/lib/ros2-publisher/config.json";

/// The trajectory topic at version 0 (`Ros2PublisherConfig.trajectory_topic`).
inline constexpr std::string_view default_trajectory_topic = "/trajectory";

/// The limits of proto/README.md > Ros2-publisher config.
inline constexpr std::size_t max_static_peers = 8;
inline constexpr std::size_t max_topic_length = 128;

/// The ros2-publisher config in force. Version 0 is reserved for the
/// defaults (proto/trajectory/v1/config.proto).
struct Ros2Config {
  std::uint64_t version = 0;
  /// Unset: no ROS2 network (0 is a valid domain).
  std::optional<std::uint32_t> domain_id;
  std::vector<std::string> static_peers;
  std::string trajectory_topic{default_trajectory_topic};

  /// True when a domain id is set: with none there is no ROS2 network
  /// (User flows 3), whatever the static peers.
  [[nodiscard]] bool network_configured() const noexcept { return domain_id.has_value(); }

  friend bool operator==(const Ros2Config&, const Ros2Config&) = default;
};

/// True when `peer` is a hostname (RFC 1123: labels of letters, digits and
/// hyphens, at most 253 characters) or an IPv4 address; digits and dots
/// only must be a valid IPv4 (the rule of the control-web server).
[[nodiscard]] bool is_host_or_ipv4(std::string_view peer);

/// True when `topic` is an absolute ROS2 name `^(/[a-z][a-z0-9_]*)+$` of at
/// most 128 characters without "__".
[[nodiscard]] bool is_trajectory_topic(std::string_view topic);

/// Why these values are not a valid ros2-publisher config, or nothing:
/// `domain_id` 0-232 or unset, 0-8 `static_peers` each a hostname or an IPv4
/// address, `trajectory_topic` as `is_trajectory_topic`.
[[nodiscard]] std::optional<std::string> validate_config_values(std::optional<std::uint64_t> domain_id,
                                                                const std::vector<std::string>& static_peers,
                                                                std::string_view trajectory_topic);

/// A config, and why it is degraded (empty when it is not).
struct LoadedConfig {
  Ros2Config config;
  /// The environment or the local file could not be used (the defaults
  /// stand in); empty when everything was read.
  std::string problem;
};

/// The version-0 defaults: `ROS_DOMAIN_ID` and `ROS_STATIC_PEERS` (separated
/// by ';') of the environment, the topic `/trajectory`. A value that breaks
/// the rules is not used (no domain id, no peers) and is the `problem`.
[[nodiscard]] LoadedConfig defaults_from_env(const NetworkConfig& environment);

/// What a `ConfigSet` does to the config in force.
struct ConfigDecision {
  enum class Kind : std::uint8_t {
    apply,        ///< a higher version: put it in force, then save it
    acknowledge,  ///< the version in force: ok again, nothing changes
    reject,       ///< invalid, stale, or the ROS2 side refused it: ok = false, nothing changes
  };
  Kind kind = Kind::reject;
  /// The config to put in force (`apply`), else the config in force.
  Ros2Config config;
  /// The version the set asked for (0 when it does not decode).
  std::uint64_t requested_version = 0;
  /// Why it is rejected, empty otherwise.
  std::string error;
};

/// "applied", "acknowledged" or "rejected": the `outcome` of the log line.
[[nodiscard]] std::string_view to_string(ConfigDecision::Kind kind) noexcept;

/// Decodes `payload` (the binary Protobuf of a `ConfigSet`), validates it
/// (`service` = "ros2-publisher", the `ros2_publisher` payload set, the values
/// above) and applies the version rule against `in_force`: higher applied,
/// equal acknowledged again, lower rejected with "stale version". Never throws
/// on bad input: that is a `reject`.
[[nodiscard]] ConfigDecision decide_config_set(std::string_view payload, const Ros2Config& in_force);

/// The answer on `config.ros2-publisher.applied`: the config in force in the
/// `ros2_publisher` member, `ok` and `error` as given, stamped with `now`.
[[nodiscard]] trajectory::v1::ConfigApplied make_config_applied(std::string_view instance,
                                                                const Ros2Config& in_force, bool ok,
                                                                std::string_view error,
                                                                std::chrono::system_clock::time_point now);

/// The `PipelineError` of a `ConfigSet` refused at start-up (the latest of
/// the `CONFIG` stream, docs/design/kubernetes-deployment.md > Edge cases):
/// service `ros2-publisher`, subject `config.ros2-publisher.set`, no launch,
/// `error` as the message, stamped with `now`.
[[nodiscard]] trajectory::v1::PipelineError make_config_error(std::string_view error,
                                                              std::chrono::system_clock::time_point now);

/// Reads the JSON file `{"config_version", "domain_id" (number or null),
/// "static_peers", "trajectory_topic"}` at `path`. No file: `defaults` as
/// given. A file that cannot be read, is not that JSON or holds invalid
/// values: `defaults.config` and the problem.
[[nodiscard]] LoadedConfig load_config_file(const std::filesystem::path& path, const LoadedConfig& defaults);

/// Writes `config` to `path` atomically: a temporary file in the same folder
/// (created when missing), flushed to disk, then renamed over `path`, so the
/// file is never half written. Returns why it failed, or nothing.
[[nodiscard]] std::optional<std::string> save_config_file(const std::filesystem::path& path,
                                                          const Ros2Config& config);

/// The ROS2 side that a new config is put in force on: `RosTrajectorySink`,
/// or a fake in the unit tests.
class ConfigTarget {
 public:
  ConfigTarget() = default;
  virtual ~ConfigTarget() = default;
  ConfigTarget(const ConfigTarget&) = delete;
  ConfigTarget& operator=(const ConfigTarget&) = delete;
  ConfigTarget(ConfigTarget&&) = delete;
  ConfigTarget& operator=(ConfigTarget&&) = delete;

  /// Puts `config` in force (a new topic, domain or peers). Returns why it
  /// could not, the previous config still in force, or nothing.
  [[nodiscard]] virtual std::optional<std::string> apply(const Ros2Config& config) = 0;
};

/// What a `ConfigSet` ended in.
struct ConfigSetResult {
  /// The decision, turned into a `reject` when the ROS2 side refused it;
  /// `decision.config` is the config in force afterwards.
  ConfigDecision decision;
  /// Why the applied config could not be saved (it is in force anyway),
  /// empty when it was saved or nothing had to be.
  std::string save_problem;
};

/// Handles one `ConfigSet` against `in_force` (User flows 2): decides it,
/// and for an apply puts it in force on `target` first (a refusal is
/// ok = false with its reason, nothing saved, the previous config kept), then
/// saves it to `path`.
[[nodiscard]] ConfigSetResult handle_config_set(std::string_view payload, const Ros2Config& in_force,
                                                ConfigTarget& target, const std::filesystem::path& path);

}  // namespace ros2_publisher
