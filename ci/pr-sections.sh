#!/bin/bash
# ci/pr-sections.sh: does a merge request description have the sections of
# docs/agents/merge-requests.md? Reads the description from a file (or stdin),
# prints each missing section and exits 1 when one is missing.
#   ci/pr-sections.sh body.md [ISSUE]    with ISSUE, "Closes #ISSUE" is required too
set -euo pipefail
body=$(cat "${1:--}")
missing=()
for s in "Summary" "Evidence" "Merge danger" "Not done" "Reviewer checks" "Alignment impact" "Dependencies"; do
  # a heading (## Summary) or a bold label (**Summary**)
  grep -qiE "^[[:space:]]*(#{1,4}[[:space:]]*|\*\*)$s\b" <<<"$body" || missing+=("$s")
done
if [ -n "${2:-}" ] && ! grep -qiE "(close[sd]?|fix(e[sd])?|resolve[sd]?)[[:space:]]+#$2\b" <<<"$body"; then
  missing+=("Closes #$2")
fi
[ "${#missing[@]}" -eq 0 ] && exit 0
printf '%s\n' "${missing[@]}"
exit 1
