---
name: config-applied-refusal
description: refused ConfigApplied (ok=false) carries the version and config still in force; api falls back to defaults (open gap, #89); control-web matches refusals by ok=false (#122)
metadata:
  type: project
---

The CONFIG stream keeps only the latest message per subject. The propagator (since #89) answers a refused `ConfigSet` (invalid or stale) with `ConfigApplied` ok = false carrying the config still in force. api's `config_snapshot` (services/api/src/trajectory_api/domain/launch.py) falls back to the defaults when the latest report has `ok` false, so after a refused set new launches use 60 s / 0.01 s until the next good set or a propagator restart. Reported in the #89 PR for designer/lead; not fixed (other service).

**Why:** spec propagation.md says ok=false keeps the config in force; launch-intake reads "the latest applied".
**How to apply:** when touching api config reads or the propagator answers, check whether this was resolved (api using the payload of an ok=false report, or a spec change) before relying on either behavior.

control-web (#122, 2026-11-28): because a refusal carries the version still in force, the server's PUT treats any `ok = false` received after its set as the answer (409), and `in_force` uses refusal reports too (their payload is the config in force). If a service ever starts answering refusals with the requested version, both still work.
