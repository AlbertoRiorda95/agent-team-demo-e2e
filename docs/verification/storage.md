# Storage (store, PostgreSQL)

Requirements: VR-14 to VR-18 ([README](README.md#traceability)). Source:
`project.md` > Core flows 3 and 6, Integrations (PostgreSQL), Domain model,
`docs/design/persistence.md`. Shortcuts: [setup.md](setup.md#shortcuts-used-by-the-other-chapters).

### storage#1 A computed trajectory is stored with every sample
After a reference launch (`ID` its id):
```sh
psql_su -c "SELECT status, end_reason, (SELECT count(*) FROM trajectory_samples s WHERE s.launch_id = l.id) FROM launches l WHERE id = '$ID'"
nats_cli stream get TRAJECTORIES --last-for trajectories.stored
```
Expected: one row `stored|ground|1661` (the sample count of
[propagation#1](propagation.md#propagation1-the-reference-launch-matches-the-closed-form));
the last `trajectories.stored` message has `Nats-Msg-Id: <ID>:stored`.

### storage#2 One launch is stored once
```sh
psql_su -c "SELECT count(*) FROM launches WHERE id = '$ID'"
docker compose restart store && sleep 10
psql_su -c "SELECT count(*) FROM launches WHERE id = '$ID'"
```
Expected: `1` both times (a restart redelivers nothing new; a redelivered
message is stored once: the automated test of VR-15 sends the same message
twice).

### storage#3 PostgreSQL down: the trajectory waits, then is stored
After the window, with no restart of store:
```sh
docker compose stop postgres
curl -s -X POST "$API/launches" -H 'content-type: application/json' -d "$REF"      # keep ID2
sleep 5
curl -s -o /dev/null -w '%{http_code}\n' "$VIZ/api/launches"
curl -s "$CTL/api/services" | jq -r '.services[] | select(.name=="store") | "\(.state) \(.detail)"'
docker compose start postgres && sleep 20
psql_su -c "SELECT status FROM launches WHERE id = '$ID2'"
```
Expected: 202; while PostgreSQL is stopped the history answers `503` and store
is `degraded`; after the start, the row of `ID2` is `stored`, and store is
`ok` again without a restart.

On minikube (two store replicas): poll the store row every 5 s for up to 60 s
after the `POST` instead of the single `sleep 5`, since a connection attempt to
a Service without an endpoint can take about 10 s to fail; after the start,
check every instance (`.instances[] | "\(.instance) \(.state)"`): each must be
`ok` again.

### storage#4 The viewer's database user is read-only
```sh
docker compose exec -T -e PGPASSWORD="$(grep ^VIZ_WEB_DB_PASSWORD= .env | cut -d= -f2)" postgres \
  psql -h 127.0.0.1 -U viz_web -d trajectory -At \
  -c "SELECT count(*) FROM launches" \
  -c "DELETE FROM launches"
```
Expected: the `SELECT` prints a number; the `DELETE` fails with
`ERROR:  permission denied for table launches`.
