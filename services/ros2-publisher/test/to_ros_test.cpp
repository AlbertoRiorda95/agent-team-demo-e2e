#include "ros2_publisher/to_ros.hpp"

#include <gtest/gtest.h>

#include <string>

// The conversion is a plain copy, so values set as literals are compared
// exactly (EXPECT_EQ, tolerance 0); values the test computes in a loop use
// EXPECT_DOUBLE_EQ (tolerance 4 ULP).

namespace {

using trajectory::v1::Sample;
using trajectory::v1::TrajectoryComputed;
using RosTrajectory = ros2_publisher_msgs::msg::Trajectory;
using RosSample = ros2_publisher_msgs::msg::TrajectorySample;

TrajectoryComputed full_trajectory() {
  TrajectoryComputed computed;
  computed.set_launch_id("0f8fad5b-d9cb-469f-a165-70867728950e");
  computed.mutable_accepted_at()->set_seconds(1'790'000'000);
  computed.mutable_accepted_at()->set_nanos(123'456'789);
  computed.mutable_computed_at()->set_seconds(1'790'000'001);
  computed.mutable_computed_at()->set_nanos(987'654'321);

  auto* request = computed.mutable_request();
  request->set_mass_kg(2.5);
  request->mutable_position()->set_x_m(-10.25);
  request->mutable_position()->set_y_m(20.5);
  request->mutable_position()->set_z_m(3.75);
  request->set_azimuth_deg(45.0);
  request->set_elevation_deg(60.0);
  request->set_force_n(150.0);
  request->set_burn_duration_s(0.5);

  auto* config = computed.mutable_config();
  config->set_propagation_time_s(120.0);
  config->set_sample_step_s(0.01);
  config->set_gravity_mps2(9.80665);
  config->set_config_version(7);

  computed.set_end_reason(TrajectoryComputed::END_REASON_GROUND);
  computed.set_flight_time_s(12.34);
  computed.set_max_height_m(98.7);
  computed.set_range_m(321.0);

  for (int i = 0; i < 3; ++i) {
    auto* sample = computed.add_samples();
    sample->set_seq(static_cast<unsigned>(i));
    sample->set_t_s(0.25 * i);
    sample->set_x_m(1.0 + i);
    sample->set_y_m(2.0 + i);
    sample->set_z_m(3.0 + i);
    sample->set_vx_mps(4.0 + i);
    sample->set_vy_mps(5.0 + i);
    sample->set_vz_mps(6.0 - i);
    sample->set_phase(i == 0 ? Sample::PHASE_BURN : Sample::PHASE_BALLISTIC);
  }
  return computed;
}

TEST(ToRos, KeepsTheIdentityAndTheTimestamps) {
  const RosTrajectory out = ros2_publisher::to_ros(full_trajectory());

  EXPECT_EQ(out.launch_id, "0f8fad5b-d9cb-469f-a165-70867728950e");
  EXPECT_EQ(out.header.frame_id, "world");
  EXPECT_EQ(out.header.stamp.sec, 1'790'000'001);
  EXPECT_EQ(out.header.stamp.nanosec, 987'654'321U);
  EXPECT_EQ(out.accepted_at.sec, 1'790'000'000);
  EXPECT_EQ(out.accepted_at.nanosec, 123'456'789U);
}

TEST(ToRos, KeepsTheRequest) {
  const RosTrajectory out = ros2_publisher::to_ros(full_trajectory());

  EXPECT_EQ(out.mass_kg, 2.5);
  EXPECT_EQ(out.x_m, -10.25);
  EXPECT_EQ(out.y_m, 20.5);
  EXPECT_EQ(out.z_m, 3.75);
  EXPECT_EQ(out.azimuth_deg, 45.0);
  EXPECT_EQ(out.elevation_deg, 60.0);
  EXPECT_EQ(out.force_n, 150.0);
  EXPECT_EQ(out.burn_duration_s, 0.5);
}

TEST(ToRos, KeepsThePropagationConfig) {
  const RosTrajectory out = ros2_publisher::to_ros(full_trajectory());

  EXPECT_EQ(out.propagation_time_s, 120.0);
  EXPECT_EQ(out.sample_step_s, 0.01);
  EXPECT_EQ(out.gravity_mps2, 9.80665);
  EXPECT_EQ(out.config_version, 7U);
}

TEST(ToRos, KeepsTheSummary) {
  const RosTrajectory out = ros2_publisher::to_ros(full_trajectory());

  EXPECT_EQ(out.end_reason, RosTrajectory::END_REASON_GROUND);
  EXPECT_EQ(out.flight_time_s, 12.34);
  EXPECT_EQ(out.max_height_m, 98.7);
  EXPECT_EQ(out.range_m, 321.0);
}

TEST(ToRos, MapsTheTimeLimitEndReason) {
  TrajectoryComputed computed = full_trajectory();
  computed.set_end_reason(TrajectoryComputed::END_REASON_TIME_LIMIT);

  EXPECT_EQ(ros2_publisher::to_ros(computed).end_reason, RosTrajectory::END_REASON_TIME_LIMIT);
}

TEST(ToRos, MapsAnUnspecifiedEndReasonToZero) {
  TrajectoryComputed computed = full_trajectory();
  computed.set_end_reason(TrajectoryComputed::END_REASON_UNSPECIFIED);

  EXPECT_EQ(ros2_publisher::to_ros(computed).end_reason, 0U);
}

TEST(ToRos, KeepsEverySampleInOrder) {
  const RosTrajectory out = ros2_publisher::to_ros(full_trajectory());

  ASSERT_EQ(out.samples.size(), 3U);
  for (unsigned i = 0; i < 3; ++i) {
    const RosSample& sample = out.samples[i];
    const double d = static_cast<double>(i);
    SCOPED_TRACE("sample " + std::to_string(i));
    EXPECT_EQ(sample.seq, i);
    EXPECT_DOUBLE_EQ(sample.t_s, 0.25 * d);
    EXPECT_DOUBLE_EQ(sample.x_m, 1.0 + d);
    EXPECT_DOUBLE_EQ(sample.y_m, 2.0 + d);
    EXPECT_DOUBLE_EQ(sample.z_m, 3.0 + d);
    EXPECT_DOUBLE_EQ(sample.vx_mps, 4.0 + d);
    EXPECT_DOUBLE_EQ(sample.vy_mps, 5.0 + d);
    EXPECT_DOUBLE_EQ(sample.vz_mps, 6.0 - d);
  }
}

TEST(ToRos, MapsThePhases) {
  const RosTrajectory out = ros2_publisher::to_ros(full_trajectory());

  EXPECT_EQ(out.samples[0].phase, RosSample::PHASE_BURN);
  EXPECT_EQ(out.samples[1].phase, RosSample::PHASE_BALLISTIC);
  EXPECT_EQ(out.samples[2].phase, RosSample::PHASE_BALLISTIC);
}

TEST(ToRos, MapsAnUnspecifiedPhaseToZero) {
  TrajectoryComputed computed = full_trajectory();
  computed.mutable_samples(1)->set_phase(Sample::PHASE_UNSPECIFIED);

  EXPECT_EQ(ros2_publisher::to_ros(computed).samples[1].phase, 0U);
}

TEST(ToRos, KeepsTheReceivedOrderOfSamples) {
  // The order is the propagator's (by seq); the conversion never re-sorts.
  TrajectoryComputed computed = full_trajectory();
  computed.mutable_samples()->SwapElements(0, 2);

  const RosTrajectory out = ros2_publisher::to_ros(computed);
  EXPECT_EQ(out.samples[0].seq, 2U);
  EXPECT_EQ(out.samples[1].seq, 1U);
  EXPECT_EQ(out.samples[2].seq, 0U);
}

TEST(ToRos, KeepsTheLargestTrajectoryWhole) {
  TrajectoryComputed computed = full_trajectory();
  computed.clear_samples();
  constexpr unsigned kSamples = 100000;
  for (unsigned i = 0; i < kSamples; ++i) {
    auto* sample = computed.add_samples();
    sample->set_seq(i);
    sample->set_t_s(0.001 * i);
    sample->set_phase(Sample::PHASE_BALLISTIC);
  }

  const RosTrajectory out = ros2_publisher::to_ros(computed);
  ASSERT_EQ(out.samples.size(), kSamples);
  EXPECT_EQ(out.samples.front().seq, 0U);
  EXPECT_EQ(out.samples.back().seq, kSamples - 1);
  EXPECT_DOUBLE_EQ(out.samples.back().t_s, 0.001 * (kSamples - 1));
}

TEST(ToRos, ConvertsAnEmptyMessageToDefaults) {
  const RosTrajectory out = ros2_publisher::to_ros(TrajectoryComputed{});

  EXPECT_EQ(out.launch_id, "");
  EXPECT_EQ(out.header.frame_id, "world");
  EXPECT_EQ(out.header.stamp.sec, 0);
  EXPECT_EQ(out.end_reason, 0U);
  EXPECT_TRUE(out.samples.empty());
}

}  // namespace
