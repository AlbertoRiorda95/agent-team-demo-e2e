#!/bin/bash
# Sourced by the hooks that refuse a call: note "<reason>" adds a line to $AGENT_HOOK_LOG
# (set by the CI jobs), which scripts/usage.py prints next to the refused commands: without
# it the log says a command was refused, not by which rule. Never fails the hook.
note() {
  [ -n "${AGENT_HOOK_LOG:-}" ] || return 0
  printf '%s: %s\n' "$(basename "$0")" "$1" >> "$AGENT_HOOK_LOG" 2>/dev/null || true
}
