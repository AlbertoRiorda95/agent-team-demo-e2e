// Unit tests of the trajectory use case (pipeline.hpp), through a fake sink:
// no NATS, no ROS2.
#include "ros2_publisher/pipeline.hpp"

#include <gtest/gtest.h>

#include <chrono>
#include <stdexcept>
#include <string>
#include <vector>

#include "test_support.hpp"

namespace {

using ros2_publisher::RecentLaunchIds;
using ros2_publisher::TrajectoryOutcome;
using trajectory::v1::Sample;
using trajectory::v1::ServiceStatus;
using trajectory::v1::TrajectoryComputed;
using Kind = TrajectoryOutcome::Kind;

class FakeSink final : public ros2_publisher::TrajectorySink {
 public:
  bool configured = true;
  bool fail = false;
  std::vector<std::string> sent;

  [[nodiscard]] bool network_configured() const override { return configured; }
  [[nodiscard]] std::string problem() const override { return {}; }
  void send(const TrajectoryComputed& computed) override {
    if (fail) {
      throw std::runtime_error("rmw error");
    }
    sent.push_back(computed.launch_id());
  }
  [[nodiscard]] std::string describe() const override { return "fake"; }
};

const auto now = std::chrono::system_clock::time_point{std::chrono::seconds{1'790'000'000}};

std::string bytes_of(const TrajectoryComputed& computed) { return computed.SerializeAsString(); }

}  // namespace

TEST(ValidateTrajectory, AcceptsAValidTrajectory) {
  EXPECT_EQ(ros2_publisher::validate_trajectory(test_support::valid_trajectory("a")), std::nullopt);
}

TEST(ValidateTrajectory, RefusesAnEmptyLaunchId) {
  EXPECT_EQ(ros2_publisher::validate_trajectory(test_support::valid_trajectory("")), "launch_id is empty");
}

TEST(ValidateTrajectory, RefusesAnUnspecifiedOrUnknownEndReason) {
  auto computed = test_support::valid_trajectory("a");
  computed.set_end_reason(TrajectoryComputed::END_REASON_UNSPECIFIED);
  EXPECT_EQ(ros2_publisher::validate_trajectory(computed), "end_reason is unspecified or unknown");
  computed.set_end_reason(static_cast<TrajectoryComputed::EndReason>(9));
  EXPECT_EQ(ros2_publisher::validate_trajectory(computed), "end_reason is unspecified or unknown");
}

TEST(ValidateTrajectory, RefusesNoSamples) {
  EXPECT_EQ(ros2_publisher::validate_trajectory(test_support::valid_trajectory("a", 0)), "samples is empty");
}

TEST(ValidateTrajectory, RefusesAnUnspecifiedPhaseAndNamesTheSample) {
  auto computed = test_support::valid_trajectory("a", 3);
  computed.mutable_samples(2)->set_phase(Sample::PHASE_UNSPECIFIED);
  EXPECT_EQ(ros2_publisher::validate_trajectory(computed), "samples[2].phase is unspecified or unknown");
}

TEST(RecentLaunchIds, RemembersUpToItsCapacityAndForgetsTheOldestFirst) {
  RecentLaunchIds recent(3);
  for (const char* id : {"a", "b", "c"}) {
    recent.add(id);
  }
  EXPECT_TRUE(recent.contains("a"));
  recent.add("d");
  EXPECT_FALSE(recent.contains("a"));
  EXPECT_TRUE(recent.contains("b"));
  EXPECT_TRUE(recent.contains("d"));
  EXPECT_EQ(recent.size(), 3U);
}

TEST(RecentLaunchIds, AddingAKnownIdChangesNothing) {
  RecentLaunchIds recent(2);
  recent.add("a");
  recent.add("b");
  recent.add("a");
  recent.add("c");  // forgets a, the oldest, not b
  EXPECT_FALSE(recent.contains("a"));
  EXPECT_TRUE(recent.contains("b"));
}

TEST(RecentLaunchIds, DefaultCapacityIs256) {
  RecentLaunchIds recent;
  for (int i = 0; i < 257; ++i) {
    recent.add(std::to_string(i));
  }
  EXPECT_EQ(recent.size(), 256U);
  EXPECT_FALSE(recent.contains("0"));
  EXPECT_TRUE(recent.contains("1"));
  EXPECT_TRUE(recent.contains("256"));
}

TEST(HandleTrajectory, SendsAValidTrajectoryOnceThenReportsDuplicates) {
  FakeSink sink;
  RecentLaunchIds recent;
  const auto bytes = bytes_of(test_support::valid_trajectory("launch-1", 5));

  const auto first = ros2_publisher::handle_trajectory(bytes, sink, recent, now);
  EXPECT_EQ(first.kind, Kind::published);
  EXPECT_EQ(first.launch_id, "launch-1");
  EXPECT_EQ(first.samples, 5);

  const auto second = ros2_publisher::handle_trajectory(bytes, sink, recent, now);
  EXPECT_EQ(second.kind, Kind::duplicate);
  EXPECT_EQ(sink.sent, std::vector<std::string>{"launch-1"});
}

TEST(HandleTrajectory, BytesThatDoNotDecodeAreRejected) {
  FakeSink sink;
  RecentLaunchIds recent;
  const auto outcome = ros2_publisher::handle_trajectory("\xff\xff\xff", sink, recent, now);
  EXPECT_EQ(outcome.kind, Kind::rejected);
  EXPECT_EQ(outcome.launch_id, "");
  EXPECT_EQ(outcome.error.service(), "ros2-publisher");
  EXPECT_EQ(outcome.error.subject(), "trajectories.computed");
  EXPECT_EQ(outcome.error.message(), "the message is not a trajectory.v1.TrajectoryComputed");
  EXPECT_EQ(outcome.error.occurred_at().seconds(), 1'790'000'000);
  EXPECT_TRUE(sink.sent.empty());
}

TEST(HandleTrajectory, AnInvalidTrajectoryIsRejectedWithItsLaunchId) {
  FakeSink sink;
  RecentLaunchIds recent;
  const auto outcome = ros2_publisher::handle_trajectory(
      bytes_of(test_support::valid_trajectory("launch-2", 0)), sink, recent, now);
  EXPECT_EQ(outcome.kind, Kind::rejected);
  EXPECT_EQ(outcome.error.launch_id(), "launch-2");
  EXPECT_EQ(outcome.error.message(), "samples is empty");
  EXPECT_TRUE(sink.sent.empty());
}

TEST(HandleTrajectory, InvalidIsRejectedEvenWithNoNetwork) {
  FakeSink sink;
  sink.configured = false;
  RecentLaunchIds recent;
  const auto outcome =
      ros2_publisher::handle_trajectory(bytes_of(test_support::valid_trajectory("")), sink, recent, now);
  EXPECT_EQ(outcome.kind, Kind::rejected);
}

TEST(HandleTrajectory, WithNoNetworkNothingIsSentNorRemembered) {
  FakeSink sink;
  sink.configured = false;
  RecentLaunchIds recent;
  const auto outcome = ros2_publisher::handle_trajectory(bytes_of(test_support::valid_trajectory("launch-3")),
                                                         sink, recent, now);
  EXPECT_EQ(outcome.kind, Kind::no_network);
  EXPECT_TRUE(sink.sent.empty());
  EXPECT_FALSE(recent.contains("launch-3"));
}

TEST(HandleTrajectory, AFailingSinkIsRetriedAndNotRemembered) {
  FakeSink sink;
  sink.fail = true;
  RecentLaunchIds recent;
  const auto bytes = bytes_of(test_support::valid_trajectory("launch-4"));
  const auto outcome = ros2_publisher::handle_trajectory(bytes, sink, recent, now);
  EXPECT_EQ(outcome.kind, Kind::retry);
  EXPECT_EQ(outcome.reason, "rmw error");
  EXPECT_FALSE(recent.contains("launch-4"));

  sink.fail = false;
  EXPECT_EQ(ros2_publisher::handle_trajectory(bytes, sink, recent, now).kind, Kind::published);
}

TEST(OutcomeNames, AreTheLogValues) {
  EXPECT_EQ(ros2_publisher::to_string(Kind::published), "published");
  EXPECT_EQ(ros2_publisher::to_string(Kind::duplicate), "duplicate");
  EXPECT_EQ(ros2_publisher::to_string(Kind::no_network), "no network");
  EXPECT_EQ(ros2_publisher::to_string(Kind::rejected), "rejected");
  EXPECT_EQ(ros2_publisher::to_string(Kind::retry), "retry");
}

TEST(DegradedReason, EmptyWhenEverythingWorks) { EXPECT_EQ(ros2_publisher::degraded_reason({}), ""); }

TEST(DegradedReason, FollowsThePriority) {
  ros2_publisher::HealthInputs inputs{.nats_connected = false,
                                      .consumer_problem = "consumer missing: x",
                                      .config_problem = "local file unwritable: w",
                                      .network_configured = false,
                                      .ros_problem = "ROS2 context failed to start: y",
                                      .send_problem = "ROS2 publish failed: z"};
  EXPECT_EQ(ros2_publisher::degraded_reason(inputs), "NATS disconnected");
  inputs.nats_connected = true;
  EXPECT_EQ(ros2_publisher::degraded_reason(inputs), "consumer missing: x");
  inputs.consumer_problem.clear();
  EXPECT_EQ(ros2_publisher::degraded_reason(inputs), "local file unwritable: w");
  inputs.config_problem.clear();
  EXPECT_EQ(ros2_publisher::degraded_reason(inputs), "ROS2 context failed to start: y");
  inputs.ros_problem.clear();
  EXPECT_EQ(ros2_publisher::degraded_reason(inputs), "no ROS2 network configured");
  inputs.network_configured = true;
  EXPECT_EQ(ros2_publisher::degraded_reason(inputs), "ROS2 publish failed: z");
}

TEST(MakeStatus, OkCarriesTheOkDetail) {
  const auto status =
      ros2_publisher::make_status("pod-1", "", "publishing on /trajectory, 2 subscribers", 0, now);
  EXPECT_EQ(status.service(), "ros2-publisher");
  EXPECT_EQ(status.instance(), "pod-1");
  EXPECT_EQ(status.state(), ServiceStatus::STATE_OK);
  EXPECT_EQ(status.detail(), "publishing on /trajectory, 2 subscribers");
  EXPECT_EQ(status.version(), ros2_publisher::version());
  EXPECT_EQ(status.config_version(), 0U);
  EXPECT_EQ(status.sent_at().seconds(), 1'790'000'000);
}

TEST(MakeStatus, DegradedCarriesTheReason) {
  const auto status = ros2_publisher::make_status("pod-1", "no ROS2 network configured", "ignored", 3, now);
  EXPECT_EQ(status.state(), ServiceStatus::STATE_DEGRADED);
  EXPECT_EQ(status.detail(), "no ROS2 network configured");
  EXPECT_EQ(status.config_version(), 3U);
}
