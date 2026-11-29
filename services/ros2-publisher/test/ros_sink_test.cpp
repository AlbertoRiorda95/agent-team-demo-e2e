// Tests of the ROS2 sink against real ROS2 (no NATS): a test subscriber on an
// isolated domain id, in this process.
#include "ros2_publisher/ros_sink.hpp"

#include <gtest/gtest.h>

#include <chrono>
#include <stdexcept>
#include <string>

#include "test_support.hpp"

namespace {

using namespace std::chrono_literals;
using ros2_publisher::NetworkConfig;
using ros2_publisher::RosTrajectorySink;

NetworkConfig on_domain(std::size_t domain) {
  return NetworkConfig{.domain_id = std::to_string(domain), .static_peers = std::nullopt};
}

}  // namespace

TEST(RosTrajectorySink, WithNoDomainIdThereIsNoNetwork) {
  RosTrajectorySink sink(NetworkConfig{});
  EXPECT_FALSE(sink.network_configured());
  EXPECT_EQ(sink.problem(), "");
  EXPECT_EQ(sink.subscribers(), 0U);
  EXPECT_THROW(sink.send(test_support::valid_trajectory("a")), std::runtime_error);
}

TEST(RosTrajectorySink, AnInvalidDomainIdIsAProblemAndSendThrows) {
  RosTrajectorySink sink(NetworkConfig{.domain_id = "233", .static_peers = std::nullopt});
  EXPECT_TRUE(sink.network_configured());
  EXPECT_EQ(sink.problem(), "ROS2 context failed to start: ROS_DOMAIN_ID \"233\" is not a domain id (0-232)");
  EXPECT_THROW(sink.send(test_support::valid_trajectory("a")), std::runtime_error);
}

TEST(RosTrajectorySink, TheQosIsReliableTransientLocalKeepLast1) {
  const auto qos = ros2_publisher::trajectory_qos();
  EXPECT_EQ(qos.reliability(), rclcpp::ReliabilityPolicy::Reliable);
  EXPECT_EQ(qos.durability(), rclcpp::DurabilityPolicy::TransientLocal);
  EXPECT_EQ(qos.history(), rclcpp::HistoryPolicy::KeepLast);
  EXPECT_EQ(qos.depth(), 1U);
}

TEST(RosTrajectorySink, SendsOnTheDefaultTopicAndALateSubscriberGetsTheLatest) {
  const auto domain = test_support::isolated_domain(0);
  RosTrajectorySink sink(on_domain(domain));
  ASSERT_EQ(sink.problem(), "");
  EXPECT_EQ(sink.topic(), "/trajectory");

  sink.send(test_support::valid_trajectory("before-join", 4));
  // Joins after the send: transient local, keep last 1 gives it the latest.
  test_support::TrajectoryProbe probe(domain, "/trajectory");
  ASSERT_TRUE(probe.wait_for("before-join", 10s));
  const auto received = probe.with_launch_id("before-join");
  ASSERT_EQ(received.size(), 1U);
  EXPECT_EQ(received.front().samples.size(), 4U);
  EXPECT_EQ(received.front().header.frame_id, "world");

  EXPECT_EQ(sink.subscribers(), 1U);
  EXPECT_EQ(sink.describe(), "publishing on /trajectory, 1 subscribers");
}

TEST(RosTrajectorySink, ASubscriberOnAnotherDomainSeesNothing) {
  RosTrajectorySink sink(on_domain(test_support::isolated_domain(1)));
  test_support::TrajectoryProbe elsewhere(test_support::isolated_domain(2), "/trajectory");
  sink.send(test_support::valid_trajectory("other-domain"));
  EXPECT_FALSE(elsewhere.wait_for("other-domain", 2s));
}
