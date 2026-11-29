# Setup

How to bring the system up from zero before running the other chapters. Run
every command from the repository root. Each step lists a command and the
expected result; the result is a pass only if it matches.

## Compose

Tools: Docker with Compose v2, `curl`, `jq`, `python3`. The `nats` CLI runs
from the `nats-box` image (`natsio/nats-box`) that `compose.yml` already uses,
so nothing extra is installed.

### setup#1 Environment file
```sh
cp .env.example .env
sed -i "s|^STORE_CONFIG_KEY=.*|STORE_CONFIG_KEY=$(openssl rand -base64 32)|" .env
```
Expected: `.env` exists; `grep -c '^STORE_CONFIG_KEY=.\+' .env` prints `1`.

### setup#2 Start from zero
```sh
docker compose down -v          # no volumes left from an earlier run
docker compose up -d --build
```
Expected: the command ends with exit code 0.

### setup#3 Every container is running
```sh
docker compose ps -a --format '{{.Service}} {{.State}} {{.ExitCode}}'
```
Expected: `nats`, `postgres`, `api`, `propagator`, `ros2-publisher`, `store`,
`viz-web`, `control-web` are `running`; `nats-init` and `db-init` are `exited`
with exit code `0`.

### setup#4 Health endpoints
```sh
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8000/healthz   # api
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/healthz   # viz-web server
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3002/healthz   # control-web server
```
Expected: `200` three times.

### setup#5 The JetStream streams exist
```sh
docker compose run --rm -T --no-deps --entrypoint nats nats-init stream ls --names
```
Expected: the list holds `CONFIG`, `ERRORS`, `LAUNCHES`, `TRAJECTORIES`.
(`nats-init` is the `nats-box` service of `compose.yml`, with `NATS_URL` set;
`--entrypoint nats` runs the CLI instead of its init script.)

### setup#6 Every service sends its heartbeat
```sh
curl -s http://127.0.0.1:3002/api/services | jq -r '.services[] | "\(.name) \(.state)"'
```
Expected (after 10 s): `api`, `propagator`, `store`, `viz-web`, `control-web`
and `nats` are `ok`; `ros2-publisher` is `degraded` (no ROS2 network in the
default `.env`, see [ros2.md](ros2.md)); `postgres` is `not_monitored` (it
sends no heartbeat). No service is `unknown`.

## Shortcuts used by the other chapters
```sh
API=http://127.0.0.1:8000
VIZ=http://127.0.0.1:3001
CTL=http://127.0.0.1:3002
nats_cli() { docker compose run --rm -T --no-deps --entrypoint nats nats-init "$@"; }
psql_su() { docker compose exec -T postgres psql -U "$(grep ^POSTGRES_USER= .env | cut -d= -f2)" -d trajectory -At "$@"; }
```

The reference launch, used wherever a chapter says "the reference launch"
(closed-form values in [propagation.md](propagation.md#reference-values)):
```sh
REF='{"mass_kg":10,"position":{"x_m":0,"y_m":0,"z_m":0},"azimuth_deg":45,"elevation_deg":60,"force_n":500,"burn_duration_s":2}'
```

Every accepted launch opens the global 300 s window (VR-3): a chapter that
needs a second accepted launch says "wait for the window", that is
`sleep 300` after the previous 202.

On compose JetStream keeps its data in memory (`compose.yml`, service `nats`):
a NATS restart loses the streams, the launch window and the config history.
After every `docker compose start nats` (or `restart nats`) run
`docker compose up nats-init` to create the streams again; until then
propagator and ros2-publisher report `degraded` "consumer missing".

## Minikube
From zero on minikube (`deploy/k8s/up.sh`, kubernetes-deployment): added
with the Kubernetes chapter by verification row 2 (issue #153). `deploy/k8s/`
is not on `main` yet.
