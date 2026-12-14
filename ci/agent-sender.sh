#!/bin/bash
# ci/agent-sender.sh: may this person start an agent? Every GitHub workflow that
# runs a model (agents.yml, claude.yml, split.yml, claude-review.yml,
# dispatch.yml) asks it first: an agent spends the project's model subscription
# and writes to the repository, so only people who can write to it start one.
#   SENDER         who added the label or wrote the comment (github.event.sender.login)
#   GH_REPO        owner/name; GH_TOKEN: the job token is enough
#   ALLOWED_USERS  optional (the AGENT_ALLOWED_USERS variable): logins separated
#                  by commas or spaces; when set, only they start agents
# Exits 0 when allowed. Otherwise prints why=... (for $GITHUB_OUTPUT) and exits 1.
# The workflows' "if" filters on author_association first (OWNER, MEMBER,
# COLLABORATOR): free, but MEMBER is any member of the organization and
# COLLABORATOR includes read-only collaborators. This is the real check: write,
# maintain or admin on this repository. Triage can add labels, but not start agents.
set -euo pipefail
sender=${SENDER:?SENDER is not set}

# An app installed on the repository (dispatch with an app token, Dependabot):
# only an admin can install it and give it the right to label or comment.
case "$sender" in
  *"[bot]") exit 0 ;;
esac

if [ -n "${ALLOWED_USERS:-}" ]; then
  # shellcheck disable=SC2020  # both characters, comma and space, become a newline
  if ! tr ', ' '\n\n' <<<"$ALLOWED_USERS" | grep -qixF -- "$sender"; then
    echo "why=$sender is not in AGENT_ALLOWED_USERS, the people who start agents in this repository"
    exit 1
  fi
fi

perm=$(gh api "repos/$GH_REPO/collaborators/$sender/permission" --jq '.role_name // .permission' 2>/dev/null || true)
case "$perm" in
  admin|maintain|write) exit 0 ;;
esac
echo "why=$sender cannot write to the repository (role: ${perm:-none}): only people with write access start agents"
exit 1
