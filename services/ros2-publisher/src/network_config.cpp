#include "ros2_publisher/network_config.hpp"

#include <cstdlib>

namespace ros2_publisher {

namespace {

std::optional<std::string> non_empty(const EnvLookup& env, std::string_view name) {
  auto value = env(name);
  if (!value || value->empty()) {
    return std::nullopt;
  }
  return value;
}

}  // namespace

std::optional<std::string> process_env(std::string_view name) {
  const std::string key(name);
  const char* value = std::getenv(key.c_str());  // NOLINT(concurrency-mt-unsafe): read at start-up only
  if (value == nullptr) {
    return std::nullopt;
  }
  return std::string(value);
}

bool NetworkConfig::configured() const { return domain_id.has_value(); }

NetworkConfig read_network_config(const EnvLookup& env) {
  return NetworkConfig{
      .domain_id = non_empty(env, "ROS_DOMAIN_ID"),
      .static_peers = non_empty(env, "ROS_STATIC_PEERS"),
  };
}

std::optional<std::size_t> parse_domain_id(std::string_view text) {
  // at most 3 digits: no overflow below, and 232 has 3
  if (text.empty() || text.size() > 3) {
    return std::nullopt;
  }
  std::size_t value = 0;
  for (const char c : text) {
    if (c < '0' || c > '9') {
      return std::nullopt;
    }
    value = value * 10 + static_cast<std::size_t>(c - '0');
  }
  if (value > max_domain_id) {
    return std::nullopt;
  }
  return value;
}

std::string describe(const NetworkConfig& config) {
  if (!config.configured()) {
    return "no ROS2 network configured";
  }
  std::string text = "ROS2 network configured: ROS_DOMAIN_ID=" + *config.domain_id;
  if (config.static_peers) {
    text += " ROS_STATIC_PEERS=" + *config.static_peers;
  }
  return text;
}

}  // namespace ros2_publisher
