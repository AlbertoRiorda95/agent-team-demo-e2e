#!/bin/sh
# nats-init Job: creates the JetStream streams of proto/nats/streams/ (copied
# to /streams by the nats-streams ConfigMap), as the compose nats-init service.
# A stream that already exists is left unchanged, so the Job can run again.
# The KV bucket launch_window is created by the api at start-up (as in compose).
set -eu

tries=0
until nats stream ls >/dev/null 2>&1; do
  tries=$((tries + 1))
  if [ "$tries" -ge 60 ]; then
    echo "NATS JetStream not reachable at $NATS_URL after 60 tries" >&2
    exit 1
  fi
  sleep 2
done

for f in /streams/*.json; do
  name=$(basename "$f" .json)
  if nats stream info "$name" >/dev/null 2>&1; then
    echo "stream $name exists, left unchanged"
  else
    nats stream add --config "$f" >/dev/null
    echo "stream $name created"
  fi
done
nats stream ls
