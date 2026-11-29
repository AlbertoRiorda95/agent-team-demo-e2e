---
name: config-from-stream
description: M6 start-up config from the CONFIG stream (kubernetes-deployment rows 1-3) — propagator done in #145; test isolation trap for store and ros2-publisher
metadata:
  type: project
---

The propagator (#145, 2026-11-29) reads the latest `config.propagator.set` with `js_GetLastMsg` (no message = NATS_NOT_FOUND + JSNoMessageFoundErr 10037) after subscribing to the core subject, and fetches no launch until that read works. A refused stream set answers ok=false and publishes a `PipelineError` (subject `config.propagator.set`); live refusals still publish no PipelineError.

**Why:** the CONFIG stream keeps every core-NATS `config.<service>.set` that tests publish (max 1 per subject), so once a service reads it at start-up, a set left by an earlier test changes the next test's start-up config.
**How to apply:** for the store and ros2-publisher tasks (rows 2 and 3), purge `config.<service>.set` from `CONFIG` in the test set-up and tear-down, and reuse the same order (subscribe, then read the latest, then work). See [[config-applied-refusal]].
