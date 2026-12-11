---
feature: trajectory-export
ready: yes
updated: 2026-12-11
owner: designer
milestone: M8
features: trajectory-export
---

# Trajectory export: download a stored trajectory as CSV or JSON

## Goal
The operator downloads a stored trajectory from the History view of the
viewer, as CSV (the samples, for a spreadsheet or a plotting script) or as
JSON (the whole `TrajectoryComputed`, to reload it with the proto library).
Both files carry the launch parameters first, then every stored sample.
It works when: with a launch selected in History, "Download CSV" and
"Download JSON" each save `trajectory-<launch_id>-<YYYYMMDD>.<ext>`; the CSV
starts with the launch parameters as `#` comment lines, then one row per
sample; the JSON decodes with `fromJson` to the same message as
`GET /api/launches/{id}/trajectory`.

## Out of scope
- Export from the Live view: the latest trajectory may not be stored yet.
- Exporting several launches at once, or the history list itself.
- Other formats (Excel, Parquet, MAT, KML...).
- Importing a file back into the viewer.
- Any write to the database: the server reads with the `viz_web` read-only user (viewer.md).
- A size limit or sampling of the export: every stored sample is exported.

## User flows
1. **Download.** In History the operator selects a launch; once its
   trajectory is loaded, the Summary panel shows "Download CSV" and
   "Download JSON". Activating one fetches
   `GET /api/launches/{id}/export?format=csv|json`; while it runs the button is
   busy ("Preparing…", disabled, `aria-busy`); on success the page saves the
   Blob with an `<a download>` under the file name of the response's
   `Content-Disposition` (`trajectory-<launch_id>-<YYYYMMDD>.<csv|json>`), and
   the button returns to its default state.
2. **Error.** 404 (launch no longer in the tables of the prefix in force),
   503 (PostgreSQL unreachable) or a network error: no file is saved; an
   inline error under the buttons says "Download failed: <problem detail>"
   and is mirrored in the polite live region; the buttons are usable again
   (retry = activate again).

Edge cases:
- One-sample trajectory (no lift-off): the CSV has the parameter lines, the header and one row.
- 100000 samples (the contract's cap): the CSV is about 12 MB, the JSON about
  15 MB; no limit beyond the stored samples; the server builds the body in
  memory, as the trajectory route does.
- The table prefix changes between selection and download: the export reads
  the prefix in force, so it may answer 404 (shown as an error).
- The launch date in the file name is the UTC date of `received_at`
  (`accepted_at` in the JSON): a launch at 00:30 Rome time on 2 Dec
  (23:30 UTC on 1 Dec) is named `…-20261201`.
- Two downloads at once (CSV then JSON quickly): each button has its own busy
  state; both complete.

## Screens and states
| Screen / component | States | Notes |
|---|---|---|
| Export actions (in the Summary panel, History only) | hidden (Live, or no trajectory loaded), default, busy, error | two secondary buttons "Download CSV", "Download JSON"; error text in `--color-danger` with an icon, under the buttons |

Responsive behavior: the two buttons sit side by side under the summary list
at 1280 and 768 px; at 320 px they stack.
Accessibility: WCAG 2.2 AA; accessible names "Download CSV", "Download JSON"
(visible text); 44 px targets; busy state with `aria-busy` and "Preparing…";
error announced through the existing polite live region; focus stays on the
button.
Tokens: only from the design system (secondary button); new tokens proposed here: none.

## Data and API
Entities and fields: no new entity; the stored launch and its samples
(`<prefix>launches`, `<prefix>trajectory_samples`), read only.

Contract changes, `services/viz-web/server/openapi.yaml` (backend), version 0.4.0:
- `GET /api/launches/{id}/export?format=csv|json`:
  - `format=json`: 200 `application/json`, the same body as
    `GET /api/launches/{id}/trajectory` (proto3 JSON, proto field names,
    enums as names, every field present). `toJson` writes the fields in
    field-number order, so the parameters (`launch_id`, `accepted_at`,
    `computed_at`, `request`, `config`, `end_reason`, `flight_time_s`,
    `max_height_m`, `range_m`) come first and `samples` last.
  - `format=csv`: 200 `text/csv; charset=utf-8`, UTF-8 without BOM, CRLF
    line ends, `,` separator, `.` decimal separator. First the launch
    parameters, one comment line each, `# <name>=<value>`, in this order:
    `launch_id`, `accepted_at`, `computed_at` (RFC 3339 UTC, as in the JSON),
    `mass_kg`, `position_x_m`, `position_y_m`, `position_z_m`, `azimuth_deg`,
    `elevation_deg`, `force_n`, `burn_duration_s`, `propagation_time_s`,
    `sample_step_s`, `gravity_mps2`, `config_version`, `end_reason`
    (`END_REASON_GROUND` | `END_REASON_TIME_LIMIT`), `flight_time_s`,
    `max_height_m`, `range_m`, `sample_count`. Then the header row
    `seq,t_s,x_m,y_m,z_m,vx_mps,vy_mps,vz_mps,phase` and one row per sample
    in `seq` order, `phase` as `burn` | `ballistic`. Numbers in the shortest
    form that round-trips the double (JavaScript `String(number)`), so they
    are exact. Nothing needs quoting (numbers, fixed words, UUIDs, timestamps).
  - Both with `Content-Disposition: attachment;
    filename="trajectory-<launch_id>-<YYYYMMDD>.<csv|json>"`: launch_id
    lowercase, the date the UTC date of the stored `received_at`.
  - Data: the same read-only query as the trajectory route
    (`BrowseHistory.getTrajectory`), which already returns the request, the
    config snapshot, the results and the samples; no new SQL, no new grant.
  - 400 when `id` is not a UUID or `format` is missing or not `csv`/`json`;
    404 unknown launch; 503 PostgreSQL unreachable; `application/problem+json`
    as the other history routes.
- Breaking for existing clients: no (a new route).

## Acceptance criteria
- [ ] `GET /api/launches/{id}/export?format=json` returns the same JSON as `GET /api/launches/{id}/trajectory` for the same id, its keys with the parameters before `samples`, with `Content-Disposition: attachment; filename="trajectory-<id>-<YYYYMMDD>.json"` (UTC date of `received_at`).
- [ ] `format=csv` returns `text/csv; charset=utf-8` and the same file name with `.csv`: the 20 `# <name>=<value>` lines in the order of the contract, then the header row and one row per stored sample in seq order, CRLF line ends; parsing it back gives the stored parameters and samples exactly (doubles equal).
- [ ] A launch received at 23:30:00Z on 2026-12-01 is named `…-20261201`; one at 00:30:00+01:00 on 2026-12-02 is also `…-20261201` (UTC).
- [ ] Bad id or format (missing, `xml`): 400; unknown id: 404; PostgreSQL stopped: 503; each `application/problem+json`.
- [ ] The `viz_web` user is the only DB user the route uses (no new grant).
- [ ] In History with a launch loaded, "Download CSV" and "Download JSON" save the files under the `Content-Disposition` names; they are not shown in Live or before a trajectory is loaded.
- [ ] While a download runs its button is busy; a 404/503 shows "Download failed: <detail>" inline and in the live region, and no file is saved.
- [ ] Every sample is exported: a 100000-sample trajectory gives 100000 CSV rows and 100000 JSON samples.
- [ ] The export actions pass axe at 768 and 1280 px, have no horizontal scroll at 320 px, and work from the keyboard.

## Test seams
- Server: `GET /api/launches/{id}/export` through Fastify with a fake history repository (Vitest): catches the format parameter, the CSV encoding (comment lines, header, order, number form, CRLF, phase names), the JSON key order, the file name and its UTC date, the headers, status codes and problem bodies; misses the SQL.
- Integration: the same route against PostgreSQL (Testcontainers) with the store migrations and the `viz_web` user: catches that the export reads the stored rows with the read-only user and round-trips the values; misses the browser.
- CSV encoder and file name (Vitest, pure functions): a one-sample and a multi-sample trajectory, numbers like 0.1, 1e-7 and negative zero, the parameter lines; the UTC date around midnight.
- UI page: the Viewer in History with Playwright + axe at 320, 768 and 1280 px, the history API and the export mocked with `page.route()`: catches the visibility, the busy and error states, the download event and its file name, keyboard and labels; misses real data.

## Reuse
- The history use case `BrowseHistory.getTrajectory` and the `pg` adapter of the viz-web server: the export reads the same trajectory (parameters, config, results, samples); no new SQL.
- `toJson` of `@bufbuild/protobuf` with the same options as the trajectory route, and `@albertoriorda95/trajectory-proto` 0.2.0 types (consumed, not changed).
- CSV: written here, a small pure encoder (numbers, fixed words, UUIDs and timestamps, nothing to quote); no new dependency.
- Download in the browser: `fetch`, `Blob`, `URL.createObjectURL` and an `<a download>` (no library); the file name from the `Content-Disposition` header (same origin, readable).
- New dependencies: none.

## Decisions
- 2026-12-11 — Export only from the History view, one launch at a time, CSV and JSON only, no import — the live trajectory may not be stored yet; roadmap scope.
- 2026-12-11 — One route `GET /api/launches/{id}/export?format=csv|json`, `format` required, `Content-Disposition: attachment`, problem+json errors as the history routes — testable with curl and a link; the roadmap's one endpoint.
- 2026-12-11 — File name `trajectory-<launch_id>-<YYYYMMDD>.<ext>`, the UTC date of `received_at` — user's request: the date in the name; UTC as everywhere in the data.
- 2026-12-11 — CSV: the launch parameters (request, config snapshot, results) first as `# <name>=<value>` lines, then the header `seq,t_s,x_m,y_m,z_m,vx_mps,vy_mps,vz_mps,phase` and every sample; comma, exact shortest round-trip numbers, CRLF, UTF-8 — user's choice: the parameters travel with the samples in one file.
- 2026-12-11 — JSON: the `/trajectory` body, which already has the parameters before `samples` (field-number order); data from the same read-only query — one encoding, decodable with `fromJson`.
- 2026-12-11 — No size limit beyond the stored samples — user's choice.
- 2026-12-11 — Browser download with fetch + Blob, "Preparing…" busy state and inline error mirrored in the live region, buttons in the Summary panel in History only — real loading and error states, testable in Playwright.
- 2026-12-11 — A `team` row adds the export check to the viewer chapter of the verification document — as gazebo-scene did; keeps the traceability complete.

## Open questions
- (none)

## Task breakdown
| # | Role | Task | Depends on | Issue |
|---|---|---|---|---|
| 1 | backend | [viz-web] Server `GET /api/launches/{id}/export` (`format=csv` or `format=json`) reusing the history use case (no new SQL): CSV encoder with the `#` parameter lines, JSON as the trajectory route, `Content-Disposition` with `trajectory-<launch_id>-<YYYYMMDD>` (UTC), problem errors, `server/openapi.yaml` 0.4.0, Vitest with a fake repository, integration on PostgreSQL with the `viz_web` user | — | - |
| 2 | frontend | [viz-web] Export actions in the History Summary: "Download CSV" / "Download JSON", fetch + Blob download named from `Content-Disposition`, "Preparing…" busy and error states with the live region, types with `openapi-typescript`, Vitest and Playwright + axe with mocks | 1 | - |
| 3 | team | [viz-web] Viewer chapter of the verification document: the export check (CSV and JSON of a stored launch) and its traceability row | 1, 2 | - |

## Readiness checklist
- [x] goal, users and out of scope agreed
- [x] every flow has its error and edge cases
- [x] every screen has empty, loading, error and success states
- [x] contract changes written, breaking changes approved by the user (none breaking)
- [x] acceptance criteria are observable
- [x] test seams agreed
- [x] reuse decided: team libraries and new dependencies named, or "none" (trajectory-proto 0.2.0 consumed; no new dependency)
- [x] task breakdown with roles and dependencies
- [x] no open questions
