#include "nats_config.hpp"

#include <chrono>
#include <utility>

#include "ros2_publisher/service.hpp"

namespace ros2_publisher {

namespace {

/// How long a JetStream publish waits for the stream ack.
constexpr std::int64_t publish_wait_ms = 5'000;

std::string_view payload_of(natsMsg* message) {
  const char* data = natsMsg_GetData(message);
  const int length = natsMsg_GetDataLength(message);
  return data == nullptr || length <= 0
             ? std::string_view{}
             : std::string_view{data, static_cast<std::string_view::size_type>(length)};
}

std::string describe_config(const Ros2Config& config) {
  std::string peers;
  for (const auto& peer : config.static_peers) {
    peers += (peers.empty() ? "" : ";") + peer;
  }
  return "domain_id=" + (config.domain_id ? std::to_string(*config.domain_id) : std::string{"unset"}) +
         " static_peers=" + (peers.empty() ? std::string{"none"} : peers) +
         " trajectory_topic=" + config.trajectory_topic;
}

}  // namespace

NatsConfig::NatsConfig(natsConnection* connection, std::ostream& log, std::string instance,
                       std::filesystem::path path, const LoadedConfig& loaded, ConfigTarget& target)
    : connection_(connection),
      log_(log),
      instance_(std::move(instance)),
      path_(std::move(path)),
      in_force_(loaded.config),
      target_(target),
      file_problem_(loaded.problem) {}

NatsConfig::~NatsConfig() {
  if (subscription_ != nullptr) {
    natsSubscription_Destroy(subscription_);
  }
  if (js_ != nullptr) {
    jsCtx_Destroy(js_);
  }
}

std::string NatsConfig::problem() const {
  if (!file_problem_.empty()) {
    return file_problem_;
  }
  return publish_problem_;
}

bool NatsConfig::publish_applied(bool ok, std::string_view error) {
  const std::string bytes =
      make_config_applied(instance_, in_force_, ok, error, std::chrono::system_clock::now())
          .SerializeAsString();
  jsPubOptions options;
  jsPubOptions_Init(&options);
  options.MaxWait = publish_wait_ms;
  jsPubAck* ack = nullptr;
  jsErrCode code{};
  const natsStatus status = js_Publish(&ack, js_, std::string{config_applied_subject}.c_str(), bytes.data(),
                                       static_cast<int>(bytes.size()), &options, &code);
  jsPubAck_Destroy(ack);
  if (status != NATS_OK) {
    std::string problem = std::string{"config answer not published: "} + natsStatus_GetText(status);
    if (code != 0) {
      problem += " (jetstream error " + std::to_string(static_cast<int>(code)) + ")";
    }
    if (problem != publish_problem_) {
      log_json(log_, "error", "cannot publish the config answer",
               {{"config_version", std::to_string(in_force_.version)}, {"error", problem}});
    }
    publish_problem_ = std::move(problem);
    return false;
  }
  publish_problem_.clear();
  return true;
}

bool NatsConfig::ensure_started() {
  if (natsConnection_Status(connection_) != NATS_CONN_STATUS_CONNECTED) {
    return false;
  }
  if (js_ == nullptr && natsConnection_JetStream(&js_, connection_, nullptr) != NATS_OK) {
    js_ = nullptr;
    return false;
  }
  if (subscription_ == nullptr) {
    // Core NATS: only the sets published from now on (M6 reads the latest of
    // the stream instead). The client subscribes again after a reconnection.
    const natsStatus status =
        natsConnection_SubscribeSync(&subscription_, connection_, std::string{config_set_subject}.c_str());
    if (status != NATS_OK) {
      subscription_ = nullptr;
      log_json(log_, "error", "cannot subscribe to the config",
               {{"subject", config_set_subject}, {"error", natsStatus_GetText(status)}});
      return false;
    }
    // The subscription is on the server before the start-up answer tells
    // anyone that this instance is listening.
    natsConnection_Flush(connection_);
  }
  if (!startup_published_ && publish_applied(true, {})) {
    startup_published_ = true;
    log_json(log_, "info", "config in force",
             {{"config_version", std::to_string(in_force_.version)}, {"config", describe_config(in_force_)}});
  }
  return true;
}

void NatsConfig::poll() {
  if (!ensure_started()) {
    return;
  }
  for (;;) {
    natsMsg* message = nullptr;
    if (natsSubscription_NextMsg(&message, subscription_, 0) != NATS_OK) {
      return;  // nothing more for now
    }
    handle(message);
    natsMsg_Destroy(message);
  }
}

void NatsConfig::handle(natsMsg* message) {
  const ConfigSetResult result = handle_config_set(payload_of(message), in_force_, target_, path_);
  const ConfigDecision& decision = result.decision;
  if (decision.kind == ConfigDecision::Kind::apply) {
    file_problem_ = result.save_problem;
    if (!result.save_problem.empty()) {
      log_json(log_, "error", "cannot save the config", {{"error", result.save_problem}});
    }
    in_force_ = decision.config;
  }
  const bool ok = decision.kind != ConfigDecision::Kind::reject;
  publish_applied(ok, decision.error);
  log_json(log_, ok ? "info" : "warn", "config set",
           {{"version", std::to_string(decision.requested_version)},
            {"ok", ok ? "true" : "false"},
            {"outcome", to_string(decision.kind)},
            {"error", decision.error},
            {"config_version", std::to_string(in_force_.version)},
            {"config", describe_config(in_force_)}});
}

}  // namespace ros2_publisher
