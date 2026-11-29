// Tests of the path → Gazebo marker conversion (no Gazebo): one line strip,
// the same namespace and id for every path so it replaces the previous one.
#include "gazebo_scene/path_marker.hpp"

#include <gtest/gtest.h>

#include "gazebo_scene/filter.hpp"
#include "test_support.hpp"

TEST(ToMarker, IsALineStripThroughThePoses) {
  const auto path = gazebo_scene::to_path(test_support::trajectory(21), 10);
  const auto marker = gazebo_scene::to_marker(path);

  EXPECT_EQ(marker.ns(), "gazebo_scene");
  EXPECT_EQ(marker.id(), 1U);
  EXPECT_EQ(marker.action(), gz::msgs::Marker::ADD_MODIFY);
  EXPECT_EQ(marker.type(), gz::msgs::Marker::LINE_STRIP);
  EXPECT_EQ(marker.visibility(), gz::msgs::Marker::GUI);
  EXPECT_FALSE(marker.has_lifetime());  // until replaced
  EXPECT_FALSE(marker.has_material());  // Gazebo's default marker material
  ASSERT_EQ(marker.point_size(), 3);
  EXPECT_EQ(marker.point(0).x(), 0.0);
  EXPECT_EQ(marker.point(1).x(), 10.0);
  EXPECT_EQ(marker.point(1).y(), 20.0);
  EXPECT_EQ(marker.point(1).z(), 30.0);
  EXPECT_EQ(marker.point(2).x(), 20.0);
}

TEST(ToMarker, EveryPathHasTheSameNamespaceAndIdSoItReplacesThePrevious) {
  const auto first = gazebo_scene::to_marker(gazebo_scene::to_path(test_support::trajectory(50, "a"), 10));
  const auto second = gazebo_scene::to_marker(gazebo_scene::to_path(test_support::trajectory(5, "b"), 10));
  EXPECT_EQ(first.ns(), second.ns());
  EXPECT_EQ(first.id(), second.id());
  EXPECT_NE(first.point_size(), second.point_size());
}
