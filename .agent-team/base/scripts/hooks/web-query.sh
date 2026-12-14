#!/bin/bash
# scripts/hooks/web-query.sh: checks what an agent is about to send outside
# (a web search, a fetched URL, a call to the "web" MCP server) and blocks it
# when it carries the project, the machine or a secret. The rules it enforces
# are the anonymize-queries skill's; this is the part a program can check.
#   Claude Code: PreToolUse on WebSearch|WebFetch|mcp__web__.* (.claude/settings.json)
#   Codex:       PreToolUse on ^mcp__web__ (.codex/hooks.json); its own web search
#                is hosted, no hook sees it, so .codex/config.toml turns it off
#   OpenCode:    .opencode/plugins/anonymize-queries.js passes websearch,
#                webfetch and web_* calls here
# Input: the hook JSON on stdin (tool_name, tool_input, cwd, transcript_path).
# Blocks with exit 2 and the reason on stderr; exit 0 lets the call through.
# Words of the project that must never leave (customers, codenames, internal
# product names): one per line in docs/general/private-terms.txt, or the file
# named by PRIVATE_TERMS_FILE.

# shellcheck source=/dev/null  # _note.sh, read at run time
. "$(dirname "$0")/_note.sh"
block() {
  note "web query: would send $1 outside the project"
  {
    echo "Blocked: this query would send $1 outside the project."
    echo "Rewrite it about the technology, not the project (the anonymize-queries skill): keep public names, versions and the fixed part of the error; replace the rest with neutral placeholders; never copy the project's code."
  } >&2
  exit 2
}

command -v jq >/dev/null || { echo "Blocked: jq is not installed, so this hook cannot check the query. Install jq." >&2; exit 2; }   # never fail open
INPUT=$(cat)
TOOL=$(jq -r '.tool_name // empty' <<<"$INPUT")
CWD=$(jq -r '.cwd // empty' <<<"$INPUT")
TRANSCRIPT=$(jq -r '.transcript_path // empty' <<<"$INPUT")
ROOT=$(git -C "${CWD:-.}" rev-parse --show-toplevel 2>/dev/null || pwd)

# What leaves: the URL of a fetch (its prompt stays with the model's provider),
# every string argument of anything else.
case "$TOOL" in
  WebFetch|webfetch) TEXT=$(jq -r '.tool_input.url // empty' <<<"$INPUT") ;;
  *) TEXT=$(jq -r '[.tool_input | .. | strings] | join("\n")' <<<"$INPUT") ;;
esac
[ -z "$TEXT" ] && exit 0

# 1. The rules are in the context before the first query of a session: the
#    skill's text must be in the transcript (read or loaded as a skill).
if [ -n "$TRANSCRIPT" ] && [ -r "$TRANSCRIPT" ] \
   && ! grep -qF 'Every query sent outside is stored by someone else' "$TRANSCRIPT"; then
  for f in .claude/skills .agents/skills; do
    [ -f "$ROOT/$f/anonymize-queries/SKILL.md" ] && SKILL="$f/anonymize-queries/SKILL.md" && break
  done
  note "web query: the anonymize-queries skill was not read first"
  echo "Blocked: before the first query that leaves the project, read ${SKILL:-the anonymize-queries skill} and rewrite the query following it, then try again." >&2
  exit 2
fi

# 2. Secrets: known token shapes, private keys, long random strings.
grep -qE '(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_|glpat-|xox[abprs]-|sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY|(password|passwd|pwd|secret|token|access_token|api[_-]?key|apikey|key|auth|sig|signature)=[^&[:space:]]+' <<<"$TEXT" \
  && block "something that looks like a secret (a token, a key or a password)"
while read -r s; do
  [[ "$s" =~ [0-9] && "$s" =~ [A-Za-z] ]] && block "a long random string (a token, a hash or an id: '${s:0:8}...')"
done < <(grep -oE '[A-Za-z0-9_+=]{32,}' <<<"$TEXT")   # without / and -, a URL's slug is not one

# 3. The machine: absolute paths, the user, the host, internal addresses.
grep -qE '(^|[^[:alnum:]_.])(/home/|/Users/|/root/|/srv/|/opt/|/mnt/|/var/(www|lib|log)/|[A-Za-z]:\\|\\\\[A-Za-z0-9])' <<<"$TEXT" \
  && block "an absolute path of this machine"
while read -r ip; do
  case "$ip" in 127.0.0.1|0.0.0.0|255.255.255.255) ;; *) block "an IP address ($ip)" ;; esac
done < <(grep -oE '(^|[^0-9.])([0-9]{1,3}\.){3}[0-9]{1,3}([^0-9.]|$)' <<<"$TEXT" | grep -oE '([0-9]{1,3}\.){3}[0-9]{1,3}')
grep -qiE '[[:alnum:]-]\.(internal|local|lan|corp|intranet|home\.arpa|localdomain)([^[:alnum:]-]|$)' <<<"$TEXT" \
  && block "an internal host name"
grep -qE '[[:alnum:]._%+-]+@[[:alnum:]-]+(\.[[:alnum:]-]+)*\.[A-Za-z]{2,}' <<<"$TEXT" \
  && block "an email address"

# 4. The project's identity and the words it keeps private. Names shorter than
#    four letters, and the user and host names every CI runner or container has,
#    tell nothing. A line "!word" in the terms file lets that word through (an
#    owner named like a public product).
TERMS_FILE=${PRIVATE_TERMS_FILE:-$ROOT/docs/general/private-terms.txt}
TERMS=$( {
  url=$(git -C "$ROOT" remote get-url origin 2>/dev/null)
  if [ -n "$url" ]; then
    path=${url%.git}; path=${path#*://}; path=${path#*@}; path=${path#*[:/]}
    tr '/' '\n' <<<"$path"
  fi
  basename "$ROOT"
  { id -un; hostname -s; } 2>/dev/null | grep -vixE 'root|runner|ubuntu|debian|fedora|alpine|node|user|admin|vscode|codespace|gitlab-runner|localhost|docker|github'
  [ -r "$TERMS_FILE" ] && grep -vE '^[[:space:]]*(#|!|$)' "$TERMS_FILE"
} | sed 's/^[[:space:]]*//; s/[[:space:]]*$//' | awk 'length >= 4' | sort -u)
ALLOWED=$([ -r "$TERMS_FILE" ] && sed -n 's/^[[:space:]]*!//p' "$TERMS_FILE" | sed 's/[[:space:]]*$//')
TERMS=$(grep -vixF -f <(printf '%s\n' "$ALLOWED" | grep .) <<<"$TERMS" || true)   # no "!" line: nothing removed
while IFS= read -r term; do
  [ -z "$term" ] && continue
  grep -qiwF -- "$term" <<<"$TEXT" && block "a name of this project, its people or its machine ('$term')"
done <<<"$TERMS"
exit 0
