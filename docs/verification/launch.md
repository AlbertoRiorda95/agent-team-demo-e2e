# Launch (api, `POST /launches`)

Requirements: VR-1 to VR-8 ([README](README.md#traceability)). Source:
`project.md` > Core flows 1, `docs/design/launch-intake.md`,
`docs/api/openapi.yaml`. Shortcuts: [setup.md](setup.md#shortcuts-used-by-the-other-chapters).

Start with no launch accepted in the last 300 s (a fresh `docker compose down
-v && docker compose up -d`, or wait for the window).

### launch#1 A valid launch is accepted (202)
```sh
curl -s -i -X POST "$API/launches" -H 'content-type: application/json' -d "$REF"
```
Expected: status `202`; body JSON with `launch_id` (a UUID) and
`accepted_at` (RFC 3339). Keep the id: `ID=<launch_id>`.

### launch#2 The accepted launch is on NATS with the config snapshot
```sh
nats_cli stream get LAUNCHES --last-for launches.accepted
```
Expected: one message on `launches.accepted` with the header
`Nats-Msg-Id: <ID>`; the binary payload contains the text of `$ID`.

### launch#3 A second launch in the window is rejected (429)
Within 300 s of launch#1:
```sh
curl -s -i -X POST "$API/launches" -H 'content-type: application/json' -d "$REF"
sleep 5
curl -s -i -X POST "$API/launches" -H 'content-type: application/json' -d "$REF"
```
Expected for both: status `429`, `content-type: application/problem+json`, a
`Retry-After` header equal to `retry_after_s` of the body, `1 <= retry_after_s
<= 300`. The second `retry_after_s` is at least 4 lower than the first: the
rejected request did not restart the window.

### launch#4 A wrong format lists every bad field (422)
```sh
curl -s -i -X POST "$API/launches" -H 'content-type: application/json' \
  -d '{"mass_kg":0,"position":{"x_m":0,"y_m":0,"z_m":-1},"azimuth_deg":360,"elevation_deg":90,"force_n":500,"burn_duration_s":2}'
```
Expected: status `422`, `content-type: application/problem+json`; `errors[].field`
holds exactly `/mass_kg`, `/position/z_m`, `/azimuth_deg`, `/elevation_deg`.
Sent inside the window it is still `422`, not `429` (format first).

### launch#5 The window survives an api restart
Within 300 s of launch#1:
```sh
docker compose restart api && sleep 5
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API/launches" -H 'content-type: application/json' -d "$REF"
```
Expected: `429` (the window is in the NATS KV bucket, not in the process).

### launch#6 NATS down answers 503 and recovers without a restart
```sh
docker compose stop nats
curl -s -i -X POST "$API/launches" -H 'content-type: application/json' -d "$REF"
docker compose start nats && docker compose up nats-init && sleep 15
curl -s -o /dev/null -w '%{http_code}\n' "$API/healthz"
```
Expected: while NATS is stopped, status `503` with
`content-type: application/problem+json`; after the start, `/healthz` answers
`200` with no restart of api (`docker inspect -f '{{.State.StartedAt}}'
agent-team-demo-e2e-api-1` is the same before and after). On compose the
restart of NATS also empties the launch window (see
[setup.md](setup.md#shortcuts-used-by-the-other-chapters)).

### launch#7 A launch after the window is accepted
At least 300 s after launch#1:
```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API/launches" -H 'content-type: application/json' -d "$REF"
```
Expected: `202`.
