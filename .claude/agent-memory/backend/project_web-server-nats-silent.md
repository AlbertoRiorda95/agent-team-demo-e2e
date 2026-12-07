---
name: web-server-nats-silent
description: viz-web/control-web NatsBus used to be silent on an unreachable NATS at start-up and hang on SIGTERM; fixed by #204 (PR on 2026-12-06) with an own first-connect loop
metadata:
  type: project
---
Found in #185 (2026-12-05); fixed in #204 (2026-12-06, branch `fix/204-nats-unreachable-log-sigterm`). Both web servers' `NatsBus` used `waitOnFirstConnect: true`, so `connect()` never rejected. Nothing was logged and `close()` hung. Now `#connectFirst()` makes one `connect()` per attempt and logs `NATS is unreachable, retrying` (level 50) for each failure. It waits `reconnectTimeWaitMs` in a sleep that `close()` can wake. After the first connect, nats.js reconnects by itself.

**Why:** foundations.md says an unreachable dependency gives a structured JSON error, and SIGTERM must exit 0.

**How to apply:** if the PR for #204 is not merged yet, the old behaviour is still on main. Once it is merged, tests can spawn `main.ts` with `NATS_URL` set to a closed port (see `test/nats-unreachable.test.ts`). Do not bring `waitOnFirstConnect` back. Open point: when NATS_URL points to a host that drops packets, `close()` still waits for the attempt in flight (nats.js `timeout`, 20 s by default).
