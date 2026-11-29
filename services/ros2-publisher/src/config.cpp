#include "ros2_publisher/config.hpp"

#include <fcntl.h>
#include <unistd.h>

#include <cerrno>
#include <exception>
#include <fstream>
#include <iterator>
#include <nlohmann/json.hpp>
#include <system_error>
#include <utility>

#include "ros2_publisher/pipeline.hpp"
#include "stamp.hpp"

namespace ros2_publisher {

namespace {

using trajectory::v1::ConfigApplied;
using trajectory::v1::ConfigSet;

// The keys of the local file (docs/design/ros2-publishing.md > Data and API).
constexpr const char* version_key = "config_version";
constexpr const char* domain_id_key = "domain_id";
constexpr const char* static_peers_key = "static_peers";
constexpr const char* topic_key = "trajectory_topic";

constexpr std::size_t max_host_length = 253;
constexpr std::size_t max_label_length = 63;

bool is_digit(char c) { return c >= '0' && c <= '9'; }
bool is_lower(char c) { return c >= 'a' && c <= 'z'; }
bool is_alnum(char c) { return is_digit(c) || is_lower(c) || (c >= 'A' && c <= 'Z'); }

// One part of an IPv4 address: 0-255 in decimal, no leading zero.
bool is_ipv4_part(std::string_view part) {
  if (part.empty() || part.size() > 3 || (part.size() > 1 && part.front() == '0')) {
    return false;
  }
  unsigned value = 0;
  for (const char c : part) {
    if (!is_digit(c)) {
      return false;
    }
    value = value * 10 + static_cast<unsigned>(c - '0');
  }
  return value <= 255;
}

bool is_ipv4(std::string_view text) {
  int parts = 0;
  for (;;) {
    const auto dot = text.find('.');
    if (!is_ipv4_part(text.substr(0, dot))) {
      return false;
    }
    ++parts;
    if (dot == std::string_view::npos) {
      return parts == 4;
    }
    text.remove_prefix(dot + 1);
  }
}

// An RFC 1123 label: 1-63 letters, digits or hyphens, no hyphen at either end.
bool is_host_label(std::string_view label) {
  if (label.empty() || label.size() > max_label_length || label.front() == '-' || label.back() == '-') {
    return false;
  }
  for (const char c : label) {
    if (!is_alnum(c) && c != '-') {
      return false;
    }
  }
  return true;
}

std::string errno_text(int error) { return std::error_code{error, std::generic_category()}.message(); }

ConfigDecision rejected(const Ros2Config& in_force, std::uint64_t requested, std::string error) {
  return ConfigDecision{.kind = ConfigDecision::Kind::reject,
                        .config = in_force,
                        .requested_version = requested,
                        .error = std::move(error)};
}

LoadedConfig unusable(const std::filesystem::path& path, const LoadedConfig& defaults,
                      const std::string& why) {
  return LoadedConfig{.config = defaults.config, .problem = "config file " + path.string() + " " + why};
}

// Writes all of `bytes` to `fd`, retrying short writes and EINTR.
bool write_all(int fd, std::string_view bytes) {
  while (!bytes.empty()) {
    const ssize_t written = ::write(fd, bytes.data(), bytes.size());
    if (written < 0) {
      if (errno == EINTR) {
        continue;
      }
      return false;
    }
    bytes.remove_prefix(static_cast<std::size_t>(written));
  }
  return true;
}

std::vector<std::string> split_peers(std::string_view text) {
  std::vector<std::string> peers;
  for (;;) {
    const auto separator = text.find(';');
    const auto peer = text.substr(0, separator);
    if (!peer.empty()) {
      peers.emplace_back(peer);
    }
    if (separator == std::string_view::npos) {
      return peers;
    }
    text.remove_prefix(separator + 1);
  }
}

}  // namespace

bool is_host_or_ipv4(std::string_view peer) {
  bool digits_and_dots = !peer.empty();
  for (const char c : peer) {
    digits_and_dots = digits_and_dots && (is_digit(c) || c == '.');
  }
  if (digits_and_dots) {
    return is_ipv4(peer);
  }
  if (peer.empty() || peer.size() > max_host_length) {
    return false;
  }
  for (;;) {
    const auto dot = peer.find('.');
    if (!is_host_label(peer.substr(0, dot))) {
      return false;
    }
    if (dot == std::string_view::npos) {
      return true;
    }
    peer.remove_prefix(dot + 1);
  }
}

bool is_trajectory_topic(std::string_view topic) {
  if (topic.empty() || topic.size() > max_topic_length || topic.find("__") != std::string_view::npos) {
    return false;
  }
  // ^(/[a-z][a-z0-9_]*)+$
  bool after_slash = false;
  for (std::size_t i = 0; i < topic.size(); ++i) {
    const char c = topic[i];
    if (i == 0 || c == '/') {
      if (c != '/' || after_slash) {
        return false;
      }
      after_slash = true;
    } else if (after_slash) {
      if (!is_lower(c)) {
        return false;
      }
      after_slash = false;
    } else if (!is_lower(c) && !is_digit(c) && c != '_') {
      return false;
    }
  }
  return !after_slash;
}

std::optional<std::string> validate_config_values(std::optional<std::uint64_t> domain_id,
                                                  const std::vector<std::string>& static_peers,
                                                  std::string_view trajectory_topic) {
  if (domain_id && *domain_id > max_domain_id) {
    return "domain_id must be unset or in [0, 232]";
  }
  if (static_peers.size() > max_static_peers) {
    return "static_peers must have at most 8 entries";
  }
  for (std::size_t i = 0; i < static_peers.size(); ++i) {
    if (!is_host_or_ipv4(static_peers[i])) {
      return "static_peers[" + std::to_string(i) + "] must be a hostname or an IPv4 address";
    }
  }
  if (!is_trajectory_topic(trajectory_topic)) {
    return "trajectory_topic must be an absolute ROS2 name (/a/b_c, lowercase), at most 128 characters, "
           "without __";
  }
  return std::nullopt;
}

LoadedConfig defaults_from_env(const NetworkConfig& environment) {
  LoadedConfig loaded;
  std::string problem;
  if (environment.domain_id) {
    if (const auto domain = parse_domain_id(*environment.domain_id)) {
      loaded.config.domain_id = static_cast<std::uint32_t>(*domain);
    } else {
      problem = "ROS_DOMAIN_ID \"" + *environment.domain_id + "\" is not a domain id (0-232)";
    }
  }
  if (environment.static_peers) {
    auto peers = split_peers(*environment.static_peers);
    if (auto reason = validate_config_values(std::nullopt, peers, default_trajectory_topic)) {
      const std::string peers_problem = "ROS_STATIC_PEERS \"" + *environment.static_peers + "\": " + *reason;
      problem = problem.empty() ? peers_problem : problem + "; " + peers_problem;
    } else {
      loaded.config.static_peers = std::move(peers);
    }
  }
  if (!problem.empty()) {
    loaded.problem = "ROS2 context failed to start: " + problem;
  }
  return loaded;
}

std::string_view to_string(ConfigDecision::Kind kind) noexcept {
  switch (kind) {
    case ConfigDecision::Kind::apply:
      return "applied";
    case ConfigDecision::Kind::acknowledge:
      return "acknowledged";
    case ConfigDecision::Kind::reject:
      break;
  }
  return "rejected";
}

ConfigDecision decide_config_set(std::string_view payload, const Ros2Config& in_force) {
  ConfigSet set;
  if (!set.ParseFromArray(payload.data(), static_cast<int>(payload.size()))) {
    return rejected(in_force, 0, "the message is not a trajectory.v1.ConfigSet");
  }
  const std::uint64_t requested = set.config_version();
  if (set.service() != service_name) {
    return rejected(in_force, requested, "service must be \"ros2-publisher\"");
  }
  if (!set.has_ros2_publisher()) {
    return rejected(in_force, requested, "the ros2_publisher payload is missing");
  }
  const auto& values = set.ros2_publisher();
  const std::optional<std::uint64_t> domain =
      values.has_domain_id() ? std::optional<std::uint64_t>{values.domain_id()} : std::nullopt;
  std::vector<std::string> peers(values.static_peers().begin(), values.static_peers().end());
  if (auto reason = validate_config_values(domain, peers, values.trajectory_topic())) {
    return rejected(in_force, requested, std::move(*reason));
  }
  if (requested < in_force.version) {
    return rejected(in_force, requested, "stale version");
  }
  if (requested == in_force.version) {
    return ConfigDecision{.kind = ConfigDecision::Kind::acknowledge,
                          .config = in_force,
                          .requested_version = requested,
                          .error = {}};
  }
  Ros2Config next{
      .version = requested,
      .domain_id = values.has_domain_id() ? std::optional<std::uint32_t>{values.domain_id()} : std::nullopt,
      .static_peers = std::move(peers),
      .trajectory_topic = values.trajectory_topic()};
  return ConfigDecision{.kind = ConfigDecision::Kind::apply,
                        .config = std::move(next),
                        .requested_version = requested,
                        .error = {}};
}

ConfigApplied make_config_applied(std::string_view instance, const Ros2Config& in_force, bool ok,
                                  std::string_view error, std::chrono::system_clock::time_point now) {
  ConfigApplied applied;
  applied.set_service(std::string{service_name});
  applied.set_instance(std::string{instance});
  applied.set_config_version(in_force.version);
  applied.set_ok(ok);
  applied.set_error(std::string{error});
  stamp(applied.mutable_applied_at(), now);
  auto* values = applied.mutable_ros2_publisher();
  if (in_force.domain_id) {
    values->set_domain_id(*in_force.domain_id);
  }
  for (const auto& peer : in_force.static_peers) {
    values->add_static_peers(peer);
  }
  values->set_trajectory_topic(in_force.trajectory_topic);
  return applied;
}

trajectory::v1::PipelineError make_config_error(std::string_view error,
                                                std::chrono::system_clock::time_point now) {
  trajectory::v1::PipelineError pipeline_error;
  pipeline_error.set_service(std::string{service_name});
  pipeline_error.set_subject(std::string{config_set_subject});
  pipeline_error.set_message(std::string{error});
  stamp(pipeline_error.mutable_occurred_at(), now);
  return pipeline_error;
}

LoadedConfig load_config_file(const std::filesystem::path& path, const LoadedConfig& defaults) {
  std::error_code error;
  if (!std::filesystem::exists(path, error)) {
    if (error) {
      return unusable(path, defaults, "cannot be read: " + error.message());
    }
    return defaults;  // first start
  }
  if (!std::filesystem::is_regular_file(path, error)) {
    return unusable(path, defaults, "is not a regular file");
  }
  std::string text;
  try {
    std::ifstream in(path, std::ios::binary);
    if (!in) {
      return unusable(path, defaults, "cannot be read");
    }
    text.assign(std::istreambuf_iterator<char>{in}, std::istreambuf_iterator<char>{});
    if (in.bad()) {
      return unusable(path, defaults, "cannot be read");
    }
  } catch (const std::exception& read_error) {
    // libstdc++ throws from underflow on a read error (EISDIR, EIO...).
    return unusable(path, defaults, std::string{"cannot be read: "} + read_error.what());
  }

  // No exceptions: a corrupt file is an expected input here.
  const auto json = nlohmann::json::parse(text, nullptr, false);
  if (json.is_discarded() || !json.is_object()) {
    return unusable(path, defaults, "is not a JSON object");
  }
  const auto version = json.find(version_key);
  const auto domain = json.find(domain_id_key);
  const auto peers = json.find(static_peers_key);
  const auto topic = json.find(topic_key);
  if (version == json.end() || !version->is_number_unsigned()) {
    return unusable(path, defaults, "has no unsigned integer config_version");
  }
  if (domain == json.end() || !(domain->is_null() || domain->is_number_unsigned())) {
    return unusable(path, defaults, "has no domain_id (an unsigned integer or null)");
  }
  if (peers == json.end() || !peers->is_array()) {
    return unusable(path, defaults, "has no static_peers array");
  }
  std::vector<std::string> peer_list;
  for (const auto& peer : *peers) {
    if (!peer.is_string()) {
      return unusable(path, defaults, "has a static_peers entry that is not a string");
    }
    peer_list.push_back(peer.get<std::string>());
  }
  if (topic == json.end() || !topic->is_string()) {
    return unusable(path, defaults, "has no string trajectory_topic");
  }
  const std::optional<std::uint64_t> domain_value =
      domain->is_null() ? std::nullopt : std::optional<std::uint64_t>{domain->get<std::uint64_t>()};
  const auto topic_value = topic->get<std::string>();
  if (const auto reason = validate_config_values(domain_value, peer_list, topic_value)) {
    return unusable(path, defaults, "is invalid: " + *reason);
  }
  return LoadedConfig{
      .config = Ros2Config{.version = version->get<std::uint64_t>(),
                           .domain_id =
                               domain_value
                                   ? std::optional<std::uint32_t>{static_cast<std::uint32_t>(*domain_value)}
                                   : std::nullopt,
                           .static_peers = std::move(peer_list),
                           .trajectory_topic = topic_value},
      .problem = {}};
}

std::optional<std::string> save_config_file(const std::filesystem::path& path, const Ros2Config& config) {
  const nlohmann::json json = {
      {version_key, config.version},
      {domain_id_key, config.domain_id ? nlohmann::json(*config.domain_id) : nlohmann::json(nullptr)},
      {static_peers_key, config.static_peers},
      {topic_key, config.trajectory_topic}};
  const std::string bytes = json.dump() + "\n";

  std::error_code error;
  const auto folder = path.parent_path();
  if (!folder.empty()) {
    std::filesystem::create_directories(folder, error);
    if (error) {
      return "cannot create " + folder.string() + ": " + error.message();
    }
  }
  // Same folder as the target, so the rename is atomic (same file system);
  // never through a symbolic link planted at the temporary name.
  auto temporary = path;
  temporary += ".tmp-" + std::to_string(::getpid());

  constexpr int flags = O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC | O_NOFOLLOW;
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): POSIX open
  const int fd = ::open(temporary.c_str(), flags, 0644);
  if (fd < 0) {
    return "cannot write " + temporary.string() + ": " + errno_text(errno);
  }
  const bool written = write_all(fd, bytes) && ::fsync(fd) == 0;
  const int write_error = errno;
  const bool closed = ::close(fd) == 0;
  if (!written || !closed) {
    std::filesystem::remove(temporary, error);
    return "cannot write " + temporary.string() + ": " + errno_text(write_error);
  }
  std::filesystem::rename(temporary, path, error);
  if (error) {
    std::error_code ignored;
    std::filesystem::remove(temporary, ignored);
    return "cannot rename " + temporary.string() + " to " + path.string() + ": " + error.message();
  }
  // Make the rename itself durable; a failure here leaves a valid file.
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): POSIX open
  const int folder_fd = ::open(folder.empty() ? "." : folder.c_str(), O_RDONLY | O_CLOEXEC);
  if (folder_fd >= 0) {
    ::fsync(folder_fd);
    ::close(folder_fd);
  }
  return std::nullopt;
}

ConfigSetResult handle_config_set(std::string_view payload, const Ros2Config& in_force, ConfigTarget& target,
                                  const std::filesystem::path& path) {
  ConfigSetResult result{.decision = decide_config_set(payload, in_force), .save_problem = {}};
  if (result.decision.kind != ConfigDecision::Kind::apply) {
    return result;
  }
  // The ROS2 side first: a context that does not start keeps the previous
  // config in force, and nothing is saved.
  if (auto refused = target.apply(result.decision.config)) {
    result.decision = rejected(in_force, result.decision.requested_version, std::move(*refused));
    return result;
  }
  // Saved so that a restart finds it; in force even when the file is
  // unwritable (degraded until a later save works).
  if (auto error = save_config_file(path, result.decision.config)) {
    result.save_problem = "local file unwritable: " + *error;
  }
  return result;
}

}  // namespace ros2_publisher
