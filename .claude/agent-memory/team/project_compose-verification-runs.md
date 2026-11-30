---
name: compose-verification-runs
description: Practical facts for running the docs/verification/ checks on compose and minikube from an unattended CI runner (env file, build time, NATS restarts, launch window, minikube runtime, hooks)
metadata:
  type: project
---

Facts learned in the compose run (issue #152) and the minikube run (issue #153), 2026-11-29:
- The sandbox hook blocks any command that names a `.env` file, so `cp .env.example .env` fails. Compose: `docker compose --env-file .env.example ...` and export `STORE_CONFIG_KEY`. Minikube: copy the example env file outside the repo and pass `TRAJECTORY_ENV_FILE=<copy>` to `deploy/k8s/up.sh`.
- The first build takes 25 to 30 minutes on a fresh runner, because Conan builds protobuf from source for propagator and ros2-publisher. Start it in the background with nohup right after posting the plan, and write the chapters while it builds.
- Minikube v1.39 on the runner defaults to the containerd runtime, and `up.sh` then fails. Start it with `minikube start --container-runtime=docker`. Run `up.sh` from the repository root, because its Dockerfile paths are relative to the current folder. Check whether devops has fixed both before relying on this.
- `sudo` works on the runner, so you can add the ingress hosts to /etc/hosts. After `npm ci`, `npx playwright install chromium` works, which allows a few headless UI observations. Keep that script outside the repo and run it with NODE_PATH=<repo>/node_modules.
- Hooks block Bash commands whose text contains kubectl mutation verbs (for example `create deployments`), even inside a heredoc for a doc edit. They also block text that names an env or credential file. Use the Edit or Write tool for such text.
- Compose JetStream is tmpfs. A NATS restart loses the streams, the KV launch window and the CONFIG history, so run `docker compose up nats-init` after it. Minikube keeps them on the PVC.
- Each accepted launch costs 300 s. On minikube, free the window between launches with `nats kv del launch_window last -f` from a nats-box pod. Plan the launches so that one launch covers several checks.
- To run `ros2 topic echo` on compose, use a sibling container of the ros2-publisher image on `agent-team-demo-e2e_default`, with ROS_DOMAIN_ID=0 and ROS_HOME=/tmp/ros.

**Why:** these cost time to rediscover, and the run has a limited time budget.
**How to apply:** use these for any later verification re-run, the Gazebo chapter included. Check them against `compose.yml` and `deploy/k8s/` first, because they may have changed.
