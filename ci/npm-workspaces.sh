#!/usr/bin/env bash
# ci/npm-workspaces.sh <script>: run an npm script in every workspace that
# defines it (npm run <script> --workspaces --if-present). In a monorepo the
# workspaces of the root package.json arrive one task at a time: while none of
# them exists yet npm fails with "No workspaces found!", so this says so and
# succeeds. The root package.json calls it: "build": "bash ci/npm-workspaces.sh build".
set -euo pipefail
script=${1:?usage: ci/npm-workspaces.sh <script>}
present=0
# the workspace patterns of the root package.json (folders or globs: services/*)
for pattern in $(node -p 'const w = require("./package.json").workspaces ?? []; (Array.isArray(w) ? w : w.packages ?? []).join(" ")'); do
  for dir in $pattern; do
    [ -f "$dir/package.json" ] && present=$((present + 1))
  done
done
if [ "$present" = 0 ]; then
  echo "npm-workspaces: no workspace exists yet, nothing to $script"
  exit 0
fi
exec npm run "$script" --workspaces --if-present
