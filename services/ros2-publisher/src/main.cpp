// The ros2-publisher process: runs the service's entry point until SIGINT or
// SIGTERM. The ROS2 context is the service's own (ros_sink.hpp), so rclcpp
// installs no signal handler: these two stop the loop cleanly.
#include <nats/nats.h>

#include <atomic>
#include <csignal>
#include <cstdlib>
#include <iostream>

#include "ros2_publisher/service.hpp"

namespace {

// Set by the signal handler, hence global and mutable.
// NOLINTNEXTLINE(cppcoreguidelines-avoid-non-const-global-variables)
std::atomic<bool> stop_requested{false};

extern "C" void request_stop(int /*signal*/) { stop_requested.store(true); }

}  // namespace

int main() {
  static_assert(std::atomic<bool>::is_always_lock_free, "the signal handler needs a lock-free flag");
  if (std::signal(SIGINT, request_stop) == SIG_ERR || std::signal(SIGTERM, request_stop) == SIG_ERR) {
    ros2_publisher::log_json(std::cerr, "error", "cannot install the signal handlers");
    return EXIT_FAILURE;
  }

  const auto config = ros2_publisher::config_from_env();
  // The static peers in force come from the config (version 0: this value,
  // read above). rcl reads ROS_STATIC_PEERS when the config has none: unset it
  // so that a config with no peers means no peers. Single-threaded here.
  unsetenv("ROS_STATIC_PEERS");  // NOLINT(concurrency-mt-unsafe): before any thread starts

  const int code = ros2_publisher::run(config, stop_requested, std::cerr);
  nats_Close();
  return code;
}
