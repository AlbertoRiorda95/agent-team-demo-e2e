// Integration tests of the ros2-publisher pipeline against a real NATS with
// JetStream and the streams of proto/nats/streams/ applied, and real ROS2 in
// this process (docs/design/ros2-publishing.md > Test seams, "Integration").
// The server comes from `NATS_TEST_URL` (the CI `ros2-publisher` job runs
// ci/nats-test.sh; locally `ci/nats-test.sh up`); without it the tests are
// skipped. The ROS2 test subscriber is on an isolated domain id.
//
// Each test runs `ros2_publisher::run` in a thread, like the process does,
// and talks to it only through NATS and ROS2.
#include <gtest/gtest.h>
#include <nats/nats.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <memory>
#include <optional>
#include <random>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#include "ros2_publisher/service.hpp"
#include "test_support.hpp"
#include "trajectory/v1/service.pb.h"
#include "trajectory/v1/trajectory.pb.h"

namespace {

using std::chrono::milliseconds;
using std::chrono::steady_clock;
using trajectory::v1::PipelineError;
using trajectory::v1::ServiceStatus;
using trajectory::v1::TrajectoryComputed;
using namespace std::chrono_literals;

std::string test_url() {
  // NOLINTNEXTLINE(concurrency-mt-unsafe): read before any thread starts
  const char* url = std::getenv("NATS_TEST_URL");
  return url == nullptr ? std::string{} : std::string{url};
}

std::string random_launch_id() {
  std::random_device device;
  std::mt19937_64 random(device());
  std::uniform_int_distribution<std::uint64_t> any;
  std::ostringstream id;
  id << "it-" << std::hex << any(random) << any(random);
  return id.str();
}

struct ConnectionDeleter {
  void operator()(natsConnection* c) const { natsConnection_Destroy(c); }
};
struct ContextDeleter {
  void operator()(jsCtx* js) const { jsCtx_Destroy(js); }
};
struct SubscriptionDeleter {
  void operator()(natsSubscription* s) const { natsSubscription_Destroy(s); }
};
struct MessageDeleter {
  void operator()(natsMsg* m) const { natsMsg_Destroy(m); }
};
using Subscription = std::unique_ptr<natsSubscription, SubscriptionDeleter>;
using Message = std::unique_ptr<natsMsg, MessageDeleter>;

std::string payload_of(natsMsg* message) {
  return {natsMsg_GetData(message),
          static_cast<std::string::size_type>(std::max(0, natsMsg_GetDataLength(message)))};
}

ros2_publisher::NetworkConfig on_domain(std::size_t domain) {
  return {.domain_id = std::to_string(domain), .static_peers = std::nullopt};
}

// The service under test, running in its own thread until stopped. Its log
// is read only once it is stopped (no concurrent access to the stream).
class RunningService {
 public:
  RunningService(const std::string& url, ros2_publisher::NetworkConfig network)
      : thread_([this, url, network = std::move(network)] {
          code_ =
              ros2_publisher::run(ros2_publisher::Config{.nats_url = url, .network = network}, stop_, log_);
        }) {}
  ~RunningService() { stop(); }
  RunningService(const RunningService&) = delete;
  RunningService& operator=(const RunningService&) = delete;
  RunningService(RunningService&&) = delete;
  RunningService& operator=(RunningService&&) = delete;

  // Stops the service and returns its log.
  std::string stop() {
    stop_.store(true);
    if (thread_.joinable()) {
      thread_.join();
    }
    return log_.str();
  }
  [[nodiscard]] int code() const { return code_; }

 private:
  std::atomic<bool> stop_{false};
  std::ostringstream log_;
  int code_ = -1;
  std::thread thread_;
};

std::size_t count_of(const std::string& text, const std::string& part) {
  std::size_t count = 0;
  for (auto at = text.find(part); at != std::string::npos; at = text.find(part, at + 1)) {
    ++count;
  }
  return count;
}

class Ros2PublisherOnNats : public ::testing::Test {
 protected:
  void SetUp() override {
    url_ = test_url();
    if (url_.empty()) {
      GTEST_SKIP() << "NATS_TEST_URL is not set (ci/nats-test.sh up)";
    }
    natsConnection* connection = nullptr;
    ASSERT_EQ(natsConnection_ConnectTo(&connection, url_.c_str()), NATS_OK) << url_;
    connection_.reset(connection);
    jsCtx* js = nullptr;
    ASSERT_EQ(natsConnection_JetStream(&js, connection_.get(), nullptr), NATS_OK);
    js_.reset(js);
  }

  Subscription subscribe(const char* subject) {
    natsSubscription* subscription = nullptr;
    EXPECT_EQ(natsConnection_SubscribeSync(&subscription, connection_.get(), subject), NATS_OK);
    EXPECT_EQ(natsConnection_Flush(connection_.get()), NATS_OK);
    return Subscription{subscription};
  }

  // Sends `bytes` on trajectories.computed as the propagator does (no msg id,
  // so the same launch can be sent twice); returns its stream sequence.
  std::uint64_t send_computed(const std::string& bytes) {
    jsPubOptions options;
    jsPubOptions_Init(&options);
    options.MaxWait = 10'000;
    jsPubAck* ack = nullptr;
    jsErrCode code{};
    EXPECT_EQ(js_Publish(&ack, js_.get(), "trajectories.computed", bytes.data(),
                         static_cast<int>(bytes.size()), &options, &code),
              NATS_OK)
        << "jetstream error " << static_cast<int>(code);
    const std::uint64_t sequence = ack == nullptr ? 0 : ack->Sequence;
    jsPubAck_Destroy(ack);
    return sequence;
  }

  std::uint64_t send_computed(const TrajectoryComputed& computed) {
    return send_computed(computed.SerializeAsString());
  }

  // The first message on `subscription` for which `matches` is true, waiting
  // up to `timeout`.
  template <typename Matches>
  Message next_matching(natsSubscription* subscription, milliseconds timeout, Matches matches) {
    const auto deadline = steady_clock::now() + timeout;
    while (steady_clock::now() < deadline) {
      natsMsg* raw = nullptr;
      const auto left = std::chrono::duration_cast<milliseconds>(deadline - steady_clock::now()).count();
      if (natsSubscription_NextMsg(&raw, subscription, std::max<std::int64_t>(left, 1)) != NATS_OK) {
        continue;
      }
      Message message{raw};
      if (matches(message.get())) {
        return message;
      }
    }
    return nullptr;
  }

  // True once the consumer `ros2-publisher` has acked (or terminated) every
  // message up to stream sequence `sequence`, within `timeout`.
  bool acked_up_to(std::uint64_t sequence, milliseconds timeout) {
    const auto deadline = steady_clock::now() + timeout;
    while (steady_clock::now() < deadline) {
      jsConsumerInfo* info = nullptr;
      if (js_GetConsumerInfo(&info, js_.get(), "TRAJECTORIES", "ros2-publisher", nullptr, nullptr) ==
          NATS_OK) {
        const bool done = info->AckFloor.Stream >= sequence && info->NumAckPending == 0;
        jsConsumerInfo_Destroy(info);
        if (done) {
          return true;
        }
      }
      std::this_thread::sleep_for(milliseconds{100});
    }
    return false;
  }

  // The next heartbeat of this host on `subscription` within `timeout`.
  std::optional<ServiceStatus> next_heartbeat(natsSubscription* subscription, milliseconds timeout) {
    const std::string instance = ros2_publisher::instance_name();
    ServiceStatus heartbeat;
    const Message message = next_matching(subscription, timeout, [&](natsMsg* m) {
      return heartbeat.ParseFromString(payload_of(m)) && heartbeat.instance() == instance;
    });
    if (message == nullptr) {
      return std::nullopt;
    }
    return heartbeat;
  }

  std::string url_;
  std::unique_ptr<natsConnection, ConnectionDeleter> connection_;
  std::unique_ptr<jsCtx, ContextDeleter> js_;
};

TEST_F(Ros2PublisherOnNats, ATrajectoryIsPublishedOnceOnRos2AndAcked) {
  const auto domain = test_support::isolated_domain(10);
  const std::string id = random_launch_id();
  test_support::TrajectoryProbe probe(domain, "/trajectory");
  RunningService service(url_, on_domain(domain));
  ASSERT_TRUE(probe.wait_for_publisher(10s)) << service.stop();

  const TrajectoryComputed input = test_support::valid_trajectory(id, 7);
  const std::uint64_t first = send_computed(input);
  ASSERT_GT(first, 0U);
  ASSERT_TRUE(probe.wait_for(id, 10s)) << service.stop();
  EXPECT_TRUE(acked_up_to(first, 5s)) << "the input was not acked";

  const auto received = probe.with_launch_id(id);
  ASSERT_EQ(received.size(), 1U);
  EXPECT_EQ(received.front().samples.size(), 7U);
  EXPECT_EQ(received.front().end_reason, ros2_publisher_msgs::msg::Trajectory::END_REASON_GROUND);

  // The same launch again: acked, not published a second time.
  const std::uint64_t second = send_computed(input);
  EXPECT_TRUE(acked_up_to(second, 5s)) << "the duplicate was not acked";
  std::this_thread::sleep_for(1s);
  EXPECT_EQ(probe.with_launch_id(id).size(), 1U);

  const std::string log = service.stop();
  EXPECT_EQ(service.code(), EXIT_SUCCESS);
  EXPECT_NE(log.find("\"launch_id\":\"" + id + "\",\"outcome\":\"published\",\"samples\":\"7\""),
            std::string::npos)
      << log;
  EXPECT_NE(log.find("\"launch_id\":\"" + id + "\",\"outcome\":\"duplicate\""), std::string::npos) << log;
}

TEST_F(Ros2PublisherOnNats, AnInvalidTrajectoryIsAPipelineErrorNothingOnRos2AndNotRedelivered) {
  const auto domain = test_support::isolated_domain(11);
  const std::string id = random_launch_id();
  const Subscription errors = subscribe("pipeline.errors");
  test_support::TrajectoryProbe probe(domain, "/trajectory");
  RunningService service(url_, on_domain(domain));

  TrajectoryComputed input = test_support::valid_trajectory(id);
  input.set_end_reason(TrajectoryComputed::END_REASON_UNSPECIFIED);
  const std::uint64_t sequence = send_computed(input);
  ASSERT_GT(sequence, 0U);

  PipelineError error;
  const Message message = next_matching(errors.get(), 10s, [&](natsMsg* m) {
    return error.ParseFromString(payload_of(m)) && error.launch_id() == id;
  });
  ASSERT_NE(message, nullptr) << service.stop();
  EXPECT_EQ(error.service(), "ros2-publisher");
  EXPECT_EQ(error.subject(), "trajectories.computed");
  EXPECT_EQ(error.message(), "end_reason is unspecified or unknown");
  EXPECT_TRUE(error.has_occurred_at());
  EXPECT_TRUE(acked_up_to(sequence, 5s)) << "the input was not terminated";

  // Terminated: after more than the nak delay (5 s), still handled once.
  std::this_thread::sleep_for(6s);
  EXPECT_TRUE(probe.with_launch_id(id).empty());
  const std::string log = service.stop();
  EXPECT_EQ(count_of(log, "\"launch_id\":\"" + id + "\",\"outcome\":\"rejected\""), 1U) << log;
}

TEST_F(Ros2PublisherOnNats, BytesThatDoNotDecodeAreAPipelineErrorWithNoLaunchId) {
  const Subscription errors = subscribe("pipeline.errors");
  RunningService service(url_, on_domain(test_support::isolated_domain(12)));

  const std::uint64_t sequence = send_computed(std::string("\xff\xff\xff\xff", 4));
  ASSERT_GT(sequence, 0U);
  PipelineError error;
  const Message message = next_matching(errors.get(), 10s, [&](natsMsg* m) {
    return error.ParseFromString(payload_of(m)) && error.service() == "ros2-publisher" &&
           error.message() == "the message is not a trajectory.v1.TrajectoryComputed";
  });
  ASSERT_NE(message, nullptr) << service.stop();
  EXPECT_EQ(error.launch_id(), "");
  EXPECT_TRUE(acked_up_to(sequence, 5s));
}

TEST_F(Ros2PublisherOnNats, The100000SampleTrajectoryIsReceivedWhole) {
  const auto domain = test_support::isolated_domain(13);
  const std::string id = random_launch_id();
  test_support::TrajectoryProbe probe(domain, "/trajectory");
  RunningService service(url_, on_domain(domain));
  ASSERT_TRUE(probe.wait_for_publisher(10s)) << service.stop();

  constexpr int largest = 100'000;
  const std::uint64_t sequence = send_computed(test_support::valid_trajectory(id, largest));
  ASSERT_GT(sequence, 0U);
  ASSERT_TRUE(probe.wait_for(id, 60s)) << service.stop();
  EXPECT_TRUE(acked_up_to(sequence, 10s));

  const auto received = probe.with_launch_id(id);
  ASSERT_EQ(received.size(), 1U);
  const auto& samples = received.front().samples;
  ASSERT_EQ(samples.size(), static_cast<std::size_t>(largest));
  for (std::size_t i = 0; i < samples.size(); ++i) {
    ASSERT_EQ(samples[i].seq, i) << "sample " << i;
  }
  EXPECT_EQ(samples.back().z_m, 1.0 * (largest - 1));
}

TEST_F(Ros2PublisherOnNats, WithNoDomainIdATrajectoryIsAckedAndDroppedAndTheServiceIsDegraded) {
  const std::string id = random_launch_id();
  const Subscription status = subscribe("status.ros2-publisher");
  // Where a publisher would be if a network were set: nothing must arrive.
  test_support::TrajectoryProbe probe(test_support::isolated_domain(14), "/trajectory");
  RunningService service(url_, ros2_publisher::NetworkConfig{});

  const auto heartbeat = next_heartbeat(status.get(), 10s);
  ASSERT_TRUE(heartbeat.has_value()) << service.stop();
  EXPECT_EQ(heartbeat->state(), ServiceStatus::STATE_DEGRADED);
  EXPECT_EQ(heartbeat->detail(), "no ROS2 network configured");

  const std::uint64_t sequence = send_computed(test_support::valid_trajectory(id));
  ASSERT_GT(sequence, 0U);
  EXPECT_TRUE(acked_up_to(sequence, 5s)) << "the input was not acked";
  EXPECT_FALSE(probe.wait_for(id, 1s));

  const std::string log = service.stop();
  EXPECT_EQ(service.code(), EXIT_SUCCESS);
  EXPECT_NE(log.find("no ROS2 network: trajectory " + id + " not published"), std::string::npos) << log;
  EXPECT_EQ(log.find("\"launch_id\":\"" + id + "\",\"outcome\":\"rejected\""), std::string::npos);
}

TEST_F(Ros2PublisherOnNats, TheHeartbeatComesEvery5SecondsAndReportsTheTopic) {
  const auto domain = test_support::isolated_domain(15);
  const Subscription status = subscribe("status.ros2-publisher");
  test_support::TrajectoryProbe probe(domain, "/trajectory");
  RunningService service(url_, on_domain(domain));
  ASSERT_TRUE(probe.wait_for_publisher(10s)) << service.stop();

  std::vector<steady_clock::time_point> arrivals;
  std::optional<ServiceStatus> last;
  for (int i = 0; i < 3; ++i) {
    last = next_heartbeat(status.get(), 10s);
    ASSERT_TRUE(last.has_value()) << service.stop();
    arrivals.push_back(steady_clock::now());
  }
  // 5 s +- 1 s between two heartbeats (the acceptance criterion).
  for (std::size_t i = 1; i < arrivals.size(); ++i) {
    const auto gap = std::chrono::duration_cast<milliseconds>(arrivals[i] - arrivals[i - 1]);
    EXPECT_GE(gap, 4'000ms);
    EXPECT_LE(gap, 6'000ms);
  }
  EXPECT_EQ(last->service(), "ros2-publisher");
  EXPECT_EQ(last->state(), ServiceStatus::STATE_OK);
  EXPECT_EQ(last->detail(), "publishing on /trajectory, 1 subscribers");
  EXPECT_EQ(last->config_version(), 0U);
}

// No NATS_TEST_URL needed: nothing listens on port 1.
TEST(Ros2PublisherStartUp, NatsDownIsRetriedWithoutExiting) {
  std::ostringstream log;
  std::atomic<bool> stop{false};
  int code = -1;
  std::thread thread([&] {
    code = ros2_publisher::run(ros2_publisher::Config{.nats_url = "nats://127.0.0.1:1", .network = {}}, stop,
                               log, ros2_publisher::BackoffPolicy{.initial = 50ms, .max = 100ms});
  });
  std::this_thread::sleep_for(1s);
  stop.store(true);
  thread.join();
  EXPECT_EQ(code, EXIT_SUCCESS);
  EXPECT_GE(count_of(log.str(), "cannot connect to NATS"), 2U) << log.str();
}

}  // namespace
