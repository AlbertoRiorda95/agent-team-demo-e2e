// The filter of gazebo-scene (docs/design/gazebo-scene.md > User flows 3,
// Data and API): which samples of a trajectory are kept, and the path made of
// them. Pure functions, no ROS2 graph: the node (filter_node.hpp) calls them.
#pragma once

#include <cstddef>
#include <nav_msgs/msg/path.hpp>
#include <optional>
#include <rclcpp/parameter_value.hpp>
#include <ros2_publisher_msgs/msg/trajectory.hpp>
#include <string>
#include <vector>

namespace gazebo_scene {

/// The default of the `keep_every_n` parameter.
inline constexpr std::size_t default_keep_every_n = 10;

/// The frame of the path: ENU, z up, as the trajectory.
inline constexpr const char* path_frame = "world";

/// The indices kept out of `count` samples: 0, n, 2n... and always the last
/// one (count - 1), in increasing order, without duplicates. Empty when
/// `count` is 0. `n` must be >= 1.
[[nodiscard]] std::vector<std::size_t> kept_indices(std::size_t count, std::size_t n);

/// Why `trajectory` cannot be shown (no samples, a position or a time that is
/// not finite, a negative time), or nothing when it can.
[[nodiscard]] std::optional<std::string> unreadable_reason(
    const ros2_publisher_msgs::msg::Trajectory& trajectory);

/// The path of the kept samples: frame `world`, the header stamp of the
/// trajectory (its computed_at), one pose per kept sample with the position
/// from `x/y/z_m`, the identity orientation and the stamp `t_s` (time since
/// the launch). `trajectory` must be readable (`unreadable_reason`).
[[nodiscard]] nav_msgs::msg::Path to_path(const ros2_publisher_msgs::msg::Trajectory& trajectory,
                                          std::size_t n);

/// `keep_every_n` from its parameter value: an integer >= 1. Throws
/// `std::invalid_argument` with the reason otherwise (another type, < 1).
[[nodiscard]] std::size_t parse_keep_every_n(const rclcpp::ParameterValue& value);

}  // namespace gazebo_scene
