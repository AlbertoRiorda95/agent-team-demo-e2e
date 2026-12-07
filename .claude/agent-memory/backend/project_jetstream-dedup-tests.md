---
name: jetstream-dedup-tests
description: JetStream dedups per stream (not subject); a core NATS subscriber still sees a dropped duplicate, so assert on the stream
metadata:
  type: project
---

JetStream's `Nats-Msg-Id` dedup window is per stream, across all its subjects; `trajectories.stored` is `<launch_id>:stored` since #209 (proto/README.md > Encoding).

**Why:** #209 — store reused the bare launch_id already used by `trajectories.computed` on `TRAJECTORIES`; every `trajectories.stored` was dropped, yet the integration tests passed because they listened with a core `nats.subscribe`, which receives the publish even when the stream rejects it as a duplicate.

**How to apply:** when a test must prove a message is *on a stream*, read it from the stream (`jetStreamManagement().getLastMessage(stream, subject)` or a JetStream consumer), not a core subscription. Giving a new message type a Nats-Msg-Id: check what else on the same stream uses the same id.
