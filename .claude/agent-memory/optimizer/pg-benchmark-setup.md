---
name: pg-benchmark-setup
description: How to stand up and seed a PostgreSQL for benchmarking viz-web history queries in CI runs (timings, pitfalls)
metadata:
  type: project
---

Benchmark DB recipe used for issue #190 (2026-12-05): `docker run` the compose postgres:17 image on a spare port, apply `services/store/.../db/migration/V*.sql` with `sed 's/\${prefix}//g'` (or `big_` for a second prefix), create `viz_web` LOGIN + `GRANT trajectory_reader` as compose `db-init` does.

**Why:** seeding 5,000 launches × 6,001 samples (30 M rows, 5.7 GB) with one INSERT…generate_series takes ~15 min on the 4-core runner — over the 10-min Bash timeout; the server-side INSERT keeps running after the client dies, so poll pg_stat_activity instead of re-running. The list endpoint never reads samples, so a launches-only prefix with 50k rows is a cheap way to show scaling.

**How to apply:** for list/history queries seed only `launches` (seconds); seed samples only when measuring `/trajectory`. Bench through the real Fastify routes with `app.inject` and compare a sha256 of a full page walk before/after to prove identical output.

Pitfall found: in `SELECT to_char(received_at …) AS received_at … ORDER BY received_at`, the bare name binds to the output alias, not the column — index unusable. Qualify columns in ORDER BY. See [[viz-web-history-perf]].
