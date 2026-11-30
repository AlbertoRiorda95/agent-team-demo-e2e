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

Tools: `minikube` (1.34 or newer) with the docker driver **and the docker
container runtime**, `kubectl`, Docker on the host, `curl`, `jq`, `bc`. The
`nats` CLI runs in a `nats-box` pod (the image of the `nats-init` Job), psql
in the `postgres-0` pod: nothing else is installed. The procedure is the one
of `deploy/k8s/README.md`.

### setup#m1 Cluster and environment file
```sh
minikube start --cpus 4 --memory 8g --disk-size 30g --container-runtime=docker
minikube profile list -o json | jq -r '.valid[] | select(.Name=="minikube") | .Config.KubernetesConfig.ContainerRuntime'
```
Then the `.env` file of [setup#1](#setup1-environment-file) (the same file as
compose). Expected: `minikube start` ends with "Done!"; the runtime is
`docker`. (Since minikube 1.39 the default runtime is `containerd`: pass
`--container-runtime=docker`, see the Known limits of the README.)

### setup#m2 Bring up from zero
From the repository root:
```sh
deploy/k8s/down.sh --purge 2>/dev/null   # no namespace or volume left from an earlier run
deploy/k8s/up.sh > up.log 2>&1; echo "exit $?"; tail -12 up.log
```
Expected: `exit 0`; the end of the log shows `==> ready` and the three URLs
`http://trajectory.local/`, `http://control.trajectory.local/`,
`http://api.trajectory.local/`, and the `/etc/hosts` line when it is missing.
The first run builds the six images (propagator and ros2-publisher take
several minutes each).

### setup#m3 Every pod is ready, both Jobs complete
```sh
kubectl --context minikube -n trajectory get pods -o custom-columns='NAME:.metadata.name,READY:.status.containerStatuses[*].ready,PHASE:.status.phase,RESTARTS:.status.containerStatuses[*].restartCount'
kubectl --context minikube -n trajectory get jobs -o custom-columns='NAME:.metadata.name,COMPLETE:.status.succeeded'
```
Expected: `nats-0`, `postgres-0`, two pods each of `api`, `propagator`,
`store`, `viz-web`, one each of `ros2-publisher` and `control-web`: every one
`true` and `Running`; the Job pods `Succeeded`; `nats-init 1`, `db-init 1`.

### setup#m4 The hosts resolve to the ingress; health endpoints
```sh
grep -c "^$(minikube ip) .*api.trajectory.local" /etc/hosts || \
  echo "$(minikube ip) trajectory.local control.trajectory.local api.trajectory.local" | sudo tee -a /etc/hosts
for h in api.trajectory.local trajectory.local control.trajectory.local; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "http://$h/healthz"; done
```
Expected: `200` for the three hosts.

### setup#m5 The JetStream streams exist (on the volume)
With the [minikube shortcuts](#shortcuts-on-minikube):
```sh
nats_cli stream ls --names
nats_cli stream info LAUNCHES --json | jq -r .config.storage
```
Expected: `CONFIG`, `ERRORS`, `LAUNCHES`, `TRAJECTORIES` (and
`KV_launch_window` once the api has started); storage `file` (compose:
`memory`).

### setup#m6 Every service sends its heartbeat, from every replica
```sh
curl -s "$CTL/api/services" | jq -r '.services[] | "\(.name) \(.state) \(.replicas.ready)/\(.replicas.desired) instances=\(.instances | length)"'
```
Expected (after 10 s): the states of [setup#6](#setup6-every-service-sends-its-heartbeat);
`api`, `propagator`, `store`, `viz-web` `2/2 instances=2`;
`ros2-publisher`, `control-web` `1/1 instances=1`; `nats` and `postgres`
`1/1 instances=0`.

### setup#m7 A second run changes nothing
```sh
kubectl --context minikube -n trajectory get pods -l 'app.kubernetes.io/name notin (nats-init,db-init)' -o name | sort > /tmp/pods-before
deploy/k8s/up.sh --skip-build > up2.log 2>&1; echo "exit $?"
kubectl --context minikube -n trajectory get pods -l 'app.kubernetes.io/name notin (nats-init,db-init)' -o name | sort > /tmp/pods-after
diff /tmp/pods-before /tmp/pods-after && echo same
```
Expected: `exit 0`, `same`: no deployment or StatefulSet restarted (only the
two init Jobs ran again, as `deploy/k8s/README.md` says).

### Shortcuts on minikube
After `kubectl --context minikube -n trajectory run nats-box …` below, the
other chapters run unchanged with these definitions instead of the compose
ones:
```sh
k() { kubectl --context minikube -n trajectory "$@"; }
API=http://api.trajectory.local
VIZ=http://trajectory.local
CTL=http://control.trajectory.local
k run nats-box --restart=Never --env NATS_URL=nats://nats:4222 \
  --image natsio/nats-box:0.20.2-nonroot@sha256:d00bffed51ea1a29e58852698bde37020d306af55585882f88dbcf09dd86f5fe \
  --command -- sleep infinity && k wait --for=condition=Ready pod/nats-box
nats_cli() { k exec -i nats-box -- nats "$@"; }
psql_su() { k exec -i postgres-0 -- sh -c 'exec psql -U "$POSTGRES_USER" -d trajectory -At "$@"' sh "$@"; }
REF='{"mass_kg":10,"position":{"x_m":0,"y_m":0,"z_m":0},"azimuth_deg":45,"elevation_deg":60,"force_n":500,"burn_duration_s":2}'
```
`nats-box` is not part of the system (`down.sh` leaves it): `k delete pod
nats-box` at the end. The UIs: the viewer at `http://trajectory.local/`, the
control panel at `http://control.trajectory.local/`.

Where a chapter uses a compose command, use its minikube form:
| Compose | Minikube |
|---|---|
| `docker compose stop <service>` | `k scale deployment/<service> --replicas=0` |
| `docker compose start <service>` | `k scale deployment/<service> --replicas=<default>` (k8s#1), then `k rollout status deployment/<service>` |
| `docker compose restart <service>` | `k rollout restart deployment/<service> && k rollout status deployment/<service>` (new pods: a fresh `emptyDir`, the config comes from the stream) |
| `docker compose stop nats` / `postgres` | `k scale statefulset/nats --replicas=0` / `statefulset/postgres` |
| `docker compose start nats` + `docker compose up nats-init` | `k scale statefulset/nats --replicas=1 && k rollout status statefulset/nats` (no nats-init: the streams and the window are on the volume) |
| `docker compose start postgres` | `k scale statefulset/postgres --replicas=1 && k rollout status statefulset/postgres` |
| `docker compose ps` | `k get pods` (`RESTARTS` and the pod names replace `StartedAt`) |
| `docker compose logs --no-log-prefix <service>` | `for p in $(k get pods -l app.kubernetes.io/name=<service> -o name); do k logs "$p"; done` |
| `docker compose logs --no-log-prefix` (all) | `for p in $(k get pods -o name); do k logs "$p" --all-containers; done` |
| `docker compose exec -T store sh -c '…'` | `for p in $(k get pods -l app.kubernetes.io/name=store -o name); do k exec "$p" -- sh -c '…'; done` |
| `docker compose exec -T -e PGPASSWORD=… postgres psql -h 127.0.0.1 -U viz_web …` | `k exec -i postgres-0 -- env PGPASSWORD=… psql -h 127.0.0.1 -U viz_web …` |
| the ROS2 sibling container of ros2#2 | `k run ros2-echo --rm -i --restart=Never --image trajectory/ros2-publisher:dev --image-pull-policy Never --env ROS_DOMAIN_ID=0 --env ROS_HOME=/tmp/ros --command -- bash -c '…'` (same command) |

Differences to expect on minikube: with two replicas the per-instance
heartbeats and config confirmations come from two pods; a NATS restart keeps
the streams, the window and the config history (file storage on the PVC);
viz-web pods leave the Service while their NATS subscription is down
(readiness) and are restarted by their liveness probe only after 1 min.
