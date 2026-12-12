# Viewer (viz-web)

Requirements: VR-21 to VR-25 and VR-57 ([README](README.md#traceability)).
Source: `project.md` > Core flows 5 and 6, Screens (Viewer), Non-functional
(accessibility), `docs/design/viewer.md`, `docs/design/trajectory-export.md`,
`services/viz-web/server/openapi.yaml`.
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
