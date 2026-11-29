#include "ros2_publisher/pipeline.hpp"

#include <exception>
#include <utility>

#include "stamp.hpp"

namespace ros2_publisher {

namespace {

using trajectory::v1::Sample;
using trajectory::v1::ServiceStatus;
using trajectory::v1::TrajectoryComputed;

TrajectoryOutcome rejected(const TrajectoryComputed* computed, std::string reason,
                           std::chrono::system_clock::time_point now) {
  TrajectoryOutcome outcome;
  outcome.kind = TrajectoryOutcome::Kind::rejected;
  if (computed != nullptr) {
    outcome.launch_id = computed->launch_id();
    outcome.samples = computed->samples_size();
  }
  outcome.reason = std::move(reason);
  outcome.error.set_launch_id(outcome.launch_id);
  outcome.error.set_service(std::string{service_name});
  outcome.error.set_subject(std::string{trajectories_computed_subject});
  outcome.error.set_message(outcome.reason);
  stamp(outcome.error.mutable_occurred_at(), now);
  return outcome;
}

bool known_end_reason(TrajectoryComputed::EndReason reason) {
  return reason == TrajectoryComputed::END_REASON_GROUND ||
         reason == TrajectoryComputed::END_REASON_TIME_LIMIT;
}

bool known_phase(Sample::Phase phase) {
  return phase == Sample::PHASE_BURN || phase == Sample::PHASE_BALLISTIC;
}

}  // namespace

std::string_view version() noexcept { return "0.0.0"; }

std::optional<std::string> validate_trajectory(const TrajectoryComputed& computed) {
  if (computed.launch_id().empty()) {
    return "launch_id is empty";
  }
  if (!known_end_reason(computed.end_reason())) {
    return "end_reason is unspecified or unknown";
  }
  if (computed.samples_size() == 0) {
    return "samples is empty";
  }
  for (int i = 0; i < computed.samples_size(); ++i) {
    if (!known_phase(computed.samples(i).phase())) {
      return "samples[" + std::to_string(i) + "].phase is unspecified or unknown";
    }
  }
  return std::nullopt;
}

RecentLaunchIds::RecentLaunchIds(std::size_t capacity) : capacity_(capacity) {}

bool RecentLaunchIds::contains(const std::string& launch_id) const { return ids_.contains(launch_id); }

void RecentLaunchIds::add(const std::string& launch_id) {
  if (capacity_ == 0 || ids_.contains(launch_id)) {
    return;
  }
  if (order_.size() == capacity_) {
    ids_.erase(order_.front());
    order_.pop_front();
  }
  order_.push_back(launch_id);
  ids_.insert(launch_id);
}

std::string_view to_string(TrajectoryOutcome::Kind kind) noexcept {
  switch (kind) {
    case TrajectoryOutcome::Kind::published:
      return "published";
    case TrajectoryOutcome::Kind::duplicate:
      return "duplicate";
    case TrajectoryOutcome::Kind::no_network:
      return "no network";
    case TrajectoryOutcome::Kind::rejected:
      return "rejected";
    case TrajectoryOutcome::Kind::retry:
      return "retry";
  }
  return "rejected";
}

TrajectoryOutcome handle_trajectory(std::string_view payload, TrajectorySink& sink, RecentLaunchIds& recent,
                                    std::chrono::system_clock::time_point now) {
  // PERF: a 100000-sample trajectory (about 7 MB) is decoded here, then
  // copied once more into the ROS2 message by the sink.
  TrajectoryComputed computed;
  if (!computed.ParseFromArray(payload.data(), static_cast<int>(payload.size()))) {
    return rejected(nullptr, "the message is not a trajectory.v1.TrajectoryComputed", now);
  }
  if (auto reason = validate_trajectory(computed)) {
    return rejected(&computed, std::move(*reason), now);
  }

  TrajectoryOutcome outcome;
  outcome.launch_id = computed.launch_id();
  outcome.samples = computed.samples_size();
  if (!sink.network_configured()) {
    outcome.kind = TrajectoryOutcome::Kind::no_network;
    return outcome;
  }
  if (recent.contains(outcome.launch_id)) {
    outcome.kind = TrajectoryOutcome::Kind::duplicate;
    return outcome;
  }
  try {
    sink.send(computed);
  } catch (const std::exception& error) {
    outcome.kind = TrajectoryOutcome::Kind::retry;
    outcome.reason = error.what();
    return outcome;
  }
  recent.add(outcome.launch_id);
  outcome.kind = TrajectoryOutcome::Kind::published;
  return outcome;
}

std::string degraded_reason(const HealthInputs& inputs) {
  if (!inputs.nats_connected) {
    return "NATS disconnected";
  }
  if (!inputs.consumer_problem.empty()) {
    return inputs.consumer_problem;
  }
  if (!inputs.config_problem.empty()) {
    return inputs.config_problem;
  }
  if (!inputs.ros_problem.empty()) {
    return inputs.ros_problem;
  }
  if (!inputs.network_configured) {
    return "no ROS2 network configured";
  }
  return inputs.send_problem;
}

ServiceStatus make_status(std::string_view instance, std::string_view degraded_reason,
                          std::string_view ok_detail, std::uint64_t config_version,
                          std::chrono::system_clock::time_point now) {
  ServiceStatus status;
  status.set_service(std::string{service_name});
  status.set_instance(std::string{instance});
  const bool ok = degraded_reason.empty();
  status.set_state(ok ? ServiceStatus::STATE_OK : ServiceStatus::STATE_DEGRADED);
  status.set_detail(std::string{ok ? ok_detail : degraded_reason});
  status.set_version(std::string{version()});
  status.set_config_version(config_version);
  stamp(status.mutable_sent_at(), now);
  return status;
}

}  // namespace ros2_publisher
