#!/usr/bin/env bash
# deploy/k8s/up.sh: brings the whole system up on minikube
# (docs/design/kubernetes-deployment.md > User flows > Bring up).
#
#   deploy/k8s/up.sh                 build the images, create the Secrets, apply, wait
#   deploy/k8s/up.sh --skip-build    the same with the images already in minikube
#
# Environment (all optional):
#   TRAJECTORY_ENV_FILE  the dotenv file of compose (default: .env at the repository root)
#   MINIKUBE_PROFILE     the minikube profile and kubectl context (default: minikube)
#
# Safe to re-run: the Secrets and the manifests are applied again (unchanged
# objects stay unchanged), the init Jobs run again (both are idempotent), and
# only the deployments whose Secrets changed restart (checksum annotation).
# It talks only to the minikube context, never to the current kubectl context.
# It runs from any folder, and needs a minikube node with the docker runtime.
# No value of the dotenv file is ever printed, logged or passed as an argument.
set -euo pipefail

root=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
base="$root/deploy/k8s"
namespace=trajectory
profile=${MINIKUBE_PROFILE:-minikube}
env_file=${TRAJECTORY_ENV_FILE:-$root/.env}
hosts="trajectory.local control.trajectory.local api.trajectory.local"
services="api propagator store ros2-publisher viz-web control-web"
build=true

case "${1:-}" in
  "") ;;
  --skip-build) build=false ;;
  -h | --help) sed -n '2,17p' "$0"; exit 0 ;;
  *) echo "usage: $0 [--skip-build]" >&2; exit 2 ;;
esac

step() { printf '\n==> %s\n' "$*"; }
fail() { printf 'up.sh: %s\n' "$*" >&2; exit 1; }
k() { kubectl --context "$profile" "$@"; }
kn() { kubectl --context "$profile" -n "$namespace" "$@"; }

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum | cut -d' ' -f1
  else shasum -a 256 | cut -d' ' -f1; fi
}

# --- 1. tools and the dotenv file, before anything touches the cluster -------
tools="minikube kubectl"
$build && tools="$tools docker" # the images are built with the host's docker CLI
for tool in $tools; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is not installed (see deploy/k8s/README.md > Prerequisites)"
done
[ -f "$env_file" ] || fail "$env_file not found: copy .env.example to .env at the repository root and set the values"

# Reads KEY=VALUE lines as compose does (comments, optional quotes, no
# expansion); the file is never sourced. Only the keys below are kept, as
# shell variables env_<KEY>.
wanted="POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD VIZ_WEB_DB_PASSWORD STORE_CONFIG_KEY"
for key in $wanted; do unset "env_$key"; done
while IFS= read -r line || [ -n "$line" ]; do
  line=${line%$'\r'}
  [[ $line =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=(.*)$ ]] || continue
  key=${BASH_REMATCH[2]}
  value=${BASH_REMATCH[3]}
  case " $wanted " in *" $key "*) ;; *) continue ;; esac
  value=${value#"${value%%[![:space:]]*}"}
  if [[ $value =~ ^\"(.*)\"[[:space:]]*(#.*)?$ ]] || [[ $value =~ ^\'(.*)\'[[:space:]]*(#.*)?$ ]]; then
    value=${BASH_REMATCH[1]}
  else
    value=${value%%[[:space:]]#*}
    value=${value%"${value##*[![:space:]]}"}
  fi
  printf -v "env_$key" '%s' "$value"
done <"$env_file"
unset line value

# required and not empty; STORE_CONFIG_KEY may be empty (store runs degraded, as in compose)
for key in POSTGRES_USER POSTGRES_PASSWORD VIZ_WEB_DB_PASSWORD; do
  var="env_$key"
  [ -n "${!var:-}" ] || fail "$key is missing or empty in $env_file (see .env.example); nothing was applied"
done
var=env_STORE_CONFIG_KEY
[ -n "${!var+set}" ] || fail "STORE_CONFIG_KEY is missing in $env_file (it may be empty, see .env.example); nothing was applied"
if [ -n "${env_POSTGRES_DB:-}" ] && [ "$env_POSTGRES_DB" != trajectory ]; then
  echo "up.sh: warning: POSTGRES_DB in $env_file is ignored: the Kubernetes base uses the database trajectory (ConfigMap database)" >&2
fi

# --- 2. minikube and the ingress addon ---------------------------------------
step "minikube profile $profile"
if ! minikube -p "$profile" status --format '{{.Host}} {{.APIServer}}' 2>/dev/null | grep -q '^Running Running'; then
  fail "minikube profile $profile is not running: start it with 'minikube start -p $profile --container-runtime=docker --cpus 4 --memory 8g --disk-size 30g'"
fi
k get --raw /readyz >/dev/null || fail "kubectl cannot reach the context $profile: run 'minikube -p $profile update-context'"

# The images are built with the host's docker CLI straight into the node's
# docker daemon, so the node must run the docker runtime. minikube's default
# runtime is containerd on recent versions, where 'minikube docker-env' still
# succeeds but the build fails: check the runtime the node reports instead.
runtime=$(k get nodes -o jsonpath='{.items[0].status.nodeInfo.containerRuntimeVersion}') ||
  fail "cannot read the container runtime of the profile $profile"
case "$runtime" in
  docker://*) echo "container runtime: $runtime" ;;
  *)
    fail "the minikube profile $profile runs the container runtime '${runtime%%://*}', this script needs docker; nothing was applied. Recreate it: 'minikube -p $profile delete' then 'minikube start -p $profile --container-runtime=docker --cpus 4 --memory 8g --disk-size 30g' (see deploy/k8s/README.md > Prerequisites)"
    ;;
esac

step "ingress addon"
minikube -p "$profile" addons enable ingress
k -n ingress-nginx rollout status deployment/ingress-nginx-controller --timeout=300s ||
  fail "the ingress controller is not ready: check 'kubectl --context $profile -n ingress-nginx get pods', or run 'minikube -p $profile addons disable ingress' then this script again"

# --- 3. images, into minikube's image store (no registry) --------------------
if $build; then
  step "images (trajectory/<service>:dev)"
  docker_env=$(minikube -p "$profile" docker-env --shell bash) ||
    fail "'minikube -p $profile docker-env' failed: the images cannot be built into minikube"
  # build with the host's docker CLI straight into minikube's daemon (BuildKit:
  # the per-Dockerfile .dockerignore files and TARGETARCH); every path is
  # absolute, so the script works from any folder
  (
    eval "$docker_env"
    for svc in $services; do
      echo "--- $svc"
      DOCKER_BUILDKIT=1 docker build -t "trajectory/$svc:dev" -f "$root/services/$svc/Dockerfile" "$root"
    done
  )
fi

# --- 4. namespace and Secrets ------------------------------------------------
step "namespace $namespace and Secrets"
k apply -f "$base/namespace.yaml"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
umask 077
mkdir "$work/secrets"
for key in POSTGRES_USER POSTGRES_PASSWORD VIZ_WEB_DB_PASSWORD STORE_CONFIG_KEY; do
  var="env_$key"
  printf '%s' "${!var}" >"$work/secrets/$key"
done

# Secret name, then KEY of each value; applied from files, server-side (no
# last-applied annotation holding a second copy of the data)
apply_secret() {
  local name=$1 key args=()
  shift
  for key in "$@"; do args+=("--from-file=$key=$work/secrets/$key"); done
  kn create secret generic "$name" "${args[@]}" --dry-run=client -o yaml |
    k label --local -f - app.kubernetes.io/part-of=trajectory -o yaml |
    kn apply --server-side --field-manager=trajectory-up -f -
}
apply_secret postgres-admin POSTGRES_USER POSTGRES_PASSWORD
apply_secret store-config-key STORE_CONFIG_KEY
apply_secret viz-web-db VIZ_WEB_DB_PASSWORD

# checksum of the Secret values each deployment reads: a changed value changes
# its pod template, so only that deployment restarts
checksum() {
  local key
  for key in "$@"; do printf '%s=' "$key"; cat "$work/secrets/$key"; printf '\n'; done | sha256
}
sum_store=$(checksum POSTGRES_USER POSTGRES_PASSWORD STORE_CONFIG_KEY)
sum_viz_web=$(checksum VIZ_WEB_DB_PASSWORD)
sum_control_web=$(checksum STORE_CONFIG_KEY)

# --- 5. manifests ------------------------------------------------------------
step "manifests (deploy/k8s)"
# a Job's pod template is immutable: the finished init Jobs are removed and run
# again (idempotent; db-init also picks up a changed viz-web password)
kn delete job nats-init db-init --ignore-not-found --wait=true

# an overlay in the temporary folder adds the checksums to the pod templates
mkdir "$work/overlay"
overlay=$(cd "$work/overlay" && pwd -P)
# Kustomize takes only relative paths to a base: up to / from the overlay, then down to the base
base_real=$(cd "$base" && pwd -P)
up_to_root=$(printf '%s' "$overlay" | tr -cd / | sed 's#/#../#g')
base_rel="$up_to_root${base_real#/}"
checksum_patch() {
  cat <<EOF
  - patch: |-
      apiVersion: apps/v1
      kind: Deployment
      metadata:
        name: $1
      spec:
        template:
          metadata:
            annotations:
              trajectory.local/secrets-checksum: "$2"
EOF
}
{
  cat <<EOF
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - $base_rel
patches:
EOF
  checksum_patch store "$sum_store"
  checksum_patch viz-web "$sum_viz_web"
  checksum_patch control-web "$sum_control_web"
} >"$work/overlay/kustomization.yaml"
k apply -k "$overlay"

# --- 6. wait -----------------------------------------------------------------
step "waiting for NATS and PostgreSQL"
kn rollout status statefulset/nats --timeout=300s
kn rollout status statefulset/postgres --timeout=300s

# Complete, or Failed with the Job's log; the Jobs' own activeDeadlineSeconds
# (600 s, 900 s) bound the wait
wait_job() {
  local job=$1 state
  echo "job/$job"
  while :; do
    state=$(kn get job "$job" -o jsonpath='{.status.conditions[?(@.status=="True")].type}')
    case " $state " in
      *" Complete "*) echo "job/$job complete"; return 0 ;;
      *" Failed "*)
        echo "up.sh: job/$job failed; its log:" >&2
        kn logs "job/$job" --tail=50 >&2 || true
        fail "job/$job failed: the services stay not ready (fix the cause, then run this script again)"
        ;;
    esac
    sleep 5
  done
}
step "waiting for the init Jobs"
wait_job nats-init
wait_job db-init

step "waiting for the deployments"
for svc in $services; do
  kn rollout status "deployment/$svc" --timeout=600s
done

# --- 7. where to reach it ----------------------------------------------------
ip=$(minikube -p "$profile" ip)
step "ready"
missing=false
ip_re=${ip//./\\.}
for host in $hosts; do
  grep -Eq "^[[:space:]]*${ip_re}[[:space:]]+(.*[[:space:]])?$host([[:space:]]|\$)" /etc/hosts 2>/dev/null || missing=true
done
if $missing; then
  echo "Add the ingress hosts to /etc/hosts (once per minikube IP):"
  echo "  echo '$ip $hosts' | sudo tee -a /etc/hosts"
  echo "With the docker driver on macOS or Windows, run 'minikube -p $profile tunnel' and use 127.0.0.1 instead of $ip."
fi
echo "viewer:        http://trajectory.local/"
echo "control panel: http://control.trajectory.local/"
echo "api:           http://api.trajectory.local/  (POST /launches)"
