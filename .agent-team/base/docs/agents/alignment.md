# Alignment changes

A change is an alignment change when another role relies on what you
changed: the API contract, the data model, a shared component or design
token, a route or user flow, an environment variable or port, the deployment
interface.

When you make one:
1. Copy `docs/alignment/_template.md` to
   `docs/alignment/<yyyy-mm-dd>-<task-id>.md` and fill it in, with
   `status: open`. One file per change, so parallel branches never conflict.
2. In the MR description add an `## Alignment impact` section that links the
   entry (write "none" when there is none). In CI also add the
   `alignment-needed` label to the MR.
3. Do not adapt other roles' code yourself.

What happens next depends on where you run:
- **Local session (Claude Code with subagents):** the lead
  handles it right away. First designer reviews the change against the specs,
  updates `docs/design/` if needed and writes the follow-up actions per role
  in the entry. Then the lead delegates each action to its role. Finally the
  entry gets `status: resolved` and a short resolution. The lead stops and asks
  the user only when designer sets `decision-needed: yes` (for example a
  breaking API change or a visible UX change).
- **CI (GitHub Actions, GitLab CI, Multica):** agents never start other
  agents. The entry and the label are the signal: the user reviews them and
  creates the alignment tasks, designer first, then the affected roles.
  An entry is closed by the task that does its last follow-up action: each role
  that does an action ticks its box under "Follow-up actions" (`- [x]`) in the
  same MR; the one that ticks the last box sets `status: resolved` and writes
  the Resolution (one or two lines). When designer's review finds nothing for
  anyone to adapt, designer resolves it. The task's issue rarely names the
  entry (it is often written after the issue): the agent jobs put the role's
  open follow-up actions in the prompt (`scripts/alignment.py follow-ups
  <role>`); boxes for the user and boxes that say "none" are not listed.
  `scripts/dispatch.py` lists the entries whose boxes are all ticked and that
  are still open, and counts the actions no open issue covers: no task will do
  them. `scripts/alignment.py audit` shows which; with `--apply [<entry> ...]`
  it creates one `request` issue per action (its key names the entry and the
  box), which dispatch starts like a task in the role's slot. That agent checks
  whether the action is already done, does it if not, and ticks the box.
