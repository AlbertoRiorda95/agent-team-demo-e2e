#pragma once

#include <cstddef>
#include <functional>
#include <optional>
#include <string>
#include <string_view>

namespace ros2_publisher {

/// Reads one environment variable; returns std::nullopt when it is not set.
using EnvLookup = std::function<std::optional<std::string>(std::string_view name)>;

/// The process environment (std::getenv).
std::optional<std::string> process_env(std::string_view name);

/// The largest ROS2 domain id (proto/README.md > Ros2-publisher config).
inline constexpr std::size_t max_domain_id = 232;

/// The ROS2 network settings found in the environment: the version-0
/// defaults of the config (config.hpp > defaults_from_env).
struct NetworkConfig {
  std::optional<std::string> domain_id;     ///< ROS_DOMAIN_ID
  std::optional<std::string> static_peers;  ///< ROS_STATIC_PEERS

  /// True when a domain id is set: with no domain id there is no ROS2
  /// network (docs/design/ros2-publishing.md > User flows 3), whatever the
  /// static peers.
  [[nodiscard]] bool configured() const;
};

/// Reads ROS_DOMAIN_ID and ROS_STATIC_PEERS; an empty value counts as unset.
NetworkConfig read_network_config(const EnvLookup& env);

/// `text` as a domain id: decimal digits only, 0 to max_domain_id; nothing
/// otherwise.
std::optional<std::size_t> parse_domain_id(std::string_view text);

/// The start-up log line: "no ROS2 network configured", or the settings found.
std::string describe(const NetworkConfig& config);

}  // namespace ros2_publisher
