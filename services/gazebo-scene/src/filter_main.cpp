// gazebo_scene_filter: the filter node alone. Exits 1 with the reason when
// `keep_every_n` is not an integer >= 1.
#include <cstdlib>
#include <exception>
#include <memory>
#include <rclcpp/rclcpp.hpp>
#include <stdexcept>

#include "gazebo_scene/filter_node.hpp"

int main(int argc, char** argv) {
  rclcpp::init(argc, argv);
  int status = EXIT_SUCCESS;
  try {
    rclcpp::spin(std::make_shared<gazebo_scene::FilterNode>());
  } catch (const std::invalid_argument& error) {
    RCLCPP_FATAL(rclcpp::get_logger(gazebo_scene::filter_node_name), "not starting: %s", error.what());
    status = EXIT_FAILURE;
  } catch (const std::exception& error) {
    RCLCPP_FATAL(rclcpp::get_logger(gazebo_scene::filter_node_name), "stopped: %s", error.what());
    status = EXIT_FAILURE;
  }
  rclcpp::shutdown();
  return status;
}
