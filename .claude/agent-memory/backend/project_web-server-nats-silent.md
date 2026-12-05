---
name: web-server-nats-silent
description: viz-web/control-web NatsBus never logs an unreachable NATS at start-up and SIGTERM hangs while connecting (found in #185, 2026-12-05)
metadata:
  type: project
---
Both web servers' `NatsBus` connect with `waitOnFirstConnect: true` + unlimited retries, so `connect()` never rejects. As a result, 'cannot connect to NATS' is never logged when NATS is unreachable, and `close()` hangs on `#connecting`, so SIGTERM never exits.

**Why:** this goes against foundations.md (an unreachable dependency must give a structured JSON error). It was reported as a follow-up in PR #186 and was not fixed there.

**How to apply:** if a task touches the web servers' NATS adapters or start-up, check whether this was fixed. Tests that spawn `main.ts` must leave `NATS_URL` unset, or the process won't stop on SIGTERM.
