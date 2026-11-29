#include "ros2_publisher/to_ros.hpp"

#include <cstddef>
#include <cstdint>

namespace ros2_publisher {

namespace {

using RosTrajectory = ros2_publisher_msgs::msg::Trajectory;
using RosSample = ros2_publisher_msgs::msg::TrajectorySample;
using trajectory::v1::Sample;
using trajectory::v1::TrajectoryComputed;

std::uint8_t end_reason(TrajectoryComputed::EndReason reason) {
  switch (reason) {
    case TrajectoryComputed::END_REASON_GROUND:
      return RosTrajectory::END_REASON_GROUND;
    case TrajectoryComputed::END_REASON_TIME_LIMIT:
      return RosTrajectory::END_REASON_TIME_LIMIT;
    default:
      return 0;
  }
}

std::uint8_t phase(Sample::Phase value) {
  switch (value) {
    case Sample::PHASE_BURN:
      return RosSample::PHASE_BURN;
    case Sample::PHASE_BALLISTIC:
      return RosSample::PHASE_BALLISTIC;
    default:
      return 0;
  }
}

RosSample to_ros(const Sample& sample) {
  RosSample out;
  out.seq = sample.seq();
  out.t_s = sample.t_s();
  out.x_m = sample.x_m();
  out.y_m = sample.y_m();
  out.z_m = sample.z_m();
  out.vx_mps = sample.vx_mps();
  out.vy_mps = sample.vy_mps();
  out.vz_mps = sample.vz_mps();
  out.phase = phase(sample.phase());
  return out;
}

}  // namespace

builtin_interfaces::msg::Time to_ros(const google::protobuf::Timestamp& stamp) {
  builtin_interfaces::msg::Time out;
  // builtin_interfaces/Time holds int32 seconds: enough until 2038, as ROS2 itself.
  out.sec = static_cast<std::int32_t>(stamp.seconds());
  out.nanosec = static_cast<std::uint32_t>(stamp.nanos());
  return out;
}

RosTrajectory to_ros(const TrajectoryComputed& computed) {
  RosTrajectory out;
  out.header.stamp = to_ros(computed.computed_at());
  out.header.frame_id = kFrameId;
  out.launch_id = computed.launch_id();
  out.accepted_at = to_ros(computed.accepted_at());

  const auto& request = computed.request();
  out.mass_kg = request.mass_kg();
  out.x_m = request.position().x_m();
  out.y_m = request.position().y_m();
  out.z_m = request.position().z_m();
  out.azimuth_deg = request.azimuth_deg();
  out.elevation_deg = request.elevation_deg();
  out.force_n = request.force_n();
  out.burn_duration_s = request.burn_duration_s();

  const auto& config = computed.config();
  out.propagation_time_s = config.propagation_time_s();
  out.sample_step_s = config.sample_step_s();
  out.gravity_mps2 = config.gravity_mps2();
  out.config_version = config.config_version();

  out.end_reason = end_reason(computed.end_reason());
  out.flight_time_s = computed.flight_time_s();
  out.max_height_m = computed.max_height_m();
  out.range_m = computed.range_m();

  // PERF: up to 100000 samples (about 9 MB) copied one by one.
  out.samples.reserve(static_cast<std::size_t>(computed.samples_size()));
  for (const auto& sample : computed.samples()) {
    out.samples.push_back(to_ros(sample));
  }
  return out;
}

}  // namespace ros2_publisher
