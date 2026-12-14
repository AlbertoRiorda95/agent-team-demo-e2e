#!/bin/bash
# scripts/hooks/role-writes.sh <role>: frontend, backend, devops and designer do not write in
# another role's folders. The folders are the lines "- `path/`, ... -> role" of AGENTS.md
# (How work is delegated); the longest path that matches the file decides its owner, so
# "`services/viz-web/` -> frontend" with "`services/viz-web/server/` -> backend" gives the
# server folder to backend. A file nobody owns is open to everyone. Always open: the
# role's own memory, the drafts under .agent-tmp/, the alignment entries and the
# dependency manifests and lock files (package.json, requirements.txt, ...: a task
# adds the dependency it needs wherever it is, and the "Dependencies" section of its
# pull request is the check). A file named in AGENTS.md ("`services/*/Dockerfile`")
# beats the folder it is in, and also covers its siblings ("Dockerfile.dockerignore").
# Only Write and Edit are checked, not what a command does to a file: the pull request
# review (docs/agents/merge-requests.md, "Merge danger") is the check for that.
command -v jq >/dev/null || { echo "Blocked: jq is not installed, so this hook cannot check the call. Install jq." >&2; exit 2; }   # never fail open
# shellcheck source=/dev/null  # _note.sh, read at run time
. "$(dirname "$0")/_note.sh"
ROLE="${1:-}"
[ -n "$ROLE" ] || exit 0
INPUT=$(cat)
FILE=$(echo "$INPUT" | jq -r '.tool_input.file_path // empty')
[ -n "$FILE" ] || exit 0
ROOT="${CLAUDE_PROJECT_DIR:-$(pwd)}"
ROOT="${ROOT%/}"
case "$FILE" in
  "$ROOT"/*) REL="${FILE#"$ROOT"/}" ;;
  /*) exit 0 ;;                       # outside the project (a temporary file): not ours to judge
  *) REL="${FILE#./}" ;;
esac
case "$REL" in
  .claude/agent-memory/*|.agent-tmp/*|docs/alignment/*) exit 0 ;;
esac
case "${REL##*/}" in
  package.json|package-lock.json|npm-shrinkwrap.json|pnpm-lock.yaml|yarn.lock|requirements*.txt|constraints*.txt|pyproject.toml|uv.lock|poetry.lock|Pipfile|Pipfile.lock|conanfile.py|conanfile.txt|conan.lock|pom.xml|build.gradle|build.gradle.kts|settings.gradle|settings.gradle.kts|gradle.lockfile|Cargo.toml|Cargo.lock|go.mod|go.sum|Gemfile|Gemfile.lock|composer.json|composer.lock) exit 0 ;;
esac
[ -f "$ROOT/AGENTS.md" ] || exit 0

best=-1; owner=""; tie=0
# shellcheck disable=SC2053  # $path is a glob on purpose
while IFS=$'\t' read -r who path; do
  case "$path" in
    */) [[ "$REL" == "$path"* ]] || continue; rank=0 ;;
    *[*?[]*) [[ "$REL" == $path || "$REL" == $path.* ]] || continue; rank=1 ;;
    *) [ "$REL" = "$path" ] || [[ "$REL" == "$path".* ]] || continue; rank=1 ;;
  esac
  plain="${path//[*?\[]/}"
  score=$((rank * 1000 + ${#plain}))
  if [ "$score" -gt "$best" ]; then best=$score; owner="$who"; tie=0
  elif [ "$score" -eq "$best" ] && [ "$who" != "$owner" ]; then tie=1
  fi
done < <(awk '
  /^- .*→ [a-z]+/ {
    line = $0
    who = line; sub(/.*→ /, "", who); sub(/[^a-z].*/, "", who)
    sub(/→.*/, "", line)
    gsub(/except [^,]*/, "", line)               # "except their `server/` folders": not owned here
    while (match(line, /`[^`]+`/)) {
      p = substr(line, RSTART + 1, RLENGTH - 2); line = substr(line, RSTART + RLENGTH)
      sub(/^\.\//, "", p)
      if (p ~ /^[A-Za-z0-9_.*?\[\]\/-]+$/) print who "\t" p
    }
  }' "$ROOT/AGENTS.md")

[ -n "$owner" ] && [ "$tie" = 0 ] && [ "$owner" != "$ROLE" ] || exit 0
note "$REL: belongs to the $owner role (AGENTS.md), not to $ROLE"
echo "Blocked: $REL belongs to the $owner role (AGENTS.md, How work is delegated); you are $ROLE. Do not change it: say in the MR what it needs (Alignment impact), so a task for $owner does it." >&2
exit 2
