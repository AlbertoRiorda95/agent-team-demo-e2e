#include "nats_pipeline.hpp"

#include <string_view>
#include <thread>
#include <utility>

#include "ros2_publisher/service.hpp"

namespace ros2_publisher {

namespace {

using std::chrono::milliseconds;
using std::chrono::nanoseconds;

/// The ack wait of the consumer (docs/design/ros2-publishing.md > NATS).
constexpr nanoseconds ack_wait{std::chrono::seconds{30}};
/// How long a failed send on ROS2 waits before the input is redelivered.
constexpr milliseconds nak_delay{5'000};
/// How long a JetStream publish of a `PipelineError` waits for the stream ack.
constexpr milliseconds error_publish_wait{5'000};

std::string status_text(natsStatus status, jsErrCode code) {
  std::string text = natsStatus_GetText(status);
  if (code != 0) {
    text += " (jetstream error " + std::to_string(static_cast<int>(code)) + ")";
  }
  return text;
}

std::string_view payload_of(natsMsg* message) {
  const char* data = natsMsg_GetData(message);
  const int length = natsMsg_GetDataLength(message);
  return data == nullptr || length <= 0
             ? std::string_view{}
             : std::string_view{data, static_cast<std::string_view::size_type>(length)};
}

}  // namespace

NatsPipeline::NatsPipeline(natsConnection* connection, std::ostream& log, std::string instance,
                           TrajectorySink& sink)
    : connection_(connection), log_(log), instance_(std::move(instance)), sink_(sink) {}

NatsPipeline::~NatsPipeline() {
  drop_subscription();
  if (js_ != nullptr) {
    jsCtx_Destroy(js_);
  }
}

void NatsPipeline::drop_subscription() {
  if (subscription_ != nullptr) {
    natsSubscription_Destroy(subscription_);
    subscription_ = nullptr;
  }
}

bool NatsPipeline::ensure_subscription() {
  if (subscription_ != nullptr) {
    return true;
  }
  natsStatus status = NATS_OK;
  jsErrCode code{};
  if (js_ == nullptr) {
    status = natsConnection_JetStream(&js_, connection_, nullptr);
  }

  // The durable pull consumer, shared by the replicas: creating it again with
  // the same config is a no-op on the server.
  const std::string stream{trajectories_stream};
  const std::string durable{consumer_name};
  const std::string filter{trajectories_computed_subject};
  if (status == NATS_OK) {
    jsConsumerConfig config;
    jsConsumerConfig_Init(&config);
    config.Durable = durable.c_str();
    config.FilterSubject = filter.c_str();
    config.AckPolicy = js_AckExplicit;
    config.AckWait = ack_wait.count();
    config.DeliverPolicy = js_DeliverAll;
    jsConsumerInfo* info = nullptr;
    status = js_AddConsumer(&info, js_, stream.c_str(), &config, nullptr, &code);
    jsConsumerInfo_Destroy(info);
  }
  if (status == NATS_OK) {
    jsSubOptions options;
    jsSubOptions_Init(&options);
    options.Stream = stream.c_str();
    options.Consumer = durable.c_str();
    status = js_PullSubscribe(&subscription_, js_, filter.c_str(), durable.c_str(), nullptr, &options, &code);
  }
  if (status != NATS_OK) {
    subscription_ = nullptr;
    std::string problem = "consumer missing: " + status_text(status, code);
    if (problem != consumer_problem_) {
      log_json(log_, "error", "cannot create the consumer",
               {{"stream", stream}, {"consumer", durable}, {"error", problem}});
    }
    consumer_problem_ = std::move(problem);
    return false;
  }
  if (!consumer_problem_.empty()) {
    log_json(log_, "info", "consumer ready", {{"stream", stream}, {"consumer", durable}});
  }
  consumer_problem_.clear();
  return true;
}

void NatsPipeline::poll(milliseconds wait) {
  if (natsConnection_Status(connection_) != NATS_CONN_STATUS_CONNECTED || !ensure_subscription()) {
    std::this_thread::sleep_for(wait);
    return;
  }
  natsMsgList list{};
  jsErrCode code{};
  const natsStatus status = natsSubscription_Fetch(&list, subscription_, 1, wait.count(), &code);
  if (status == NATS_TIMEOUT || status == NATS_NOT_FOUND) {
    return;  // nothing to do
  }
  if (status != NATS_OK) {
    if (natsConnection_Status(connection_) == NATS_CONN_STATUS_CONNECTED) {
      // The consumer was deleted or the server refused the pull: create it again.
      consumer_problem_ = "consumer missing: " + status_text(status, code);
      log_json(log_, "error", "cannot fetch from the consumer", {{"error", consumer_problem_}});
      drop_subscription();
    }
    std::this_thread::sleep_for(wait);
    return;
  }
  for (int i = 0; i < list.Count; ++i) {
    // NOLINTNEXTLINE(cppcoreguidelines-pro-bounds-pointer-arithmetic): the C list
    handle(list.Msgs[i]);
  }
  natsMsgList_Destroy(&list);
}

void NatsPipeline::handle(natsMsg* message) {
  const auto started = std::chrono::steady_clock::now();
  const TrajectoryOutcome outcome =
      handle_trajectory(payload_of(message), sink_, recent_, std::chrono::system_clock::now());
  const std::string duration_ms = std::to_string(
      std::chrono::duration_cast<milliseconds>(std::chrono::steady_clock::now() - started).count());
  const std::string samples = std::to_string(outcome.samples);
  const std::string_view kind = to_string(outcome.kind);

  switch (outcome.kind) {
    case TrajectoryOutcome::Kind::published:
    case TrajectoryOutcome::Kind::duplicate:
      if (outcome.kind == TrajectoryOutcome::Kind::published) {
        send_problem_.clear();
      }
      natsMsg_Ack(message, nullptr);
      log_json(log_, "info",
               outcome.kind == TrajectoryOutcome::Kind::published ? "trajectory published"
                                                                  : "trajectory already published",
               {{"launch_id", outcome.launch_id},
                {"outcome", kind},
                {"samples", samples},
                {"duration_ms", duration_ms}});
      return;

    case TrajectoryOutcome::Kind::no_network:
      // A configured state, not a fault: acked and dropped, no PipelineError.
      natsMsg_Ack(message, nullptr);
      log_json(log_, "info", "no ROS2 network: trajectory " + outcome.launch_id + " not published",
               {{"launch_id", outcome.launch_id},
                {"outcome", kind},
                {"samples", samples},
                {"duration_ms", duration_ms}});
      return;

    case TrajectoryOutcome::Kind::retry:
      send_problem_ = "ROS2 publish failed: " + outcome.reason;
      natsMsg_NakWithDelay(message, nak_delay.count(), nullptr);
      log_json(log_, "error", "cannot publish the trajectory on ROS2",
               {{"launch_id", outcome.launch_id},
                {"outcome", kind},
                {"samples", samples},
                {"error", outcome.reason},
                {"duration_ms", duration_ms}});
      return;

    case TrajectoryOutcome::Kind::rejected: {
      // Invalid input: reported on pipeline.errors and terminated, never sent on.
      const std::string bytes = outcome.error.SerializeAsString();
      jsPubOptions options;
      jsPubOptions_Init(&options);
      options.MaxWait = error_publish_wait.count();
      jsErrCode code{};
      jsPubAck* ack = nullptr;
      const natsStatus status = js_Publish(&ack, js_, std::string{pipeline_errors_subject}.c_str(),
                                           bytes.data(), static_cast<int>(bytes.size()), &options, &code);
      jsPubAck_Destroy(ack);
      natsMsg_Term(message, nullptr);
      log_json(log_, "warn", "trajectory rejected",
               {{"launch_id", outcome.launch_id},
                {"outcome", kind},
                {"samples", samples},
                {"reason", outcome.reason},
                {"duration_ms", duration_ms}});
      if (status != NATS_OK) {
        log_json(log_, "error", "cannot send the pipeline error",
                 {{"launch_id", outcome.launch_id}, {"error", status_text(status, code)}});
      }
      return;
    }
  }
}

void NatsPipeline::heartbeat(bool nats_connected, std::uint64_t config_version,
                             const std::string& config_problem) {
  const std::string reason = degraded_reason(HealthInputs{
      .nats_connected = nats_connected,
      .consumer_problem = consumer_problem_,
      .config_problem = config_problem,
      .network_configured = sink_.network_configured(),
      .ros_problem = sink_.problem(),
      .send_problem = send_problem_,
  });
  const std::string detail = reason.empty() ? sink_.describe() : std::string{};
  const std::string bytes =
      make_status(instance_, reason, detail, config_version, std::chrono::system_clock::now())
          .SerializeAsString();
  // Fire and forget: a heartbeat has no value once old (core NATS, no stream).
  natsConnection_Publish(connection_, std::string{status_subject}.c_str(), bytes.data(),
                         static_cast<int>(bytes.size()));
}

}  // namespace ros2_publisher
