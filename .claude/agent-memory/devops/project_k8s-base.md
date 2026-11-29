---
name: k8s-base
description: deploy/k8s Kustomize base (#149): copies of nats.conf and proto streams in generated/ via sync.sh; Jobs immutable on re-apply; how it was validated without a cluster
metadata:
  type: project
---

- Kustomize refuses files above its root (`kubectl apply -k` has no
  `--load-restrictor`), so `deploy/nats/nats.conf` and `proto/nats/streams/*.json`
  are copied to `deploy/k8s/generated/` by `deploy/k8s/sync.sh`; `--check`
  fails on drift and on a stream file not listed in `kustomization.yaml`.
  The CI job (spec task 7) must run `deploy/k8s/sync.sh --check`.
- The init Jobs use hashed ConfigMap names: when a script or stream changes,
  `kubectl apply -k` fails on the immutable Job template. up.sh (task 6) must
  delete the finished Jobs before applying.
- The api creates the `launch_window` KV bucket itself; nats-init only creates streams.
- Validation that worked with no cluster (2026-11-29): `kubectl kustomize`,
  `ghcr.io/yannh/kubeconform:v0.7.0 -strict`, `aquasec/trivy:0.76.0 config`,
  and running the two init scripts against plain docker NATS/PostgreSQL.
- Writing a manifest whose comment names the dotenv file through a Bash heredoc
  is blocked by the hook: use the Write tool. See [[ci-sandbox-limits]], [[compose-nats]].

**Why:** each point cost a step on #149 or is a trap for tasks 6 and 7.

**How to apply:** read this before changing deploy/k8s, up.sh, or the k8s CI job.
