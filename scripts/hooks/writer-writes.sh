#!/bin/bash
# scripts/hooks/writer-writes.sh
# The writer agent writes only under docs/software/ and the project README.md,
# the alignment entries (to tick its follow-up actions, as every role does), its
# project memory and the drafts under .agent-tmp/.
command -v jq >/dev/null || { echo "Blocked: jq is not installed, so this hook cannot check the call. Install jq." >&2; exit 2; }   # never fail open
# shellcheck source=/dev/null  # _note.sh, read at run time
. "$(dirname "$0")/_note.sh"
INPUT=$(cat)
FILE=$(echo "$INPUT" | jq -r '.tool_input.file_path // empty')
case "$FILE" in
  docs/software/*|*/docs/software/*) exit 0 ;;
  # its follow-up actions in an alignment entry: the box, and the Resolution when it is the last one
  docs/alignment/*|*/docs/alignment/*) exit 0 ;;
  # its own project memory, and the drafts of comments and descriptions (--body-file)
  .claude/agent-memory/writer/*|*/.claude/agent-memory/writer/*|.agent-tmp/*|*/.agent-tmp/*) exit 0 ;;
  README.md|*/README.md)
    # only the project's README, not one inside another folder
    [ "$FILE" = "README.md" ] || [ "$(dirname "$FILE")" = "${CLAUDE_PROJECT_DIR:-$(pwd)}" ] && exit 0 ;;
esac
note "$FILE: the writer writes only under docs/software/, the project README.md and docs/alignment/"
echo "Blocked: the writer agent writes only under docs/software/, the project README.md and docs/alignment/ (its follow-up boxes). Report anything else in the MR." >&2
exit 2
