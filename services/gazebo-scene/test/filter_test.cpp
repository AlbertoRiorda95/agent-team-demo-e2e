// Tests of the filter (docs/design/gazebo-scene.md > Acceptance criteria,
// Test seams > Node): the kept samples, the path, the parameter rules.
// Positions are copied, not computed: compared exactly.
#include "gazebo_scene/filter.hpp"

#include <gtest/gtest.h>

#include <cmath>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

#include "test_support.hpp"

namespace {

using gazebo_scene::kept_indices;
using gazebo_scene::parse_keep_every_n;
using gazebo_scene::to_path;
using gazebo_scene::unreadable_reason;
using Indices = std::vector<std::size_t>;

std::string refusal(const rclcpp::ParameterValue& value) {
  try {
    (void)parse_keep_every_n(value);
  } catch (const std::invalid_argument& error) {
    return error.what();
  }
  return "";
}

}  // namespace

TEST(KeptIndices, With10And101SamplesKeeps0To100By10) {
  EXPECT_EQ(kept_indices(101, 10), (Indices{0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100}));
}

TEST(KeptIndices, With10And105SamplesEndsWithTheLastSample) {
  EXPECT_EQ(kept_indices(105, 10), (Indices{0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 104}));
}

TEST(KeptIndices, With1KeepsEverySample) { EXPECT_EQ(kept_indices(5, 1), (Indices{0, 1, 2, 3, 4})); }

TEST(KeptIndices, FewerSamplesThanNKeepsFirstAndLast) { EXPECT_EQ(kept_indices(7, 10), (Indices{0, 6})); }

TEST(KeptIndices, ExactlyNSamplesKeepsFirstAndLast) { EXPECT_EQ(kept_indices(10, 10), (Indices{0, 9})); }

TEST(KeptIndices, OneSampleKeepsIt) { EXPECT_EQ(kept_indices(1, 10), (Indices{0})); }

TEST(KeptIndices, NoSamplesKeepsNothing) { EXPECT_TRUE(kept_indices(0, 10).empty()); }

TEST(KeptIndices, ZeroIsRefused) { EXPECT_THROW((void)kept_indices(5, 0), std::invalid_argument); }

TEST(ToPath, HasTheKeptSamplesAsPosesInFrameWorld) {
  const auto trajectory = test_support::trajectory(105);
  const auto path = to_path(trajectory, 10);

  EXPECT_EQ(path.header.frame_id, "world");
  EXPECT_EQ(path.header.stamp, trajectory.header.stamp);
  ASSERT_EQ(path.poses.size(), 12U);
  const Indices expected{0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 104};
  for (std::size_t k = 0; k < expected.size(); ++k) {
    const auto i = static_cast<double>(expected[k]);
    const auto& pose = path.poses[k];
    EXPECT_EQ(pose.header.frame_id, "world");
    EXPECT_EQ(pose.pose.position.x, i) << "pose " << k;
    EXPECT_EQ(pose.pose.position.y, 2.0 * i) << "pose " << k;
    EXPECT_EQ(pose.pose.position.z, 3.0 * i) << "pose " << k;
    EXPECT_EQ(pose.pose.orientation.x, 0.0);
    EXPECT_EQ(pose.pose.orientation.y, 0.0);
    EXPECT_EQ(pose.pose.orientation.z, 0.0);
    EXPECT_EQ(pose.pose.orientation.w, 1.0);
  }
}

TEST(ToPath, TheStampOfAPoseIsItsTimeSinceTheLaunch) {
  auto trajectory = test_support::trajectory(3);
  trajectory.samples[0].t_s = 0.0;
  trajectory.samples[1].t_s = 1.25;
  trajectory.samples[2].t_s = 2.9999999999;  // rounds up to the next second
  const auto path = to_path(trajectory, 1);

  ASSERT_EQ(path.poses.size(), 3U);
  EXPECT_EQ(path.poses[0].header.stamp.sec, 0);
  EXPECT_EQ(path.poses[0].header.stamp.nanosec, 0U);
  EXPECT_EQ(path.poses[1].header.stamp.sec, 1);
  EXPECT_EQ(path.poses[1].header.stamp.nanosec, 250'000'000U);
  EXPECT_EQ(path.poses[2].header.stamp.sec, 3);
  EXPECT_EQ(path.poses[2].header.stamp.nanosec, 0U);
}

TEST(ToPath, AOneSampleTrajectoryIsAPathOfOnePose) {
  const auto path = to_path(test_support::trajectory(1), 10);
  ASSERT_EQ(path.poses.size(), 1U);
  EXPECT_EQ(path.poses[0].pose.position.x, 0.0);
}

TEST(ToPath, DoesNotModifyTheTrajectory) {
  const auto trajectory = test_support::trajectory(25);
  const auto copy = trajectory;
  (void)to_path(trajectory, 10);
  EXPECT_EQ(trajectory, copy);
}

TEST(UnreadableReason, AValidTrajectoryIsReadable) {
  EXPECT_EQ(unreadable_reason(test_support::trajectory(3)), std::nullopt);
}

TEST(UnreadableReason, NoSamples) { EXPECT_EQ(unreadable_reason(test_support::trajectory(0)), "no samples"); }

TEST(UnreadableReason, APositionThatIsNotFinite) {
  auto trajectory = test_support::trajectory(3);
  trajectory.samples[1].z_m = std::numeric_limits<double>::quiet_NaN();
  EXPECT_EQ(unreadable_reason(trajectory), "sample 1 has a position that is not finite");
  trajectory.samples[1].z_m = 0.0;
  trajectory.samples[2].x_m = std::numeric_limits<double>::infinity();
  EXPECT_EQ(unreadable_reason(trajectory), "sample 2 has a position that is not finite");
}

TEST(UnreadableReason, ATimeThatIsNotFiniteOrNegative) {
  auto trajectory = test_support::trajectory(3);
  trajectory.samples[2].t_s = -0.5;
  EXPECT_EQ(unreadable_reason(trajectory), "sample 2 has a time that is not finite or negative");
  trajectory.samples[2].t_s = std::numeric_limits<double>::infinity();
  EXPECT_EQ(unreadable_reason(trajectory), "sample 2 has a time that is not finite or negative");
}

TEST(ParseKeepEveryN, AcceptsIntegersFrom1) {
  EXPECT_EQ(parse_keep_every_n(rclcpp::ParameterValue(std::int64_t{1})), 1U);
  EXPECT_EQ(parse_keep_every_n(rclcpp::ParameterValue(std::int64_t{10})), 10U);
  EXPECT_EQ(parse_keep_every_n(rclcpp::ParameterValue(std::int64_t{100000})), 100000U);
}

TEST(ParseKeepEveryN, RefusesZeroAndNegativesWithTheReason) {
  EXPECT_EQ(refusal(rclcpp::ParameterValue(std::int64_t{0})), "keep_every_n must be an integer >= 1, got 0");
  EXPECT_EQ(refusal(rclcpp::ParameterValue(std::int64_t{-3})),
            "keep_every_n must be an integer >= 1, got -3");
}

TEST(ParseKeepEveryN, RefusesWhatIsNotAnIntegerWithTheReason) {
  EXPECT_EQ(refusal(rclcpp::ParameterValue(2.5)),
            "keep_every_n must be an integer >= 1, got a double (2.500000)");
  EXPECT_EQ(refusal(rclcpp::ParameterValue(std::string("ten"))),
            "keep_every_n must be an integer >= 1, got a string (ten)");
  EXPECT_EQ(refusal(rclcpp::ParameterValue(true)), "keep_every_n must be an integer >= 1, got a bool (true)");
  EXPECT_EQ(refusal(rclcpp::ParameterValue()),
            "keep_every_n must be an integer >= 1, got a not set (not set)");
}
