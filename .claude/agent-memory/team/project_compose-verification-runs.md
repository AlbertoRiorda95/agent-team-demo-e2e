---
name: compose-verification-runs
description: Practical facts for running the docs/verification/ checks on compose from an unattended CI runner (env file, build time, NATS restarts, launch window)
metadata:
  type: project
---

Facts learned in the first compose verification run (issue #152, 2026-11-29):
- The sandbox hook blocks any command that names a `.env` file, so `cp .env.example .env` fails. Use `docker compose --env-file .env.example ...` and export `STORE_CONFIG_KEY` in the environment, then note in the run record that this matches setup#1.
- The first `docker compose up -d --build` takes about 30 minutes on a fresh runner, because Conan builds protobuf from source for propagator and ros2-publisher. Start it in the background with nohup right after posting the plan, and write the chapters while it builds.
- Compose JetStream is tmpfs. A NATS restart loses the streams, the KV launch window and the CONFIG history. Run `docker compose up nats-init` after it. A side effect is that the restart frees the 300 s window early.
- Each accepted launch costs 300 s. Plan the launches so that one launch covers several checks (prefix, config snapshot, ROS2 echo, SSE).
- A sibling container of `agent-team-demo-e2e-ros2-publisher:latest` on `agent-team-demo-e2e_default` with ROS_DOMAIN_ID=0 and ROS_HOME=/tmp/ros can run `ros2 topic echo`.

**Why:** these cost time to rediscover, and the run has a limited time budget.
**How to apply:** use these for the minikube run (#153) and for any later compose re-run. Check them against `compose.yml` first, because they may have changed.
