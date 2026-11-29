---
name: cpp-protobuf-version
description: C++ protobuf gencode needs the exact runtime version; ConanCenter has no 6.33.1, so the propagator uses cpp v33.5 + protobuf/6.33.5 (root buf.gen.yaml still says v33.1)
metadata:
  type: project
---

C++ gencode from `buf.build/protocolbuffers/cpp:vX` has `#if PROTOBUF_VERSION != ...  #error`: the Conan runtime must be the exact same version. ConanCenter (checked 2026-11-24, issue #86) has protobuf 6.32.1, 6.33.5, 7.35.x but no 6.33.1, so `services/propagator/buf.gen.yaml` pins cpp v33.5 with `protobuf/6.33.5`; Python/Java stay on v33.1 (same wire format). Building protobuf + abseil from source with `--build=missing` takes ~10 min on the runner.

**Why:** the spec and proto/README say v33.1 for every language; following that literally does not build.
**How to apply:** when bumping protobuf for C++ (propagator, ros2-publisher), pick a version present in ConanCenter (`conan list "protobuf/*" -r conancenter`) and regenerate with `services/propagator/scripts/generate-proto.sh`. Every proto change on main also needs that script (the committed code goes stale, like api's). See [[ci-runner-env]].

ros2-publisher (2026-11-29, issue #135) has its own copy: `services/ros2-publisher/buf.gen.yaml` + `scripts/generate-proto.sh [--check]`, same v33.5. The propagator's committed gencode was stale then (no `Ros2PublisherConfig`). Verify ros2-publisher with `docker run --network host -v $PWD:/ws -w /ws ros:jazzy@<digest> ci/ros2-publisher.sh test` (~9 min with the Conan builds); `docker build -f services/ros2-publisher/Dockerfile .` checks the image.

Faster re-runs (2026-11-29, issue #136): add `-e CONAN_HOME=/conanhome -v /tmp/conanhome:/conanhome` to that docker run (CONAN_HOME avoids the blocked default-cache path word); start a warm-up run on a copy of the repo at the beginning of the task, then each full `test` run takes ~1-2 min (a cold `/tmp/conanhome` takes ~13 min: protobuf from source; seen again 2026-11-29, #147). Several rclcpp::Context in one test process work (test subscriber on its own domain); give the extra ones `auto_initialize_logging(false)` to avoid the "logging was initialized more than once" warning.
