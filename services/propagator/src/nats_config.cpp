#include "nats_config.hpp"

#include <chrono>
#include <optional>
#include <utility>

#include "propagator/pipeline.hpp"
#include "propagator/propagator.hpp"

namespace propagator {

namespace {

/// How long a JetStream publish waits for the stream ack.
constexpr std::int64_t publish_wait_ms = 5'000;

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

std::string_view kind_text(ConfigDecision::Kind kind) {
  switch (kind) {
    case ConfigDecision::Kind::apply:
      return "applied";
    case ConfigDecision::Kind::acknowledge:
      return "acknowledged";
    case ConfigDecision::Kind::reject:
      break;
  }
  return "rejected";
}

}  // namespace

NatsConfig::NatsConfig(natsConnection* connection, std::ostream& log, std::string instance,
                       std::filesystem::path path, const LoadedConfig& loaded)
    : connection_(connection),
      log_(log),
      instance_(std::move(instance)),
      path_(std::move(path)),
      in_force_(loaded.config),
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
  if (!stream_problem_.empty()) {
    return stream_problem_;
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
  const natsStatus status =
      js_Publish(&ack, js_, std::string{config_applied_subject}.c_str(), bytes.data(),
                 static_cast<int>(bytes.size()), &options, &code);
  jsPubAck_Destroy(ack);
  if (status != NATS_OK) {
    std::string problem = "config answer not published: " + status_text(status, code);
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

void NatsConfig::publish_error(std::string_view error) {
  const std::string bytes =
      make_config_error(error, std::chrono::system_clock::now()).SerializeAsString();
  jsPubOptions options;
  jsPubOptions_Init(&options);
  options.MaxWait = publish_wait_ms;
  jsPubAck* ack = nullptr;
  jsErrCode code{};
  const natsStatus status =
      js_Publish(&ack, js_, std::string{pipeline_errors_subject}.c_str(), bytes.data(),
                 static_cast<int>(bytes.size()), &options, &code);
  jsPubAck_Destroy(ack);
  if (status != NATS_OK) {
    log_json(log_, "error", "cannot publish the pipeline error",
             {{"subject", config_set_subject}, {"error", status_text(status, code)}});
  }
}

void NatsConfig::put_in_force(const ConfigDecision& decision) {
  if (decision.kind != ConfigDecision::Kind::apply) {
    return;
  }
  // Saved first, so that a restart finds it; in force even when the file is
  // unwritable (status degraded until a later save works).
  if (auto error = save_config_file(path_, decision.config)) {
    file_problem_ = "local file unwritable: " + *error;
    log_json(log_, "error", "cannot save the config", {{"error", file_problem_}});
  } else {
    file_problem_.clear();
  }
  in_force_ = decision.config;
}

bool NatsConfig::read_stream() {
  natsMsg* latest = nullptr;
  jsErrCode code{};
  const natsStatus status = js_GetLastMsg(&latest, js_, std::string{config_stream}.c_str(),
                                          std::string{config_set_subject}.c_str(), nullptr, &code);
  const bool none = status == NATS_NOT_FOUND && code == JSNoMessageFoundErr;
  if (status != NATS_OK && !none) {
    // The stream is missing or JetStream does not answer: no work until it is read.
    std::string problem = "config not read from the stream: " + status_text(status, code);
    if (problem != stream_problem_) {
      log_json(log_, "error", "cannot read the config from the stream",
               {{"stream", config_stream}, {"subject", config_set_subject}, {"error", problem}});
    }
    stream_problem_ = std::move(problem);
    return false;
  }
  stream_problem_.clear();

  const ConfigDecision decision = decide_startup_config(
      none ? std::nullopt : std::optional<std::string_view>{payload_of(latest)}, in_force_);
  natsMsg_Destroy(latest);
  put_in_force(decision);
  startup_ok_ = decision.kind != ConfigDecision::Kind::reject;
  startup_error_ = decision.error;
  stream_read_ = true;
  if (none) {
    log_json(log_, "info", "no config in the stream: the local file or the defaults",
             {{"stream", config_stream}, {"config_version", std::to_string(in_force_.version)}});
    return true;
  }
  log_json(log_, startup_ok_ ? "info" : "warn", "config from the stream",
           {{"version", std::to_string(decision.requested_version)},
            {"ok", startup_ok_ ? "true" : "false"},
            {"outcome", kind_text(decision.kind)},
            {"error", decision.error},
            {"config_version", std::to_string(in_force_.version)}});
  if (!startup_ok_) {
    publish_error(decision.error);
  }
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
    // Core NATS: the sets published from now on. Subscribed before the stream
    // is read, so that a set published in between is not lost (an equal
    // version is only acknowledged again). The client subscribes again after a
    // reconnection.
    const natsStatus status = natsConnection_SubscribeSync(&subscription_, connection_,
                                                           std::string{config_set_subject}.c_str());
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
  if (!stream_read_ && !read_stream()) {
    return false;
  }
  if (!startup_published_ && publish_applied(startup_ok_, startup_error_)) {
    startup_published_ = true;
    log_json(log_, "info", "config in force",
             {{"config_version", std::to_string(in_force_.version)},
              {"propagation_time_s", std::to_string(in_force_.propagation_time_s)},
              {"sample_step_s", std::to_string(in_force_.sample_step_s)}});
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
  const ConfigDecision decision = decide_config_set(payload_of(message), in_force_);
  put_in_force(decision);
  const bool ok = decision.kind != ConfigDecision::Kind::reject;
  publish_applied(ok, decision.error);
  log_json(log_, ok ? "info" : "warn", "config set",
           {{"version", std::to_string(decision.requested_version)},
            {"ok", ok ? "true" : "false"},
            {"outcome", kind_text(decision.kind)},
            {"error", decision.error},
            {"config_version", std::to_string(in_force_.version)}});
}

}  // namespace propagator
