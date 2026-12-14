#!/bin/bash
# scripts/hooks/security-writes.sh
# The security agent writes only its reports, under docs/security/, its project
# memory and the drafts under .agent-tmp/.
command -v jq >/dev/null || { echo "Blocked: jq is not installed, so this hook cannot check the call. Install jq." >&2; exit 2; }   # never fail open
# shellcheck source=/dev/null  # _note.sh, read at run time
. "$(dirname "$0")/_note.sh"
INPUT=$(cat)
FILE=$(echo "$INPUT" | jq -r '.tool_input.file_path // empty')
case "$FILE" in
  docs/security/*|*/docs/security/*) exit 0 ;;
  # its own project memory, and the drafts of comments and descriptions (--body-file)
  .claude/agent-memory/security/*|*/.claude/agent-memory/security/*|.agent-tmp/*|*/.agent-tmp/*) exit 0 ;;
esac
note "$FILE: the security agent writes only under docs/security/"
echo "Blocked: the security agent writes only under docs/security/. Put the fix in the report." >&2
exit 2
