// Unit tests of the config use case (config.hpp): the validation limits, the
// version rule, the version-0 defaults, the local file load/save and the
// order of an apply, with a fake ROS2 side (no NATS, no ROS2).
#include "ros2_publisher/config.hpp"

#include <gtest/gtest.h>
#include <unistd.h>

#include <chrono>
#include <filesystem>
#include <fstream>
#include <optional>
#include <string>
#include <vector>

namespace {

using ros2_publisher::ConfigDecision;
using ros2_publisher::LoadedConfig;
using ros2_publisher::Ros2Config;
using trajectory::v1::ConfigSet;

// A fresh folder per test, removed at the end.
class TempFolder {
 public:
  TempFolder() {
    const auto* info = ::testing::UnitTest::GetInstance()->current_test_info();
    path_ = std::filesystem::temp_directory_path() /
            ("ros2-publisher-config-test-" + std::to_string(::getpid()) + "-" + info->name());
    std::filesystem::remove_all(path_);
    std::filesystem::create_directories(path_);
  }
  ~TempFolder() {
    std::error_code ignored;
    std::filesystem::permissions(path_, std::filesystem::perms::owner_all, ignored);
    std::filesystem::remove_all(path_, ignored);
  }
  TempFolder(const TempFolder&) = delete;
  TempFolder& operator=(const TempFolder&) = delete;
  TempFolder(TempFolder&&) = delete;
  TempFolder& operator=(TempFolder&&) = delete;

  [[nodiscard]] const std::filesystem::path& path() const { return path_; }

 private:
  std::filesystem::path path_;
};

void write_file(const std::filesystem::path& path, const std::string& text) {
  std::ofstream out(path, std::ios::binary);
  out << text;
}

std::string read_file(const std::filesystem::path& path) {
  std::ifstream in(path, std::ios::binary);
  return {std::istreambuf_iterator<char>{in}, std::istreambuf_iterator<char>{}};
}

ConfigSet valid_set(std::uint64_t version) {
  ConfigSet set;
  set.set_service("ros2-publisher");
  set.set_config_version(version);
  auto* values = set.mutable_ros2_publisher();
  values->set_domain_id(42);
  values->add_static_peers("10.0.0.2");
  values->set_trajectory_topic("/demo/trajectory");
  return set;
}

ConfigDecision decide(const ConfigSet& set, const Ros2Config& in_force) {
  return ros2_publisher::decide_config_set(set.SerializeAsString(), in_force);
}

Ros2Config in_force_at(std::uint64_t version) {
  return Ros2Config{
      .version = version, .domain_id = 7, .static_peers = {}, .trajectory_topic = "/trajectory"};
}

// A fake ROS2 side: records the configs, refuses them with `refusal` when set.
class FakeTarget final : public ros2_publisher::ConfigTarget {
 public:
  std::optional<std::string> apply(const Ros2Config& config) override {
    applied.push_back(config);
    return refusal;
  }
  std::vector<Ros2Config> applied;
  std::optional<std::string> refusal;
};

}  // namespace

// --- the limits -------------------------------------------------------------

TEST(ConfigValues, AcceptTheLimits) {
  const std::vector<std::string> eight(8, "peer-host");
  const std::string topic_128 = "/" + std::string(127, 'a');
  ASSERT_EQ(topic_128.size(), 128U);
  EXPECT_EQ(ros2_publisher::validate_config_values(0, {}, "/trajectory"), std::nullopt);
  EXPECT_EQ(ros2_publisher::validate_config_values(232, eight, topic_128), std::nullopt);
  EXPECT_EQ(ros2_publisher::validate_config_values(std::nullopt, {}, "/a/b_c/d9"), std::nullopt);
}

TEST(ConfigValues, RefuseJustOutsideTheLimits) {
  EXPECT_EQ(ros2_publisher::validate_config_values(233, {}, "/trajectory"),
            "domain_id must be unset or in [0, 232]");
  EXPECT_EQ(ros2_publisher::validate_config_values(0, std::vector<std::string>(9, "h"), "/trajectory"),
            "static_peers must have at most 8 entries");
  EXPECT_EQ(ros2_publisher::validate_config_values(0, {"ok", "bad_host"}, "/trajectory"),
            "static_peers[1] must be a hostname or an IPv4 address");
  const std::string topic_129 = "/" + std::string(128, 'a');
  EXPECT_NE(ros2_publisher::validate_config_values(0, {}, topic_129), std::nullopt);
}

TEST(TrajectoryTopic, AcceptsAbsoluteLowercaseNames) {
  for (const char* topic : {"/trajectory", "/a", "/a/b", "/a_b/c9_d", "/demo/trajectory_2"}) {
    EXPECT_TRUE(ros2_publisher::is_trajectory_topic(topic)) << topic;
  }
}

TEST(TrajectoryTopic, RefusesRelativeDoubleUnderscoreAndOtherShapes) {
  for (const char* topic : {"", "trajectory", "relative/topic", "/", "/a/", "//a", "/a__b", "/a/__b", "/9a",
                            "/_a", "/A", "/a-b", "/a.b", "/a b", "~/a"}) {
    EXPECT_FALSE(ros2_publisher::is_trajectory_topic(topic)) << topic;
  }
}

TEST(StaticPeer, AcceptsHostnamesAndIpv4) {
  const std::string label(63, 'a');
  for (const std::string& peer : {std::string{"localhost"}, std::string{"ros2-gazebo"},
                                  std::string{"a.b.example"}, std::string{"Host-1"}, std::string{"10.0.0.2"},
                                  std::string{"255.255.255.255"}, std::string{"0.0.0.0"}, label}) {
    EXPECT_TRUE(ros2_publisher::is_host_or_ipv4(peer)) << peer;
  }
  // 253 characters, the longest hostname
  const std::string longest = label + "." + label + "." + label + "." + std::string(61, 'b');
  ASSERT_EQ(longest.size(), 253U);
  EXPECT_TRUE(ros2_publisher::is_host_or_ipv4(longest));
}

TEST(StaticPeer, RefusesWhatIsNeitherAHostnameNorAnIpv4) {
  const std::string label(63, 'a');
  const std::string too_long = label + "." + label + "." + label + "." + std::string(62, 'b');
  for (const std::string& peer :
       {std::string{}, std::string{"256.0.0.1"}, std::string{"10.0.0"}, std::string{"10.0.0.1.2"},
        std::string{"01.2.3.4"}, std::string{"1..2.3"}, std::string{"-host"}, std::string{"host-"},
        std::string{"a..b"}, std::string{"a.b."}, std::string{"under_score"}, std::string{"host:7400"},
        std::string(64, 'a'), too_long}) {
    EXPECT_FALSE(ros2_publisher::is_host_or_ipv4(peer)) << peer;
  }
}

// --- the version rule -------------------------------------------------------

TEST(DecideConfigSet, AHigherVersionIsApplied) {
  const auto decision = decide(valid_set(5), in_force_at(4));
  ASSERT_EQ(decision.kind, ConfigDecision::Kind::apply) << decision.error;
  EXPECT_EQ(decision.config.version, 5U);
  EXPECT_EQ(decision.config.domain_id, 42U);
  EXPECT_EQ(decision.config.static_peers, std::vector<std::string>{"10.0.0.2"});
  EXPECT_EQ(decision.config.trajectory_topic, "/demo/trajectory");
}

TEST(DecideConfigSet, TheVersionInForceIsAcknowledgedWithNoChange) {
  const auto in_force = in_force_at(5);
  const auto decision = decide(valid_set(5), in_force);
  EXPECT_EQ(decision.kind, ConfigDecision::Kind::acknowledge);
  EXPECT_EQ(decision.config, in_force);
  EXPECT_EQ(decision.error, "");
}

TEST(DecideConfigSet, ALowerVersionIsStale) {
  const auto in_force = in_force_at(5);
  const auto decision = decide(valid_set(4), in_force);
  EXPECT_EQ(decision.kind, ConfigDecision::Kind::reject);
  EXPECT_EQ(decision.error, "stale version");
  EXPECT_EQ(decision.config, in_force);
  EXPECT_EQ(decision.requested_version, 4U);
}

TEST(DecideConfigSet, AnUnsetDomainIdIsNoNetworkAndZeroIsADomain) {
  ConfigSet set = valid_set(1);
  set.mutable_ros2_publisher()->clear_domain_id();
  auto decision = decide(set, Ros2Config{});
  ASSERT_EQ(decision.kind, ConfigDecision::Kind::apply);
  EXPECT_FALSE(decision.config.network_configured());

  set.mutable_ros2_publisher()->set_domain_id(0);
  decision = decide(set, Ros2Config{});
  ASSERT_EQ(decision.kind, ConfigDecision::Kind::apply);
  EXPECT_EQ(decision.config.domain_id, 0U);
}

TEST(DecideConfigSet, InvalidSetsAreRejectedWithTheConfigInForce) {
  const auto in_force = in_force_at(1);
  struct Case {
    const char* name;
    ConfigSet set;
    const char* error;
  };
  std::vector<Case> cases;
  {
    ConfigSet set = valid_set(2);
    set.set_service("propagator");
    cases.push_back({"service", set, "service must be \"ros2-publisher\""});
  }
  {
    ConfigSet set = valid_set(2);
    set.mutable_propagator()->set_sample_step_s(0.01);
    cases.push_back({"payload", set, "the ros2_publisher payload is missing"});
  }
  {
    ConfigSet set = valid_set(2);
    set.mutable_ros2_publisher()->set_domain_id(233);
    cases.push_back({"domain", set, "domain_id must be unset or in [0, 232]"});
  }
  {
    ConfigSet set = valid_set(2);
    set.mutable_ros2_publisher()->set_trajectory_topic("relative");
    cases.push_back({"relative topic", set, nullptr});
  }
  {
    ConfigSet set = valid_set(2);
    set.mutable_ros2_publisher()->set_trajectory_topic("/a__b");
    cases.push_back({"__ topic", set, nullptr});
  }
  for (const auto& c : cases) {
    const auto decision = decide(c.set, in_force);
    EXPECT_EQ(decision.kind, ConfigDecision::Kind::reject) << c.name;
    EXPECT_EQ(decision.config, in_force) << c.name;
    if (c.error != nullptr) {
      EXPECT_EQ(decision.error, c.error) << c.name;
    } else {
      EXPECT_NE(decision.error.find("trajectory_topic"), std::string::npos)
          << c.name << ": " << decision.error;
    }
  }
}

TEST(DecideConfigSet, BytesThatDoNotDecodeAreRejected) {
  const auto decision = ros2_publisher::decide_config_set(std::string("\xff\xff\xff", 3), in_force_at(1));
  EXPECT_EQ(decision.kind, ConfigDecision::Kind::reject);
  EXPECT_EQ(decision.error, "the message is not a trajectory.v1.ConfigSet");
  EXPECT_EQ(decision.requested_version, 0U);
}

TEST(MakeConfigApplied, CarriesTheConfigInForce) {
  const Ros2Config in_force{
      .version = 3, .domain_id = 0, .static_peers = {"a", "b"}, .trajectory_topic = "/t"};
  const auto applied = ros2_publisher::make_config_applied("pod-1", in_force, false, "stale version", {});
  EXPECT_EQ(applied.service(), "ros2-publisher");
  EXPECT_EQ(applied.instance(), "pod-1");
  EXPECT_EQ(applied.config_version(), 3U);
  EXPECT_FALSE(applied.ok());
  EXPECT_EQ(applied.error(), "stale version");
  EXPECT_TRUE(applied.has_applied_at());
  ASSERT_TRUE(applied.has_ros2_publisher());
  EXPECT_TRUE(applied.ros2_publisher().has_domain_id());
  EXPECT_EQ(applied.ros2_publisher().domain_id(), 0U);
  ASSERT_EQ(applied.ros2_publisher().static_peers_size(), 2);
  EXPECT_EQ(applied.ros2_publisher().static_peers(1), "b");
  EXPECT_EQ(applied.ros2_publisher().trajectory_topic(), "/t");

  const auto no_network = ros2_publisher::make_config_applied("pod-1", Ros2Config{}, true, "", {});
  EXPECT_FALSE(no_network.ros2_publisher().has_domain_id());
  EXPECT_EQ(no_network.ros2_publisher().trajectory_topic(), "/trajectory");
}

TEST(MakeConfigError, IsAPipelineErrorOfTheConfigSubjectWithNoLaunch) {
  const std::chrono::system_clock::time_point at{std::chrono::seconds{1'700'000'000}};
  const auto error = ros2_publisher::make_config_error("trajectory_topic is not an absolute ROS2 name", at);
  EXPECT_EQ(error.service(), "ros2-publisher");
  EXPECT_EQ(error.subject(), "config.ros2-publisher.set");
  EXPECT_EQ(error.launch_id(), "");
  EXPECT_EQ(error.message(), "trajectory_topic is not an absolute ROS2 name");
  EXPECT_EQ(error.occurred_at().seconds(), 1'700'000'000);
}

// --- the version-0 defaults -------------------------------------------------

TEST(DefaultsFromEnv, NothingSetIsNoNetworkOnTheDefaultTopic) {
  const auto loaded = ros2_publisher::defaults_from_env({});
  EXPECT_EQ(loaded.config, Ros2Config{});
  EXPECT_EQ(loaded.problem, "");
}

TEST(DefaultsFromEnv, ReadsTheDomainAndThePeers) {
  const auto loaded =
      ros2_publisher::defaults_from_env({.domain_id = "7", .static_peers = "10.0.0.2;gazebo;"});
  EXPECT_EQ(loaded.problem, "");
  EXPECT_EQ(loaded.config.version, 0U);
  EXPECT_EQ(loaded.config.domain_id, 7U);
  EXPECT_EQ(loaded.config.static_peers, (std::vector<std::string>{"10.0.0.2", "gazebo"}));
}

TEST(DefaultsFromEnv, InvalidValuesAreNotUsedAndAreAProblem) {
  const auto loaded = ros2_publisher::defaults_from_env({.domain_id = "233", .static_peers = "bad_peer"});
  EXPECT_FALSE(loaded.config.network_configured());
  EXPECT_TRUE(loaded.config.static_peers.empty());
  EXPECT_EQ(loaded.problem,
            "ROS2 context failed to start: ROS_DOMAIN_ID \"233\" is not a domain id (0-232); "
            "ROS_STATIC_PEERS \"bad_peer\": static_peers[0] must be a hostname or an IPv4 address");
}

// --- the local file ---------------------------------------------------------

TEST(ConfigFile, NoFileGivesTheDefaults) {
  const TempFolder folder;
  const LoadedConfig defaults{.config = in_force_at(0), .problem = ""};
  const auto loaded = ros2_publisher::load_config_file(folder.path() / "config.json", defaults);
  EXPECT_EQ(loaded.config, defaults.config);
  EXPECT_EQ(loaded.problem, "");
}

TEST(ConfigFile, SaveThenLoadGivesTheSameConfig) {
  const TempFolder folder;
  const auto path = folder.path() / "sub" / "config.json";  // the folder is created
  const Ros2Config config{
      .version = 9, .domain_id = 0, .static_peers = {"10.0.0.2", "gazebo"}, .trajectory_topic = "/x/y"};
  ASSERT_EQ(ros2_publisher::save_config_file(path, config), std::nullopt);
  const auto loaded = ros2_publisher::load_config_file(path, {});
  EXPECT_EQ(loaded.problem, "");
  EXPECT_EQ(loaded.config, config);

  const Ros2Config no_network{
      .version = 10, .domain_id = std::nullopt, .static_peers = {}, .trajectory_topic = "/t"};
  ASSERT_EQ(ros2_publisher::save_config_file(path, no_network), std::nullopt);
  EXPECT_EQ(read_file(path),
            "{\"config_version\":10,\"domain_id\":null,\"static_peers\":[],\"trajectory_topic\":\"/t\"}\n");
  EXPECT_EQ(ros2_publisher::load_config_file(path, {}).config, no_network);
}

TEST(ConfigFile, TheSaveIsAtomicNoTemporaryFileIsLeft) {
  const TempFolder folder;
  const auto path = folder.path() / "config.json";
  write_file(path, "old content");
  ASSERT_EQ(ros2_publisher::save_config_file(path, in_force_at(2)), std::nullopt);
  std::vector<std::string> names;
  for (const auto& entry : std::filesystem::directory_iterator(folder.path())) {
    names.push_back(entry.path().filename().string());
  }
  EXPECT_EQ(names, std::vector<std::string>{"config.json"});
  EXPECT_EQ(ros2_publisher::load_config_file(path, {}).config, in_force_at(2));
}

TEST(ConfigFile, AnUnwritableFolderIsAnErrorAndTheOldFileStays) {
  if (::geteuid() == 0) {
    GTEST_SKIP() << "root ignores the folder permissions";
  }
  const TempFolder folder;
  const auto path = folder.path() / "config.json";
  ASSERT_EQ(ros2_publisher::save_config_file(path, in_force_at(1)), std::nullopt);
  std::filesystem::permissions(folder.path(),
                               std::filesystem::perms::owner_read | std::filesystem::perms::owner_exec);
  const auto error = ros2_publisher::save_config_file(path, in_force_at(2));
  std::filesystem::permissions(folder.path(), std::filesystem::perms::owner_all);
  ASSERT_TRUE(error.has_value());
  EXPECT_NE(error->find("cannot write"), std::string::npos) << *error;
  EXPECT_EQ(ros2_publisher::load_config_file(path, {}).config, in_force_at(1));
}

TEST(ConfigFile, ACorruptFileGivesTheDefaultsAndAProblem) {
  const TempFolder folder;
  const auto path = folder.path() / "config.json";
  const LoadedConfig defaults{.config = in_force_at(0), .problem = ""};
  struct Case {
    const char* text;
    const char* problem;
  };
  for (const Case& c : {
           Case{"{not json", "is not a JSON object"},
           Case{"[1, 2]", "is not a JSON object"},
           Case{R"({"domain_id":1,"static_peers":[],"trajectory_topic":"/t"})",
                "has no unsigned integer config_version"},
           Case{R"({"config_version":-1,"domain_id":1,"static_peers":[],"trajectory_topic":"/t"})",
                "has no unsigned integer config_version"},
           Case{R"({"config_version":1,"static_peers":[],"trajectory_topic":"/t"})",
                "has no domain_id (an unsigned integer or null)"},
           Case{R"({"config_version":1,"domain_id":"1","static_peers":[],"trajectory_topic":"/t"})",
                "has no domain_id (an unsigned integer or null)"},
           Case{R"({"config_version":1,"domain_id":1,"static_peers":"a","trajectory_topic":"/t"})",
                "has no static_peers array"},
           Case{R"({"config_version":1,"domain_id":1,"static_peers":[1],"trajectory_topic":"/t"})",
                "has a static_peers entry that is not a string"},
           Case{R"({"config_version":1,"domain_id":1,"static_peers":[]})", "has no string trajectory_topic"},
           Case{R"({"config_version":1,"domain_id":233,"static_peers":[],"trajectory_topic":"/t"})",
                "is invalid: domain_id must be unset or in [0, 232]"},
       }) {
    write_file(path, c.text);
    const auto loaded = ros2_publisher::load_config_file(path, defaults);
    EXPECT_EQ(loaded.config, defaults.config) << c.text;
    EXPECT_EQ(loaded.problem, "config file " + path.string() + " " + c.problem) << c.text;
  }
}

TEST(ConfigFile, AFolderInsteadOfAFileIsAProblem) {
  const TempFolder folder;
  const auto loaded = ros2_publisher::load_config_file(folder.path(), {});
  EXPECT_EQ(loaded.config, Ros2Config{});
  EXPECT_NE(loaded.problem.find("is not a regular file"), std::string::npos) << loaded.problem;
}

// --- the order of an apply --------------------------------------------------

TEST(HandleConfigSet, AppliesOnTheRos2SideThenSaves) {
  const TempFolder folder;
  const auto path = folder.path() / "config.json";
  FakeTarget target;
  const auto result =
      ros2_publisher::handle_config_set(valid_set(2).SerializeAsString(), in_force_at(1), target, path);
  ASSERT_EQ(result.decision.kind, ConfigDecision::Kind::apply) << result.decision.error;
  EXPECT_EQ(result.save_problem, "");
  ASSERT_EQ(target.applied.size(), 1U);
  EXPECT_EQ(target.applied.front(), result.decision.config);
  EXPECT_EQ(ros2_publisher::load_config_file(path, {}).config, result.decision.config);
}

TEST(HandleConfigSet, ARefusalOfTheRos2SideIsARejectAndNothingIsSaved) {
  const TempFolder folder;
  const auto path = folder.path() / "config.json";
  FakeTarget target;
  target.refusal = "ROS2 context failed to start: rmw error";
  const auto in_force = in_force_at(1);
  const auto result =
      ros2_publisher::handle_config_set(valid_set(2).SerializeAsString(), in_force, target, path);
  EXPECT_EQ(result.decision.kind, ConfigDecision::Kind::reject);
  EXPECT_EQ(result.decision.error, "ROS2 context failed to start: rmw error");
  EXPECT_EQ(result.decision.config, in_force);
  EXPECT_EQ(result.decision.requested_version, 2U);
  EXPECT_FALSE(std::filesystem::exists(path));
}

TEST(HandleConfigSet, AnUnwritableFileStillPutsTheConfigInForce) {
  const TempFolder folder;
  // a folder where the file should be: the rename fails
  const auto path = folder.path() / "config.json";
  std::filesystem::create_directories(path / "child");
  FakeTarget target;
  const auto result =
      ros2_publisher::handle_config_set(valid_set(2).SerializeAsString(), in_force_at(1), target, path);
  EXPECT_EQ(result.decision.kind, ConfigDecision::Kind::apply);
  EXPECT_EQ(result.decision.config.version, 2U);
  EXPECT_EQ(result.save_problem.rfind("local file unwritable: ", 0), 0U) << result.save_problem;
}

TEST(HandleConfigSet, AcknowledgeAndRejectDoNotTouchTheRos2SideOrTheFile) {
  const TempFolder folder;
  const auto path = folder.path() / "config.json";
  FakeTarget target;
  auto result =
      ros2_publisher::handle_config_set(valid_set(1).SerializeAsString(), in_force_at(1), target, path);
  EXPECT_EQ(result.decision.kind, ConfigDecision::Kind::acknowledge);
  result = ros2_publisher::handle_config_set(valid_set(0).SerializeAsString(), in_force_at(1), target, path);
  EXPECT_EQ(result.decision.kind, ConfigDecision::Kind::reject);
  EXPECT_TRUE(target.applied.empty());
  EXPECT_FALSE(std::filesystem::exists(path));
}
