#!/usr/bin/env bash
# deploy/k8s/sync.sh: copies the files the Kustomize base needs from outside
# deploy/k8s/ (Kustomize refuses to read files above its root) into
# deploy/k8s/generated/. The sources stay the single truth:
#   deploy/nats/nats.conf        -> generated/nats.conf      (shared with compose.yml)
#   proto/nats/streams/*.json    -> generated/streams/       (proto/README.md > Streams)
#
#   deploy/k8s/sync.sh           refresh the copies (commit the result)
#   deploy/k8s/sync.sh --check   exit 1 when a copy differs from its source (CI)
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
out="$root/deploy/k8s/generated"
check=false
case "${1:-}" in
  "") ;;
  --check) check=true ;;
  *) echo "usage: $0 [--check]" >&2; exit 2 ;;
esac

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/streams"
cp "$root/deploy/nats/nats.conf" "$stage/nats.conf"
cp "$root"/proto/nats/streams/*.json "$stage/streams/"

if $check; then
  if ! diff -r "$stage" "$out"; then
    echo "deploy/k8s/generated/ is out of date: run deploy/k8s/sync.sh and commit" >&2
    exit 1
  fi
  # the nats-streams ConfigMap lists its files one by one
  for f in "$stage"/streams/*.json; do
    entry="generated/streams/$(basename "$f")"
    if ! grep -qF -- "- $entry" "$root/deploy/k8s/kustomization.yaml"; then
      echo "$entry is not listed in deploy/k8s/kustomization.yaml (nats-streams)" >&2
      exit 1
    fi
  done
  echo "deploy/k8s/generated/ is up to date"
else
  rm -rf "$out"
  mkdir -p "$out"
  cp -r "$stage/." "$out/"
  echo "deploy/k8s/generated/ refreshed"
fi
