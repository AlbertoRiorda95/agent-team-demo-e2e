// gazebo_scene_marker: draws the latest /gazebo_scene/path in Gazebo.
#include <cstdlib>
#include <exception>
#include <memory>
#include <rclcpp/rclcpp.hpp>

#include "gazebo_scene/path_marker.hpp"

int main(int argc, char** argv) {
  rclcpp::init(argc, argv);
  int status = EXIT_SUCCESS;
  try {
    rclcpp::spin(std::make_shared<gazebo_scene::PathMarkerNode>());
  } catch (const std::exception& error) {
    RCLCPP_FATAL(rclcpp::get_logger(gazebo_scene::marker_node_name), "stopped: %s", error.what());
    status = EXIT_FAILURE;
  }
  rclcpp::shutdown();
  return status;
}
