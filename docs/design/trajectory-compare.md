---
feature: trajectory-compare
ready: yes              # yes only when the checklist below is complete
updated: 2026-12-12
owner: designer
milestone: M9
features: trajectory-compare
---

# Trajectory compare: overlay two stored trajectories in History

## Goal
The operator compares two stored launches in the History view of the viewer:
the trajectory already open (A) and a second one (B) drawn in the same 3D
scene, each in its own color, played on one shared timeline, each with its own
readout. It answers "how did changing force, elevation or burn change the
flight?" without switching back and forth.
It works when: with A open in History, "Compare" on another row draws B in
the scene in its own color, the camera frames both, Play moves both markers
on the same clock, and the two readouts show A and B at the same t; "Stop
comparing" returns to the single view; every state passes axe and works from
the keyboard.

## Out of scope
- Comparing in the Live view, or the live trajectory with a stored one.
- More than two trajectories at once (roadmap: "two").
- Any computed difference between the two trajectories: no delta values, delta table or difference charts; the values are only shown side by side.
- Sharing a comparison by URL or keeping it across reloads.
- Exporting B or the comparison: export stays for A (trajectory-export).
- Any server or contract change: B is read with the existing `GET /api/launches/{id}/trajectory`.
- New dependencies.

## User flows
1. **Start.** In History, with A loaded, every other row of the list shows a
   secondary "Compare" button, reachable with Tab and activated with Enter or
   Space, with the accessible name "Compare with launch <short id> received
   <hh:mm:ss>" (the row's launch, as shown in the list). Activating it fetches
   B; readout B shows its loading state; A stays playable; focus stays on the
   button.
2. **Compare.** B loads: it is drawn in the scene in its color, the camera is
   fitted to both and the grid sized to both, playback rewinds to t = 0 and
   pauses. Both start at their launch (t = 0) on one clock; the timeline runs
   from 0 to max(t_last A, t_last B). Each trajectory shows its sample at t
   (interpolated, at the shared speed, playback-interpolation); past its own
   t_last a trajectory holds its last sample and its readout says "Ended at
   <t_last> s". The polite live region says "Comparing <A short id> with
   <B short id>".
3. **Change B.** "Compare" on another row replaces B (as 1–2).
4. **Change A.** Selecting another row as usual (click or Enter) replaces A;
   B stays, rewound to 0 with the new A. Selecting B's row makes it A and ends
   the comparison.
5. **Stop.** "Stop comparing" (in readout B) removes B: the view is the
   single history view of viewer.md, the camera fitted to A, t kept (clamped
   to A's t_last); focus moves to A's row in the list; the live region says
   "Comparison ended".
6. **Leave.** Switching to Live hides the comparison; back to History shows A
   and B again, paused at 0.

Edge cases:
- B fails to load (404, 503, network): readout B shows "Could not load B: <problem detail>" with Retry and "Stop comparing"; the scene shows A only; A unaffected; the message is announced in the live region.
- A fails to load while B is shown: the scene error state of viewer.md; "Back to the list" also ends the comparison.
- B is a one-sample trajectory: its marker at its start, readout "sample #0 of 1", "Ended at 0.00 s" from t = 0; Play stays enabled when A has more samples.
- Both one-sample: Play disabled, as viewer.md.
- Very different scales (10 m vs 10 km): the camera fits the union; the small one may be tiny; "Reset view" fits both again.
- A or B at 100000 samples: both drawn in full (about 30 MB of JSON in memory in the worst case).
- Rapid "Compare" on two rows: only the last one becomes B (the earlier response is dropped), as the history selection does.
- The table prefix changes between selections: B may answer 404 (error above).
- A row added by "Load more" can be compared like the others.

## Screens and states
| Screen / component | States | Notes |
|---|---|---|
| History list | as viewer.md, plus a "Compare" button per row except A's row, hidden until A is loaded | button accessible name per flow 1; when comparing, A's row shows "A" and B's row "B" as text next to a color swatch; `aria-selected` stays on A; B's row button reads "Comparing" and is disabled |
| 3D scene | as viewer.md, plus compare | each trajectory in one hue: A `--color-accent`, B `--color-compare`; burn part dashed, ballistic part solid, in both; a marker and a trail per trajectory, "A"/"B" label sprites next to the markers; fit and Reset view on the union; `aria-label` summarizes both ("3D view comparing A … and B …") |
| Readout A | as viewer.md | header "A · <short id>" with its swatch when comparing; "Ended at <t> s" past its t_last |
| Readout B | hidden (no comparison), loading, error (message, Retry, Stop comparing), success | same fields as readout A, header "B · <short id>" with its swatch; "Stop comparing" button |
| Summary | as viewer.md; when comparing, two columns "A" and "B" | same fields, values side by side, no difference column; export actions stay for A only |
| Timeline | as viewer.md; t_last = max of both | A's burn range as now (`--color-burn`), B's burn range as a second thin band under it in `--color-compare`, with a text legend "Burn A", "Burn B"; `aria-valuetext` unchanged |
| Sample table | as viewer.md; when comparing a toggle "Table: A / B" (design-system toggle) chooses the table shown | the text alternative of each trajectory; the shown one follows its own current sample |

Responsive behavior: at 1280 px readout A over readout B in the right column,
then the summary, then the list; at 768 px one column: scene, timeline,
readout A, readout B, summary, list, table; at 320 px the same column, tables
scroll inside their own container, no horizontal scroll.
Accessibility: WCAG 2.2 AA; A/B always also in text (headers, row markers,
sprites, legend) and in the line pattern (dashed burn), never color alone;
every new control ("Compare", "Stop comparing", "Retry", the table toggle)
reachable and operable from the keyboard with a visible focus and 44 px
targets; loading, error, "Comparing…" and "Comparison ended" announced in the
existing polite live region.
Tokens: only from the design system; new token proposed here:
`--color-compare: #f472b6` (magenta) for B — about 7.3:1 on `--color-bg`
(#0b0e13), distinct in hue from accent (cyan), burn (amber), danger, warning
and ok. Added to `packages/ui-tokens/tokens.css` and to the token table of
the design-system skill by frontend; the scene reads it with
`getComputedStyle`, as the other colors.

## Data and API
Entities and fields: no new entity; two `TrajectoryComputed` from the existing
`GET /api/launches/{id}/trajectory`, decoded with the library's `fromJson`.
Contract changes: none (`services/viz-web/server/openapi.yaml` unchanged).
Breaking for existing clients: no.

## Acceptance criteria
- [ ] In History with A loaded, every row except A's has a "Compare" button whose accessible name contains that row's short launch id and received time; it is reached with Tab and activated with Enter and Space; no Compare button is shown before A is loaded or in Live.
- [ ] Activating it fetches `GET /api/launches/{B}/trajectory` once; while loading, readout B shows its loading state and A stays playable.
- [ ] With B loaded: the scene's `aria-label` names both; readout B appears with header "B · <short id>"; the timeline's t_last equals the longer flight time; playback is paused at t = 0; the live region says "Comparing <A> with <B>".
- [ ] At any t, each readout shows its own trajectory's interpolated sample at t (the same values as the single view of that launch at that t); past the shorter flight's t_last its readout shows its last sample and "Ended at <t_last> s".
- [ ] Play, Pause, Rewind, scrubbing, the arrow keys and the speed control act on both trajectories at once.
- [ ] Changing B with another row's Compare replaces B; selecting another row replaces A and keeps B; selecting B's row makes it A and ends the comparison.
- [ ] "Stop comparing" removes B, its readout, its band and the table toggle; the camera fits A; focus moves to A's row; the live region says "Comparison ended".
- [ ] B answering 404 or 503 shows "Could not load B: <detail>" with Retry and Stop comparing, announced in the live region; Retry with a good response shows B.
- [ ] Switching to Live and back to History shows A and B again, paused at 0.
- [ ] The summary shows A and B in two columns with the same fields and no difference values; the export actions download A only.
- [ ] The table toggle shows B's samples with B selected and A's with A selected.
- [ ] The scene uses `--color-accent` for A and `--color-compare` for B, burn dashed and ballistic solid in both, with "A"/"B" sprites; the new token is in `tokens.css` and has at least 3:1 contrast on `--color-bg`.
- [ ] Every compare state (B loading, error, success, B one-sample) passes axe at 768 and 1280 px, has no horizontal scroll at 320, 768 and 1280 px, and works from the keyboard.

## Test seams
- UI modules (Vitest): the compare state (select B, replace B, change A, B becomes A, stop, the stale response dropped, error and retry) with a fake history API; the shared clock (t_last = max, each trajectory's sample at t, held after its end); catches the logic; misses the drawing.
- UI page: the Viewer in History with Playwright + axe at 320, 768 and 1280 px, the history API mocked with `page.route()` (two trajectories of different flight times, a one-sample one, a 404 and a 503 for B): catches the Compare buttons and their names, keyboard use, the readouts and their values at a scrubbed t, the summary columns, the table toggle, the error and loading states, the live-region text, layout; misses WebGL pixel output (the scene is checked through its `aria-label` and the readouts) and real data.
- No server seam: the server and its contract are unchanged.

## Reuse
- History state and trajectory fetch of the viewer (`historyState.ts`, `api/history.ts`): B uses the same fetch and the same stale-response guard.
- Playback (`usePlayback`, `interpolate.ts`): one clock, the per-trajectory sample at t computed with the existing interpolation for each.
- Scene (`scene.ts`): extended to draw a second trajectory and color each one; `LineDashedMaterial` of `three` (already a dependency) for the dashed burn part.
- Readout, summary, sample table, timeline components: reused with a trajectory label and color, not duplicated.
- New dependencies: none (user's decision).

## Decisions
- 2026-12-12 — Compare only in History, two trajectories, no computed differences, no URL, export for A only — user's decision; roadmap scope.
- 2026-12-12 — B chosen with a "Compare" button per row once A is open, keyboard-operable, each with an accessible name naming its launch; selecting another row replaces A and keeps B; B's row as A ends the comparison; "Stop comparing" keeps t — user's decision: one visible action, no hidden mode.
- 2026-12-12 — One hue per trajectory, A `--color-accent`, B new token `--color-compare` (#f472b6); burn dashed and ballistic solid in both; "A"/"B" labels everywhere, never color alone — user's decision: consistent and accessible.
- 2026-12-12 — One clock from launch (t = 0), timeline to the longer flight, the shorter one held at its end with "Ended at X s" — user's decision: same-time comparison.
- 2026-12-12 — Readout A over readout B, summary in two columns, an "A / B" toggle for the sample table, B's burn range as a second band on the scrubber — user's decision.
- 2026-12-12 — No contract change and no new dependency: B uses `GET /api/launches/{id}/trajectory` and `three` — reuse, user's decision.
- 2026-12-12 — Test seams: UI modules (Vitest) and the Viewer page (Playwright + axe, API mocked); no server seam — the server and its contract are unchanged; WebGL checked through the scene's `aria-label` and the readouts.
- 2026-12-12 — One frontend task for the whole compare (token included) and one `team` task limited to the viewer chapter of the verification document — user's decision: one role per task, same shape as trajectory-export.

## Open questions
- (none)

## Task breakdown
| # | Role | Task | Depends on | Issue |
|---|---|---|---|---|
| 1 | frontend | [viz-web] Compare in History: token `--color-compare` in `packages/ui-tokens/tokens.css` and the design-system skill, per-row "Compare" buttons with accessible names, compare state (replace, change A, stop, stale responses, error/retry), scene with two trajectories (one hue each, dashed burn, A/B sprites, fit on the union), shared clock to the longer flight, readout B with its states, summary in two columns, table toggle A/B, B's burn band on the scrubber, live-region messages; Vitest and Playwright + axe with mocks | — | - |
| 2 | team | [viz-web] Viewer chapter of the verification document (`docs/verification/viewer.md`) only: the compare check (two stored launches overlaid, readouts at the same t) and its traceability row; nothing else in scope | 1 | - |

## Readiness checklist
- [x] goal, users and out of scope agreed
- [x] every flow has its error and edge cases
- [x] every screen has empty, loading, error and success states
- [x] contract changes written, breaking changes approved by the user (none)
- [x] acceptance criteria are observable
- [x] test seams agreed
- [x] reuse decided: team libraries and new dependencies named, or "none" (no new dependency)
- [x] task breakdown with roles and dependencies
- [x] no open questions
