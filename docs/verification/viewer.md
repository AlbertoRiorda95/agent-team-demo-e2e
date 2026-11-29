# Viewer (viz-web)

Requirements: VR-21 to VR-25 ([README](README.md#traceability)). Source:
`project.md` > Core flows 5 and 6, Screens (Viewer), Non-functional
(accessibility), `docs/design/viewer.md`, `services/viz-web/server/openapi.yaml`.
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
docker compose start postgres
```
Expected: `HTTP/1.1 503`; in the UI, History shows the error message with
Retry, and Retry loads the list once PostgreSQL is back.

### viewer#8 Empty states
On a fresh system (`docker compose down -v && docker compose up -d`, no
launch yet): Live shows "Waiting for the first trajectory"; History shows "No
stored launches yet".
