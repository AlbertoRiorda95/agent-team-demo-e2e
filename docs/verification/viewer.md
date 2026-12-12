# Viewer (viz-web)

Requirements: VR-21 to VR-25, VR-57 and VR-58 ([README](README.md#traceability)).
Source: `project.md` > Core flows 5 and 6, Screens (Viewer), Non-functional
(accessibility), `docs/design/viewer.md`, `docs/design/trajectory-export.md`,
`docs/design/trajectory-compare.md`, `services/viz-web/server/openapi.yaml`.
Shortcuts: [setup.md](setup.md#shortcuts-used-by-the-other-chapters).

The UI: `http://127.0.0.1:3001/` (the built UI served by the server). State
names are those of `docs/design/viewer.md` > Screens and states.

### viewer#1 The live stream replays the latest trajectory and pushes new ones
```sh
curl -s -N --max-time 5 "$VIZ/api/live" | grep -E '^(event|id):'
```
Expected: `event: bus` (data `{"nats":"connected"}`); after at least one
computed trajectory, also `event: trajectory` with `id: <launch_id of the
latest>`. Keep a second `curl -s -N "$VIZ/api/live"` open and send a launch:
a new `event: trajectory` with the new id arrives.

### viewer#2 Live view, playback and readout (UI)
After a reference launch, open `http://127.0.0.1:3001/`:
1. The header shows "Trajectory viewer" and the badge "Live"; the 3D scene
   shows the polyline, burn segment amber, ballistic segment cyan.
2. Play: the readout t grows and "sample #n of 1661" advances; Pause stops it.
3. Rewind: t is 0.00 s, sample #1 (or #0, as labelled in the readout).
4. Drag the scrubber: the readout and the highlighted row of the sample table
   follow.
5. Speed 4×: playback of the whole flight lasts about 4 s (16.6 s / 4).
6. The sample table lists the samples (seq, t, x, y, z, vx, vy, vz, phase), 100
   per page.

### viewer#3 A new live trajectory replaces the latest (UI)
With the viewer open on Live, send a launch after the window. Expected: the
toast "New trajectory <first 8 characters of the id> at <hh:mm:ss>: playback
reset to 0"; the focus does not move.

### viewer#4 History list and trajectory over REST
```sh
curl -s "$VIZ/api/launches?limit=2" | jq '{n: (.items | length), next_cursor, first: .items[0].launch_id}'
curl -s -o /dev/null -w '%{http_code}\n' "$VIZ/api/launches/$ID/trajectory"
curl -s -o /dev/null -w '%{http_code}\n' "$VIZ/api/launches/00000000-0000-4000-8000-000000000000/trajectory"
curl -s -o /dev/null -w '%{http_code}\n' "$VIZ/api/launches/not-a-uuid/trajectory"
```
Expected: the newest launches first, at most 2, `next_cursor` set when there
are more; `200`, `404`, `400`.

### viewer#5 History in the UI
Switch to History: the list shows received at, mass, force, elevation,
azimuth, burn, flight time, range, max height, end reason, newest first.
Select a row by click, and another with the keyboard (Tab to it, Enter): the
3D scene loads it.

### viewer#6 Live disconnected
```sh
docker compose stop nats
curl -s -N --max-time 3 "$VIZ/api/live" | grep -A1 '^event: bus'
docker compose start nats && docker compose up nats-init
```
Expected: data `{"nats":"disconnected"}` while NATS is stopped. In the UI the
badge "Live disconnected" shows over the current trajectory, which still
plays; it clears within 15 s of the start.

### viewer#7 History error state
```sh
docker compose stop postgres
curl -s -i "$VIZ/api/launches" | head -1
curl -s -i "$VIZ/api/launches/$ID/export?format=csv" | head -1
docker compose start postgres
```
Expected: `HTTP/1.1 503` for both (the export too, `application/problem+json`); in the UI, History shows the error message with
Retry, and Retry loads the list once PostgreSQL is back.

### viewer#8 Empty states
On a fresh system (`docker compose down -v && docker compose up -d`, no
launch yet): Live shows "Waiting for the first trajectory"; History shows "No
stored launches yet".

### viewer#9 Export of a stored launch as CSV and JSON
Source: `docs/design/trajectory-export.md`. After a reference launch is stored
(storage#1; `ID` its id; it has 1661 samples, propagation#1):
```sh
curl -s -D - -o /tmp/export.json "$VIZ/api/launches/$ID/export?format=json" | grep -iE '^(HTTP|content-type|content-disposition)'
diff <(curl -s "$VIZ/api/launches/$ID/trajectory" | jq -S .) <(jq -S . /tmp/export.json) && echo same
jq -r '[keys_unsorted[0], keys_unsorted[-1], (.samples | length), .accepted_at] | @tsv' /tmp/export.json
curl -s -D - -o /tmp/export.csv "$VIZ/api/launches/$ID/export?format=csv" | grep -iE '^(HTTP|content-type|content-disposition)'
grep -c '^# ' /tmp/export.csv; grep '^# ' /tmp/export.csv | cut -d= -f1 | tr -d '\r' | paste -sd' '
grep -vc '^# ' /tmp/export.csv; grep -c $'\r$' /tmp/export.csv; wc -l < /tmp/export.csv
grep -v '^# ' /tmp/export.csv | sed -n '1p;2p;$p'
grep -v '^# ' /tmp/export.csv | tail -n +2 | cut -d, -f9 | tr -d '\r' | sort | uniq -c
grep -m1 '^# sample_count=' /tmp/export.csv
for q in "format=xml" "" ; do curl -s -o /dev/null -w '%{http_code} %{content_type}\n' "$VIZ/api/launches/$ID/export?$q"; done
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' "$VIZ/api/launches/not-a-uuid/export?format=csv"
curl -s -D - -o /dev/null "$VIZ/api/launches/00000000-0000-4000-8000-000000000000/export?format=json" | grep -iE '^(HTTP|content-type|content-disposition)'
```
Expected:
1. JSON: `200`, `content-type: application/json...`, `content-disposition:
   attachment; filename="trajectory-<ID in lowercase>-<YYYYMMDD>.json"`, where
   `YYYYMMDD` is the UTC date of `accepted_at` (the stored `received_at`; the
   fourth field of the `jq` line, a `Z` timestamp).
2. `same`: the export JSON is the body of `/trajectory`; its first key is
   `launch_id`, its last `samples`, with 1661 samples.
3. CSV: `200`, `content-type: text/csv; charset=utf-8`, the same file name with
   `.csv`.
4. 20 parameter lines, in this order: `# launch_id # accepted_at # computed_at
   # mass_kg # position_x_m # position_y_m # position_z_m # azimuth_deg
   # elevation_deg # force_n # burn_duration_s # propagation_time_s
   # sample_step_s # gravity_mps2 # config_version # end_reason
   # flight_time_s # max_height_m # range_m # sample_count`.
5. 1662 lines that are not parameter lines (the header and 1661 rows); 1682
   lines in all, and 1682 of them end with CR (CRLF everywhere).
6. The header `seq,t_s,x_m,y_m,z_m,vx_mps,vy_mps,vz_mps,phase`; the first row
   starts with `0,0,0,0,0,` (seq, t, x, y, z of the launch point), the phase
   column holds only `burn` and `ballistic`, and the last row starts with
   `1660,` and ends with `,ballistic`; `# sample_count=1661`; `# end_reason=END_REASON_GROUND`
   among the parameter lines.
7. `400 application/problem+json` twice (`format=xml`, no `format`), `400
   application/problem+json` for the bad id, and `404`
   `application/problem+json` with no `content-disposition` for the unknown id.

PostgreSQL down gives 503 on the export too: viewer#7.

### viewer#10 Export in the UI
With the system up and a stored launch, open the viewer:
1. On Live, and in History before a launch is selected, there is no
   "Download CSV" nor "Download JSON".
2. In History select the reference launch. Once its trajectory is loaded, the
   Summary panel shows "Download CSV" and "Download JSON" side by side.
3. Activate "Download CSV" (click, or Tab to it and Enter): while it runs the
   button reads "Preparing…" and is disabled; the browser saves
   `trajectory-<id>-<YYYYMMDD>.csv`, the name of viewer#9; the button reads
   "Download CSV" again and keeps the focus. The same for "Download JSON"
   (`.json`). The saved files equal those of viewer#9 (`cmp`).
4. Error: keep the launch selected, run `docker compose stop postgres`, then
   activate "Download CSV". No file is saved; under the buttons "Download
   failed: <detail>" shows, in the danger colour with an icon, and a screen
   reader announces it (polite live region). `docker compose start postgres`,
   activate it again: the file is saved and the error goes away.
5. At 320 px wide the two buttons stack, with no horizontal scroll.

### viewer#11 Compare two stored launches (UI)
Source: `docs/design/trajectory-compare.md`. Two stored launches with
different flight times: the reference launch (A, 1661 samples, 16.6 s,
propagation#1) and, after the window, the same launch at 30° elevation (B,
a shorter flight):
```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API/launches" -H 'content-type: application/json' -d "$REF"
sleep 300
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API/launches" -H 'content-type: application/json' -d "$(jq -c '.elevation_deg = 30' <<<"$REF")"
sleep 5
curl -s "$VIZ/api/launches?limit=2" | jq -r '.items[] | [.launch_id, .request.elevation_deg, .flight_time_s, .sample_count] | @tsv'
B=$(curl -s "$VIZ/api/launches?limit=2" | jq -r '.items[0].launch_id'); A=$(curl -s "$VIZ/api/launches?limit=2" | jq -r '.items[1].launch_id')
for id in "$A" "$B"; do curl -s "$VIZ/api/launches/$id/trajectory" | jq -c '.samples[300] | {seq, t_s, x_m, y_m, z_m, vx_mps, vy_mps, vz_mps, phase}'; done
```
Expected: `202` twice; two rows, B first (30°, `flight_time_s` below A's
16.6 s), A second (60°, 1661 samples); then sample #300 (t = 3.00 s) of A and
of B. In the viewer (`http://127.0.0.1:3001/`), from the keyboard where it
says so:
1. Live, and History before a row is selected: no "Compare" button.
2. History: select A's row. Once "sample #0 of 1661" shows, every other row
   has a "Compare" button; A's row has none. Tab to B's button: its
   accessible name is "Compare with launch <first 8 characters of B>
   received <hh:mm:ss of B's row>". Press Enter (Space on another try): focus
   stays on the button, readout B shows "Loading B…" briefly, A's Play stays
   enabled.
3. B loaded: B's line is drawn in magenta next to A's cyan line, burn part
   dashed and ballistic part solid in both, with "A" and "B" labels at the
   markers; the camera frames both. The scene's accessible name begins "3D
   view comparing A <A short id>" and names B; readouts "A · <A short id>"
   and "B · <B short id>", each with its swatch; A's row is marked "A" and
   B's "B", B's button reads "Comparing" and is disabled; the timeline reads
   "0.00 / 16.60 s" (the longer flight) and shows "Burn A" and "Burn B";
   playback is paused at t = 0; a screen reader announces "Comparing <A short
   id> with <B short id>".
4. Same t: focus the scrubber, press Shift+Right three times: t = 3.00 s in
   both readouts. Readout A shows sample #300 of 1661 and readout B sample
   #300 of B's count, and their x, y, z, vx, vy, vz and phase equal, to the 2
   decimals shown, the `samples[300]` lines of A and of B above (the values
   the single view of each launch shows at 3.00 s).
5. Press End: t = 16.60 s; readout A shows sample #1660 with no "Ended at";
   readout B holds its last sample and reads "Ended at <B's flight_time_s>
   s". Play, Pause, Rewind, the arrow keys and the speed control (4×) move
   both markers on the one clock.
6. Summary: two columns "A" and "B", the same fields, no difference column;
   "Download CSV" saves A's file (viewer#10). Toggle "Table: B": the sample
   table lists B's samples and highlights B's current row; "A" brings A's
   back.
7. "Stop comparing" (readout B): B, its readout, its band and the table
   toggle go; the camera fits A; t is kept (clamped to A's 16.60 s); focus is
   on A's row; a screen reader announces "Comparison ended".
8. Error of B: with A still selected and no comparison, run `docker compose
   stop postgres`, then "Compare" on B's row: readout B shows "Could not load
   B: <detail>" (the 503 problem of viewer#7) with Retry and "Stop
   comparing", announced by a screen reader; the scene shows A only and A
   still plays. `docker compose start postgres`, then Retry: B is shown.
9. Change B and A: "Compare" on a third row replaces B. Selecting another
   row (click or Enter) replaces A and keeps B, rewound to 0. Selecting B's
   row makes it A and ends the comparison ("Comparison ended").
10. Live and back: with A and B shown, switch to Live (no B there), then back
    to History: A and B again, paused at 0.
11. At 1280 px readout A is over readout B in the right column; at 768 px
    and 320 px one column (scene, timeline, readout A, readout B, summary,
    list, table), no horizontal scroll; every new control (Compare, Stop
    comparing, Retry, the table toggle) has a visible focus ring.
