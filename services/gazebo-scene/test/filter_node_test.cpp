// Tests of the filter node through ROS2, in this process, on an isolated
// domain id (docs/design/gazebo-scene.md > Test seams > Node): the parameter
// handling, trajectories in, paths out, and nothing published on the
// trajectory topic.
#include "gazebo_scene/filter_node.hpp"

#include <gtest/gtest.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <functional>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#include "test_support.hpp"

namespace {

using namespace std::chrono_literals;
using gazebo_scene::FilterNode;
using nav_msgs::msg::Path;
using ros2_publisher_msgs::msg::Trajectory;

/// Waits up to `timeout` for `done`, spinning `executor`.
bool spin_until(rclcpp::Executor& executor, const std::function<bool()>& done,
                std::chrono::milliseconds timeout) {
  const auto deadline = std::chrono::steady_clock::now() + timeout;
  while (std::chrono::steady_clock::now() < deadline) {
    executor.spin_some(50ms);
    if (done()) {
      return true;
    }
    std::this_thread::sleep_for(10ms);
  }
  return done();
}

std::string refusal(const rclcpp::ParameterValue& value) {
  try {
    FilterNode node(rclcpp::NodeOptions().parameter_overrides({rclcpp::Parameter("keep_every_n", value)}));
  } catch (const std::invalid_argument& error) {
    return error.what();
  }
  return "";
}

/// The filter node, a test publisher of trajectories and a test subscriber of
/// paths, with the QoS of ros2-publisher and of the scene.
class FilterNodeTest : public ::testing::Test {
 protected:
  static void SetUpTestSuite() {
    rclcpp::InitOptions options;
    // an isolated domain, not to see (or be seen by) other ROS2 processes
    options.set_domain_id(static_cast<std::size_t>(150 + (getpid() * 7) % 80));
    rclcpp::init(0, nullptr, options);
  }
  static void TearDownTestSuite() { rclcpp::shutdown(); }

  void start(std::optional<std::int64_t> keep_every_n = std::nullopt) {
    rclcpp::NodeOptions options;
    if (keep_every_n) {
      options.parameter_overrides({rclcpp::Parameter("keep_every_n", *keep_every_n)});
    }
    node_ = std::make_shared<FilterNode>(options);
    probe_ = std::make_shared<rclcpp::Node>("gazebo_scene_test_probe");
    publisher_ =
        probe_->create_publisher<Trajectory>(gazebo_scene::trajectory_topic, gazebo_scene::latest_qos());
    subscription_ = probe_->create_subscription<Path>(gazebo_scene::path_topic, gazebo_scene::latest_qos(),
                                                      [this](const Path& path) {
                                                        const std::lock_guard lock(mutex_);
                                                        paths_.push_back(path);
                                                      });
    executor_.add_node(node_);
    executor_.add_node(probe_);
    ASSERT_TRUE(spin_until(
        executor_,
        [this] {
          return publisher_->get_subscription_count() > 0 && subscription_->get_publisher_count() > 0;
        },
        10s));
  }

  void TearDown() override {
    if (node_) {
      executor_.remove_node(node_);
      executor_.remove_node(probe_);
    }
  }

  std::size_t received() {
    const std::lock_guard lock(mutex_);
    return paths_.size();
  }
  Path last() {
    const std::lock_guard lock(mutex_);
    return paths_.back();
  }

  rclcpp::executors::SingleThreadedExecutor executor_;
  std::shared_ptr<FilterNode> node_;
  rclcpp::Node::SharedPtr probe_;
  rclcpp::Publisher<Trajectory>::SharedPtr publisher_;
  rclcpp::Subscription<Path>::SharedPtr subscription_;
  std::mutex mutex_;
  std::vector<Path> paths_;
};

}  // namespace

TEST_F(FilterNodeTest, KeepEveryNDefaultsTo10) {
  start();
  EXPECT_EQ(node_->keep_every_n(), 10U);
  EXPECT_EQ(node_->get_parameter("keep_every_n").as_int(), 10);
}

TEST_F(FilterNodeTest, KeepEveryNIsReadOnly) {
  start(3);
  EXPECT_EQ(node_->keep_every_n(), 3U);
  const auto result = node_->set_parameter(rclcpp::Parameter("keep_every_n", std::int64_t{5}));
  EXPECT_FALSE(result.successful);
  EXPECT_EQ(node_->keep_every_n(), 3U);
}

TEST_F(FilterNodeTest, ABadKeepEveryNStopsTheNodeWithTheReason) {
  EXPECT_EQ(refusal(rclcpp::ParameterValue(std::int64_t{0})), "keep_every_n must be an integer >= 1, got 0");
  EXPECT_EQ(refusal(rclcpp::ParameterValue(2.5)),
            "keep_every_n must be an integer >= 1, got a double (2.500000)");
  EXPECT_EQ(refusal(rclcpp::ParameterValue(std::string("ten"))),
            "keep_every_n must be an integer >= 1, got a string (ten)");
}

TEST_F(FilterNodeTest, PublishesTheKeptSamplesAsAPath) {
  start(10);
  publisher_->publish(test_support::trajectory(105, "l-105"));
  ASSERT_TRUE(spin_until(executor_, [this] { return received() == 1; }, 10s));

  const auto path = last();
  EXPECT_EQ(path.header.frame_id, "world");
  ASSERT_EQ(path.poses.size(), 12U);
  EXPECT_EQ(path.poses.front().pose.position.x, 0.0);
  EXPECT_EQ(path.poses[10].pose.position.x, 100.0);
  EXPECT_EQ(path.poses.back().pose.position.x, 104.0);
}

TEST_F(FilterNodeTest, WithKeepEveryN1EverySampleIsKept) {
  start(1);
  publisher_->publish(test_support::trajectory(7));
  ASSERT_TRUE(spin_until(executor_, [this] { return received() == 1; }, 10s));
  EXPECT_EQ(last().poses.size(), 7U);
}

TEST_F(FilterNodeTest, AOneSampleTrajectoryIsAPathOfOnePose) {
  start();
  publisher_->publish(test_support::trajectory(1));
  ASSERT_TRUE(spin_until(executor_, [this] { return received() == 1; }, 10s));
  EXPECT_EQ(last().poses.size(), 1U);
}

TEST_F(FilterNodeTest, AnUnreadableTrajectoryIsDroppedAndThePathStays) {
  start();
  publisher_->publish(test_support::trajectory(101, "good"));
  ASSERT_TRUE(spin_until(executor_, [this] { return received() == 1; }, 10s));

  publisher_->publish(test_support::trajectory(0, "empty"));
  auto not_finite = test_support::trajectory(50, "nan");
  not_finite.samples[3].y_m = std::numeric_limits<double>::quiet_NaN();
  publisher_->publish(not_finite);
  EXPECT_FALSE(spin_until(executor_, [this] { return received() > 1; }, 1s));
  EXPECT_EQ(last().poses.size(), 11U);

  // the next good one replaces it
  publisher_->publish(test_support::trajectory(5, "next"));
  ASSERT_TRUE(spin_until(executor_, [this] { return received() == 2; }, 10s));
  EXPECT_EQ(last().poses.size(), 2U);
}

TEST_F(FilterNodeTest, ALateSubscriberGetsTheLatestPath) {
  start();
  publisher_->publish(test_support::trajectory(30));
  ASSERT_TRUE(spin_until(executor_, [this] { return received() == 1; }, 10s));

  std::optional<Path> late_path;
  const auto late = probe_->create_subscription<Path>(gazebo_scene::path_topic, gazebo_scene::latest_qos(),
                                                      [&late_path](const Path& path) { late_path = path; });
  ASSERT_TRUE(spin_until(executor_, [&late_path] { return late_path.has_value(); }, 10s));
  EXPECT_EQ(late_path->poses.size(), 4U);
}

TEST_F(FilterNodeTest, PublishesOnlyThePathTopic) {
  start();
  const auto topics = node_->get_node_graph_interface()->get_publisher_names_and_types_by_node(
      gazebo_scene::filter_node_name, "/");
  std::vector<std::string> names;
  for (const auto& [name, types] : topics) {
    names.push_back(name);
  }
  std::sort(names.begin(), names.end());
  // /rosout and /parameter_events come with every rclcpp node
  EXPECT_EQ(names, (std::vector<std::string>{"/gazebo_scene/path", "/parameter_events", "/rosout"}));
  EXPECT_EQ(topics.at("/gazebo_scene/path"), (std::vector<std::string>{"nav_msgs/msg/Path"}));
}

TEST_F(FilterNodeTest, TheIncomingTrajectoryIsNotModified) {
  start();
  const auto sent = test_support::trajectory(42);
  publisher_->publish(sent);
  ASSERT_TRUE(spin_until(executor_, [this] { return received() == 1; }, 10s));
  EXPECT_EQ(sent, test_support::trajectory(42));
}
