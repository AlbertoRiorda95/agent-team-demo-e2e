#!/usr/bin/env python3
"""The open follow-up actions of docs/alignment/ for a role, for the agent's prompt.

  python3 scripts/alignment.py follow-ups <role>

An entry is closed by the task that does its last follow-up action
(docs/agents/alignment.md), but the task's issue does not name the entry: it
is often written after the issue, by the task that made the change. The agent
jobs put this list in the prompt, so the agent knows which boxes its task may
tick. It prints the unticked boxes of the role ("- [ ] <role>...") in the
entries still `status: open`, every unticked box for the team role (a team task
does the work of every role), and nothing when there is none.
"""
import glob
import pathlib
import re
import sys


def follow_ups(role, root="."):
    out = []
    for name in sorted(glob.glob(f"{root}/docs/alignment/20*.md")):
        text = pathlib.Path(name).read_text(encoding="utf-8")
        if not re.search(r"^status:\s*open\b", text, re.M):
            continue
        actions = re.search(r"^## Follow-up actions\s*$(.*?)(?=^## |\Z)", text, re.M | re.S)
        for line in (actions.group(1) if actions else "").splitlines():
            m = re.match(r"\s*- \[ \]\s*([A-Za-z-]+)(.*)", line)
            if not m or re.fullmatch(r"[\s:.…-]*", m.group(2)):     # the template's "- [ ] frontend: ..."
                continue
            if role == "team" or m.group(1).lower() == role:
                out.append(f"- docs/alignment/{pathlib.Path(name).name}: {line.strip()[6:]}")
    return out


def main(argv):
    if len(argv) != 3 or argv[1] != "follow-ups" or not argv[2]:
        print(__doc__.strip().split("\n\n")[1], file=sys.stderr)
        return 2
    role = argv[2].removeprefix("agent:")
    lines = follow_ups(role)
    if lines:
        print("## Open follow-up actions for your role (docs/alignment/)\n\n"
              "Alignment entries still open that list an action for your role. If your task does one\n"
              "of them, tick its box (`- [x]`) in the entry, in the same branch as your change; if it\n"
              "was the entry's last unticked box, also set `status: resolved` and write the Resolution\n"
              "(docs/agents/alignment.md). Leave the boxes your task does not do as they are.\n")
        print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
