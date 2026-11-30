# Control (control-web)

Requirements: VR-26 to VR-32 ([README](README.md#traceability)). Source:
`project.md` > Core flows 7 and 8, Screens (Control), Non-functional (secrets),
`docs/design/control-panel.md`, `services/control-web/server/openapi.yaml`.
Shortcuts: [setup.md](setup.md#shortcuts-used-by-the-other-chapters).

On compose the control-web server uses the fake kubectl adapter: start and
stop change only the simulated replicas. Real scaling is checked on minikube
([k8s#5](kubernetes.md#k8s5-start-and-stop-scale-the-real-deployments)).

The UI: `http://127.0.0.1:3002/` (the built UI served by the server).

### control#1 Status of every service
```sh
curl -s "$CTL/api/services" | jq '{bus, adapter, rows: [.services[] | "\(.name) \(.state) \(.replicas.ready)/\(.replicas.desired) controllable=\(.controllable)"]}'
```
Expected: `bus` `connected`, `adapter` `fake`; eight rows; `api`,
`propagator`, `store`, `viz-web`, `control-web` `ok`; `ros2-publisher`
`degraded` (default `.env`), `nats` `ok`, `postgres` `not_monitored`;
`postgres`, `nats` and `control-web` `controllable=false`.

### control#2 A service without heartbeat becomes unknown after 15 s
```sh
docker compose stop propagator && sleep 20
curl -s "$CTL/api/services" | jq -r '.services[] | select(.name=="propagator") | .state'
docker compose start propagator && sleep 10
curl -s "$CTL/api/services" | jq -r '.services[] | select(.name=="propagator") | .state'
```
Expected: `unknown`, then `ok`. In the UI, open before the stop, the row
turns `unknown` without a reload (the table refreshes every 5 s).

### control#3 Stop and Start with confirmation (UI)
In the browser at `http://127.0.0.1:3002/`:
1. The header shows "Bus connected" and "Simulated: no Kubernetes".
2. Click Stop on the `propagator` row: a dialog asks for confirmation. Click
   Cancel: the row is unchanged.
3. Click Stop again, then confirm: the row shows "Stopping…", then `0/0`.
4. Click Start and confirm: the row shows "Starting…", then `1/1`.
5. The `postgres` and `nats` rows show "Read-only" and no button.

The same through the API:
```sh
curl -s -X POST "$CTL/api/services/propagator/stop" | jq -c .replicas
curl -s -X POST "$CTL/api/services/propagator/start" | jq -c .replicas
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$CTL/api/services/postgres/stop"
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Origin: http://evil.example' "$CTL/api/services/propagator/stop"
```
Expected: `{"ready":0,"desired":0}`, then `{"ready":1,"desired":1}`; the
postgres stop answers `409` with a problem "postgres is read-only: it cannot
be started or stopped"; the cross-site request answers `403`.

### control#4 A propagator config change is applied and kept across a restart
```sh
curl -s -X PUT "$CTL/api/config/propagator" -H 'content-type: application/json' \
  -d '{"values":{"propagation_time_s":120,"sample_step_s":0.01}}' -w '\n%{http_code}\n'
docker compose restart propagator && sleep 10
curl -s "$CTL/api/config/propagator" | jq -c '.in_force | {config_version, values}'
```
Expected: `200` with `config_version` n; after the restart, `in_force` has
`config_version` n and `propagation_time_s` 120. The next accepted launch
carries 120 in its snapshot:
```sh
curl -s "$VIZ/api/launches?limit=1" | jq '.items[0].launch_id'     # after a new launch
```
and its trajectory JSON has `propagation_time_s` 120 in its config. Restore
60 s afterwards with the same PUT.

### control#5 An invalid config lists every bad field (422)
```sh
curl -s -X PUT "$CTL/api/config/propagator" -H 'content-type: application/json' \
  -d '{"values":{"propagation_time_s":3601,"sample_step_s":0.0001}}' -w '\n%{http_code}\n'
```
Expected: `422`, a problem body that names both `propagation_time_s` and
`sample_step_s`; `GET /api/config/propagator` still shows the earlier version.

### control#6 The DB write credentials are write-only
Needs `STORE_CONFIG_KEY` set in `.env` (setup#1). The credentials are those
of `.env`, so store keeps working:
```sh
U=$(grep ^POSTGRES_USER= .env | cut -d= -f2); P=$(grep ^POSTGRES_PASSWORD= .env | cut -d= -f2)
curl -s -X PUT "$CTL/api/config/store" -H 'content-type: application/json' \
  -d "{\"values\":{\"table_prefix\":\"\",\"db_user\":\"$U\",\"db_password\":\"$P\"}}" -w '\n%{http_code}\n'
curl -s "$CTL/api/config/store" | grep -c "$P"
docker compose logs --no-log-prefix control-web store | grep -c "$P"
docker compose exec -T store sh -c 'cat /var/lib/store/config.json 2>/dev/null || ls /var/lib/store' | grep -c "$P"
```
Expected: `200`; then `0` three times (the password is in no response, no log
and not in clear in store's local config file). In the UI the store card's
password field is empty after Save and on reload.

### control#7 A new table prefix gets its tables
```sh
curl -s -X PUT "$CTL/api/config/store" -H 'content-type: application/json' \
  -d '{"values":{"table_prefix":"demo_"}}' -w '\n%{http_code}\n'
psql_su -c "SELECT to_regclass('demo_launches') IS NOT NULL, to_regclass('demo_trajectory_samples') IS NOT NULL"
```
Expected: `200`; then `t|t`. The next stored launch is in `demo_launches`,
and `GET $VIZ/api/launches` lists it (the viz-web server follows the prefix
without a restart). Restore the empty prefix afterwards.
