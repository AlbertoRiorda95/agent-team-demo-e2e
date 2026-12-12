#!/usr/bin/env python3
"""The follow-up actions of the open entries of docs/alignment/.

  python3 scripts/alignment.py follow-ups <role>   for the agent's prompt
  python3 scripts/alignment.py audit               which actions no task covers
  python3 scripts/alignment.py audit --apply [<entry> ...]
                                                   create a request issue for each of them
                                                   (only those of the entries named, if any)

An entry is closed by the task that does its last follow-up action
(docs/agents/alignment.md), but the task's issue does not name the entry: it
is often written after the issue, by the task that made the change.

follow-ups: the agent jobs put this list in the prompt, so the agent knows which
boxes its task may tick. It prints the unticked boxes of the role ("- [ ]
<role>...") in the entries still `status: open`, every unticked box for the team
role (a team task does the work of every role), and nothing when there is none.
Boxes for the user and boxes that say "none" are not work for an agent: never listed.

audit: an action whose role has no task about it is never done, and its entry
stays open for good. For each open entry it lists the unticked actions and
whether an open issue covers them (one that names the entry), the entries whose
actions are all done (to resolve), and the boxes that are not an agent's work.
With --apply it creates, on the project's tracker, one issue per uncovered action,
labelled `request` (docs/agents/requests.md): the agent checks whether the
action is already done, does it if not, and ticks the box either way. Dispatch
starts them like any task.
"""
import glob
import os
import pathlib
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from agentteam import core  # noqa: E402

ACTION = re.compile(r"\s*- \[( |x|X)\]\s*([A-Za-z-]+)(.*)")
SECTION = re.compile(r"^## Follow-up actions\s*$(.*?)(?=^## |\Z)", re.M | re.S)


def entries(root=".", read=None, names=None):
    """The open entries: [(file name, text, actions)], each action a dict
    {n, done, role, rest, line, kind}; kind is task, user (the user's to do),
    none (nothing to do) or template (the template's "- [ ] frontend: ...")."""
    if names is None:
        names = sorted(glob.glob(f"{root}/docs/alignment/20*.md"))
    read = read or (lambda n: pathlib.Path(n).read_text(encoding="utf-8"))
    out = []
    for name in names:
        text = read(name)
        if not re.search(r"^status:\s*open\b", text, re.M):
            continue
        sec = SECTION.search(text)
        actions = []
        for line in (sec.group(1) if sec else "").splitlines():
            m = ACTION.match(line)
            if not m:
                continue
            role, rest = m.group(2).lower(), m.group(3)
            kind = ("template" if re.fullmatch(r"[\s:.…-]*", rest) else
                    "user" if role == "user" else
                    "none" if re.match(r"[\s:,.;-]*none\b", rest, re.I) else "task")
            actions.append({"n": len(actions) + 1, "done": m.group(1) != " ", "role": role, "rest": rest,
                            "line": line.strip()[6:], "kind": kind})
        out.append((os.path.basename(name), text, actions))
    return out


def follow_ups(role, root="."):
    out = []
    for name, _, actions in entries(root):
        for a in actions:
            if not a["done"] and a["kind"] == "task" and (role == "team" or a["role"] == role):
                out.append(f"- docs/alignment/{name}: {a['line']}")
    return out


def audit(issues, root=".", read=None, names=None):
    """(rows, resolve): rows are (entry, action, status) for every unticked box; status is
    'covered by <id>', 'no task', 'for the user' or 'nothing to do'. resolve: the entries
    whose boxes are all ticked, still open."""
    rows, resolve = [], []
    for name, _, actions in entries(root, read, names):
        acts = [a for a in actions if a["kind"] != "template"]
        if acts and all(a["done"] for a in acts):
            resolve.append(name)
            continue
        mention = [i for i in issues if i.open and f"docs/alignment/{name}" in (i.body or "")]
        for a in acts:
            if a["done"]:
                continue
            if a["kind"] != "task":
                rows.append((name, a, "for the user" if a["kind"] == "user" else "nothing to do: tick it"))
                continue
            cover = [i for i in mention if core.role_of(i) in (a["role"], "team", None)]
            rows.append((name, a, f"covered by {cover[0].id}" if cover else "no task"))
    return rows, resolve


def issue_text(name, a):
    title = f"{a['role']}: follow-up of {name[:-3]}: {re.sub(r'^[^:]*:\s*', '', a['line'])}"[:120]
    body = (f"## Task\nFollow-up action {a['n']} of the alignment entry `docs/alignment/{name}`:\n\n"
            f"> {a['line']}\n\n"
            "Check whether it is already done on the main branch. If not, do it, in the smallest change. "
            "Either way tick its box (`- [x]`) in the entry, in the same branch; if it is the entry's last "
            "unticked box, also set `status: resolved` and write the Resolution (docs/agents/alignment.md). "
            "If it is already done, the pull request holds only the entry: a pull request always, even for a "
            "check (docs/agents/requests.md > Follow-ups of an alignment entry).\n\n"
            f"Role: {a['role']}\n\n"
            f"To start it, add the label `agent:{a['role']}` (or let scripts/dispatch.py do it).\n\n"
            "<!-- created-by: scripts/alignment.py -->\n"
            f"<!-- key: docs/alignment/{name}#{a['n']} -->\n")
    return title, body


def main(argv):
    usage = __doc__.strip().split("\n\n")[1]
    if len(argv) == 3 and argv[1] == "follow-ups" and argv[2]:
        lines = follow_ups(argv[2].removeprefix("agent:"))
        if lines:
            print("## Open follow-up actions for your role (docs/alignment/)\n\n"
                  "Alignment entries still open that list an action for your role. If your task does one\n"
                  "of them, tick its box (`- [x]`) in the entry, in the same branch as your change; if it\n"
                  "was the entry's last unticked box, also set `status: resolved` and write the Resolution\n"
                  "(docs/agents/alignment.md). Leave the boxes your task does not do as they are.\n")
            print("\n".join(lines))
        return 0
    if len(argv) >= 2 and argv[1] == "audit" and (len(argv) == 2 or argv[2] == "--apply"):
        from agentteam import config
        apply, only = len(argv) > 2, {os.path.basename(x) for x in argv[3:]}
        trk = config.tracker(config.load())
        rows, resolve = audit(trk.issues())
        todo = [(n, a) for n, a, s in rows if s == "no task" and (not only or n in only)]
        if not rows and not resolve:
            print("No open alignment entry has an action left.")
            return 0
        by = {}
        for n, a, s in rows:
            by.setdefault(n, []).append(f"  {a['line'][:110]}\n      -> {s}")
        for n, lines in by.items():
            print(f"docs/alignment/{n}\n" + "\n".join(lines))
        if resolve:
            print(f"\nEvery action ticked, still open ({len(resolve)}): set `status: resolved` and write the Resolution.")
            print("\n".join(f"  docs/alignment/{n}" for n in resolve))
        if not apply:
            n = sum(s == "no task" for _, _, s in rows)
            print(f"\nActions no task covers: {n}." + (" Tick the ones already done, or run with --apply "
                                                     "[<entry> ...]: one `request` issue each." if n else ""))
            return 0
        failed = 0
        for n, a in todo:
            title, body = issue_text(n, a)
            try:
                i = trk.create_issue(title, trk.format_body(body))
                try:
                    trk.add_label(i, core.REQUEST)
                except core.Unsupported:
                    print(f"{i.id}: add the label `{core.REQUEST}` by hand", file=sys.stderr)
                print(f"created {i.id}  {title}")
            except core.TrackerError as e:
                failed += 1
                print(f"could not create the issue for docs/alignment/{n} action {a['n']}: {e}", file=sys.stderr)
        print(f"\nCreated {len(todo) - failed} request issue(s); dispatch starts them like tasks.")
        return 1 if failed else 0
    print(usage, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
