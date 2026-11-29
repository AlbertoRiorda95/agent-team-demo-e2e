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
using ros2_publisher::Ros2Config;
using ros2_publisher::RosTrajectorySink;

Ros2Config on_domain(std::size_t domain, std::string topic = "/trajectory") {
  return Ros2Config{.version = 0,
                    .domain_id = static_cast<std::uint32_t>(domain),
                    .static_peers = {},
                    .trajectory_topic = std::move(topic)};
}

}  // namespace

TEST(RosTrajectorySink, WithNoDomainIdThereIsNoNetwork) {
  RosTrajectorySink sink(Ros2Config{});
  EXPECT_FALSE(sink.network_configured());
  EXPECT_EQ(sink.problem(), "");
  EXPECT_EQ(sink.subscribers(), 0U);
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

TEST(RosTrajectorySink, ANewTopicMovesThePublisher) {
  const auto domain = test_support::isolated_domain(3);
  RosTrajectorySink sink(on_domain(domain));
  test_support::TrajectoryProbe old_topic(domain, "/trajectory");
  test_support::TrajectoryProbe new_topic(domain, "/sink_test/moved");

  EXPECT_EQ(sink.apply(on_domain(domain, "/sink_test/moved")), std::nullopt);
  EXPECT_EQ(sink.topic(), "/sink_test/moved");
  ASSERT_TRUE(new_topic.wait_for_publisher(10s));
  sink.send(test_support::valid_trajectory("moved"));
  EXPECT_TRUE(new_topic.wait_for("moved", 10s));
  EXPECT_FALSE(old_topic.wait_for("moved", 1s));
}

TEST(RosTrajectorySink, ANewDomainRestartsTheContext) {
  const auto first = test_support::isolated_domain(4);
  const auto second = test_support::isolated_domain(5);
  RosTrajectorySink sink(on_domain(first));
  test_support::TrajectoryProbe on_first(first, "/trajectory");
  test_support::TrajectoryProbe on_second(second, "/trajectory");

  EXPECT_EQ(sink.apply(on_domain(second)), std::nullopt);
  EXPECT_EQ(sink.problem(), "");
  ASSERT_TRUE(on_second.wait_for_publisher(10s));
  sink.send(test_support::valid_trajectory("second-domain"));
  EXPECT_TRUE(on_second.wait_for("second-domain", 10s));
  EXPECT_FALSE(on_first.wait_for("second-domain", 1s));
}

TEST(RosTrajectorySink, StaticPeersRestartTheContextAndItStillPublishes) {
  const auto domain = test_support::isolated_domain(6);
  RosTrajectorySink sink(on_domain(domain));
  test_support::TrajectoryProbe probe(domain, "/trajectory");

  Ros2Config with_peers = on_domain(domain);
  with_peers.static_peers = {"127.0.0.1", "localhost"};
  EXPECT_EQ(sink.apply(with_peers), std::nullopt);
  ASSERT_TRUE(probe.wait_for_publisher(10s));
  sink.send(test_support::valid_trajectory("with-peers"));
  EXPECT_TRUE(probe.wait_for("with-peers", 10s));
}

TEST(RosTrajectorySink, NoDomainIdStopsTheContextAndADomainStartsItAgain) {
  const auto domain = test_support::isolated_domain(7);
  RosTrajectorySink sink(on_domain(domain));

  EXPECT_EQ(sink.apply(Ros2Config{}), std::nullopt);
  EXPECT_FALSE(sink.network_configured());
  EXPECT_EQ(sink.subscribers(), 0U);
  EXPECT_THROW(sink.send(test_support::valid_trajectory("none")), std::runtime_error);

  test_support::TrajectoryProbe probe(domain, "/trajectory");
  EXPECT_EQ(sink.apply(on_domain(domain)), std::nullopt);
  EXPECT_TRUE(sink.network_configured());
  ASSERT_TRUE(probe.wait_for_publisher(10s));
  sink.send(test_support::valid_trajectory("back"));
  EXPECT_TRUE(probe.wait_for("back", 10s));
}
