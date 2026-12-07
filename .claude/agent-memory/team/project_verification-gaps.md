---
name: verification-gaps
description: How to refresh the Gaps section of docs/verification/README.md — where to look for what changed (issues, alignment entries, CI jobs)
metadata:
  type: project
---

The Gaps section of `docs/verification/README.md` lags behind fixes done by other roles. When refreshing it:
- check closed/open issues tagged with the VR id (`gh issue list --search "VR-<n>"`), not only the code;
- check `docs/alignment/` entries with `status: open`: an open follow-up for another role can keep a manual check red even when the test exists (2026-12-07: store's nf#1 still fails while compose/k8s set `JAVA_TOOL_OPTIONS`, entry 2026-12-07-210);
- no CI job checks `docs/verification/` (no markdown lint), so verify test titles by grep.

**Why:** issue #215 (2026-12-07) found VR-36 and VR-48 gaps already closed by other tasks.
**How to apply:** any verification-document refresh task. Related: [[compose-verification-runs]]
