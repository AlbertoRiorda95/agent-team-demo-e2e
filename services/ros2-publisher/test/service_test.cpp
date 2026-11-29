// Unit tests of the process helpers (service.hpp): environment, backoff,
// URL redaction, JSON log lines.
#include "ros2_publisher/service.hpp"

#include <gtest/gtest.h>

#include <chrono>
#include <map>
#include <sstream>
#include <string>

namespace {

using std::chrono::milliseconds;

ros2_publisher::EnvLookup fake_env(std::map<std::string, std::string> values) {
  return [values = std::move(values)](std::string_view name) -> std::optional<std::string> {
    auto it = values.find(std::string(name));
    if (it == values.end()) {
      return std::nullopt;
    }
    return it->second;
  };
}

}  // namespace

TEST(ConfigFromEnv, DefaultsWhenNothingIsSet) {
  const auto config = ros2_publisher::config_from_env(fake_env({{"NATS_URL", ""}}));
  EXPECT_EQ(config.nats_url, "nats://localhost:4222");
  EXPECT_EQ(config.config_path, "/var/lib/ros2-publisher/config.json");
  EXPECT_FALSE(config.network.configured());
}

TEST(ConfigFromEnv, ReadsTheConfigPath) {
  const auto config =
      ros2_publisher::config_from_env(fake_env({{"ROS2_PUBLISHER_CONFIG_PATH", "/data/ros2.json"}}));
  EXPECT_EQ(config.config_path, "/data/ros2.json");
  EXPECT_EQ(ros2_publisher::config_from_env(fake_env({{"ROS2_PUBLISHER_CONFIG_PATH", ""}})).config_path,
            "/var/lib/ros2-publisher/config.json");
}

TEST(ConfigFromEnv, ReadsNatsUrlAndTheNetwork) {
  const auto config =
      ros2_publisher::config_from_env(fake_env({{"NATS_URL", "nats://nats:4222"}, {"ROS_DOMAIN_ID", "42"}}));
  EXPECT_EQ(config.nats_url, "nats://nats:4222");
  EXPECT_EQ(config.network.domain_id, "42");
}

TEST(RedactUrl, HidesTheCredentials) {
  EXPECT_EQ(ros2_publisher::redact_url("nats://user:secret@nats:4222"), "nats://***@nats:4222");
  EXPECT_EQ(ros2_publisher::redact_url("nats://nats:4222"), "nats://nats:4222");
}

TEST(BackoffDelay, DoublesUpToTheMax) {
  const ros2_publisher::BackoffPolicy policy{.initial = milliseconds{500}, .max = milliseconds{30'000}};
  EXPECT_EQ(ros2_publisher::backoff_delay(policy, 0), milliseconds{500});
  EXPECT_EQ(ros2_publisher::backoff_delay(policy, 1), milliseconds{1'000});
  EXPECT_EQ(ros2_publisher::backoff_delay(policy, 5), milliseconds{16'000});
  EXPECT_EQ(ros2_publisher::backoff_delay(policy, 6), milliseconds{30'000});
  EXPECT_EQ(ros2_publisher::backoff_delay(policy, 1'000), milliseconds{30'000});
}

TEST(LogJson, WritesOneEscapedLine) {
  std::ostringstream out;
  ros2_publisher::log_json(out, "info", "say \"hi\"\n", {{"launch_id", "a\\b"}, {"ctl", "\x01"}});
  EXPECT_EQ(out.str(),
            "{\"level\":\"info\",\"service\":\"ros2-publisher\",\"msg\":\"say \\\"hi\\\"\\n\","
            "\"launch_id\":\"a\\\\b\",\"ctl\":\"\\u0001\"}\n");
}
