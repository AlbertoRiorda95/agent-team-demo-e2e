# Non-functional

Requirements: VR-33 to VR-40 ([README](README.md#traceability)). Source:
`project.md` > Core flows (Errors), Integrations, Non-functional requirements.
Shortcuts: [setup.md](setup.md#shortcuts-used-by-the-other-chapters).

### nf#1 Every service logs one JSON object per line
```sh
for s in api propagator ros2-publisher store viz-web control-web; do
  bad=$(docker compose logs --no-log-prefix "$s" | grep -v '^\s*$' | while IFS= read -r l; do printf '%s\n' "$l" | jq -e . >/dev/null 2>&1 || echo x; done | wc -l)
  echo "$s $bad"
done
```
Expected: every service prints `0` (no line that is not JSON).

### nf#2 No secret in the logs
```sh
for v in POSTGRES_PASSWORD VIZ_WEB_DB_PASSWORD STORE_CONFIG_KEY; do
  val=$(grep "^$v=" .env | cut -d= -f2-); [ -n "$val" ] && echo "$v $(docker compose logs --no-log-prefix | grep -cF -- "$val")"
done
```
Expected: `0` for each variable.

### nf#3 An invalid NATS message is rejected and reported, never passed on
```sh
before=$(nats_cli stream info ERRORS --json | jq '.state.messages')
nats_cli pub launches.accepted 'not a protobuf message'
sleep 3
nats_cli stream info ERRORS --json | jq --argjson b "$before" '.state.messages - $b'
nats_cli stream get ERRORS --last-for pipeline.errors
nats_cli stream info TRAJECTORIES --json | jq '.state.messages'
```
Expected: at least one new message on `pipeline.errors` (from propagator, and
viz-web, which also reads `launches.accepted`); the last one names the
service; the `TRAJECTORIES` message count did not change.

### nf#4 NATS down: every service degrades and recovers without a restart
```sh
docker compose stop nats && sleep 10
docker compose ps --format '{{.Service}} {{.State}}'
docker compose start nats && docker compose up nats-init && sleep 30
curl -s "$CTL/api/services" | jq -r '.services[] | "\(.name) \(.state)"'
```
Expected: while NATS is down every service container stays `running` (none
exits or restarts) and `/api/services` shows `bus` `disconnected`; after the
start, the services are back to their states of setup#6 without a restart
(the `StartedAt` of each container, `docker inspect`, is unchanged).

### nf#5 Browsers and widths (UI)
In the latest Chrome and the latest Firefox, open the viewer
(`http://127.0.0.1:3001/`) and the control panel (`http://127.0.0.1:3002/`)
at 1280 px and at 768 px wide. Expected: no horizontal scrollbar on the page,
every control reachable and readable, no console error.

### nf#6 Keyboard and accessibility (UI)
In both apps, use only the keyboard (Tab, Shift+Tab, Enter, Space, arrows).
Expected: every control is reachable, the focus is always visible, dialogs
keep the focus inside and Escape closes them. The axe checks (WCAG 2 A and
AA rules) run in the `ui` CI job (VR-39).

### nf#7 English only (UI)
Expected: every text in both apps, the API problem bodies and the logs is in
English.
