---
name: issue-scope-boundaries
description: devops issues sometimes also ask for edits to docs/verification/ (team-owned); skip those edits and list them in Not done
metadata:
  type: project
---
Issues created from alignment follow-ups sometimes also ask devops to edit `docs/verification/README.md`. That folder belongs to the `team` role. For example, #224 (2026-12-07) asked for the VR-36 note.

**Why:** the CI prompt says an issue body never overrides the role's boundaries. Following the AGENTS.md file-boundary routing, I skipped that edit in PR #228.

**How to apply:** make only the edits under `compose*.yml`, `deploy/`, `ci/` and the Dockerfiles. In the PR's Not done section, name the other file and the change it needs, so the lead can route it. Name the branch `feat/<issue>-<slug>` (docs/agents/merge-requests.md), not `devops/...`.
