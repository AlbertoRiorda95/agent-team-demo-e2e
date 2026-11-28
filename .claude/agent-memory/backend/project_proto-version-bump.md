---
name: proto-version-bump
description: Bumping @albertoriorda95/trajectory-proto requires bumping the exact-pinned workspace deps and package-lock.json, else npm ci fails
metadata:
  type: project
---

The viz-web server pins `@albertoriorda95/trajectory-proto` exactly (`"0.1.0"`), so the 0.2.0 bump (issue #90, 2026-11-24) made `npm ci` fail ("Missing ... from lock file") until the server dep was bumped and `npm install --package-lock-only --ignore-scripts` refreshed the lockfile (two version lines only).
api commits its own Python gencode (`services/api/scripts/generate-proto.sh --check`); CI does not enforce it, so a proto change leaves it behind unless regenerated.

Since #117 (2026-11-28) the viz-web UI (`services/viz-web/package.json`, frontend's file) also pins the lib exactly. Leaving any pin on the old version makes npm fetch it from GitHub Packages and moves the workspace link from root `node_modules` into `services/viz-web/server/node_modules` (the viz-web image copies only the root one; its Docker `npm ci` has no registry login). In #120 both pins were bumped and the frontend one flagged in the PR/alignment entry.

**Why:** a version bump that looks local breaks every workspace install.
It also happens without touching the lib: in #121 (PR #127, 2026-11-28), merging `main` brought 0.3.0, and the branch's new control-web pin on 0.2.0 broke `npm ci` in web, ui, sbom-licenses and reference-docs.

**How to apply:** after merging `main` into a branch that adds a lib pin, and on each lib version bump, grep the `*/package.json` files for the old version, bump them and the lockfile, then run `npm ci`. For a proto change, note the api gencode drift in the alignment entry. See [[web-server-lib-in-image]].
