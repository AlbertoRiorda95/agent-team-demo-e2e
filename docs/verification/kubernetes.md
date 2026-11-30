# Kubernetes (minikube)

Requirements: VR-42 to VR-48 ([README](README.md#traceability)), and the
minikube side of VR-5, VR-17, VR-28. Source: `project.md` > Users and roles,
Integrations, Non-functional requirements, Roadmap M6;
`docs/design/kubernetes-deployment.md`; `deploy/k8s/README.md`.

Bring the system up first as in [setup.md](setup.md#minikube) and define the
[minikube shortcuts](setup.md#shortcuts-on-minikube). Every command runs from
the repository root, against the kubectl context `minikube`, in the namespace
`trajectory` (`k` below). Each step is one or more commands and the expected
result; it passes only if what you see matches.

Accepted launches: k8s#2, k8s#3 (ten, the window deleted between them),
k8s#4, k8s#7. Delete the window instead of waiting 300 s where the step says
so (`nats_cli kv del launch_window last -f`).

### k8s#1 Default replicas and their annotation
```sh
k get deployments -o custom-columns='NAME:.metadata.name,DESIRED:.spec.replicas,READY:.status.readyReplicas,DEFAULT:.metadata.annotations.trajectory\.local/default-replicas'
k get statefulsets -o custom-columns='NAME:.metadata.name,READY:.status.readyReplicas'
```
Expected: `api 2 2 2`, `propagator 2 2 2`, `store 2 2 2`, `viz-web 2 2 2`,
`ros2-publisher 1 1 1`, `control-web 1 1 1`; `nats 1`, `postgres 1`.

### k8s#2 Any api replica answers; one window for all replicas
With no launch accepted in the last 300 s:
```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API/launches" -H 'content-type: application/json' -d "$REF"
for p in $(k get pods -l app.kubernetes.io/name=api -o name); do
  printf '%s ' "$p"
  k exec "$p" -- python -c 'import sys,urllib.request as u
r=u.Request("http://127.0.0.1:8000/launches",data=sys.argv[1].encode(),headers={"content-type":"application/json"})
try: print(u.urlopen(r).status)
except Exception as e: print(e.code, e.headers["Retry-After"])' "$REF"
done
```
Expected: `202` through the ingress; then each of the two api pods, asked
directly on its own port, answers `429` with a `Retry-After` between 1 and
300: the window of the first launch is shared (KV `launch_window`, VR-5).

### k8s#3 Work sharing: ten launches, a propagator pod deleted mid-run, none lost
```sh
k get pods -l app.kubernetes.io/name=propagator -o name      # two pods
: > /tmp/k8s3-ids
for i in 1 2 3 4 5 6 7 8 9 10; do
  nats_cli kv del launch_window last -f >/dev/null 2>&1
  curl -s -X POST "$API/launches" -H 'content-type: application/json' -d "$REF" | jq -r .launch_id >> /tmp/k8s3-ids
  [ "$i" = 5 ] && k delete "$(k get pods -l app.kubernetes.io/name=propagator -o name | head -1)" --wait=false
  sleep 1
done
sleep 60
ids=$(sed "s/.*/'&'/" /tmp/k8s3-ids | paste -sd,)
psql_su -c "SELECT count(*), count(DISTINCT id), count(*) FILTER (WHERE status = 'stored') FROM launches WHERE id IN ($ids)"
for svc in propagator store; do for p in $(k get pods -l app.kubernetes.io/name=$svc -o name); do
  echo "$p $(k logs "$p" | grep -F -f /tmp/k8s3-ids | grep -c '"launch computed"\|"stored"')"; done; done
```
Expected: ten distinct UUIDs in `/tmp/k8s3-ids`; the query prints `10|10|10`
(every launch stored, once). The deleted pod is replaced (two propagator pods
again, one of them new). A launch the deleted pod held unacked is redelivered
to the other pod after the ack wait (30 s, `services/propagator/src/nats_pipeline.cpp`),
hence the `sleep 60`. Work sharing: the last loop prints, per pod, how many of
the ten launches it logged (`launch computed` for propagator, `stored` for
store); the pods of each service together cover the ten, and at least two
pods of each service have a count above 0 (the deleted propagator pod's logs
are gone, so count its share as the difference).

### k8s#4 A new replica and a restarted pod start with the latest config
The JetStream `CONFIG` stream is the single config source; the local file on
the pod's `emptyDir` is only a fallback.
```sh
curl -s -X PUT "$CTL/api/config/propagator" -H 'content-type: application/json' \
  -d '{"values":{"propagation_time_s":120,"sample_step_s":0.01}}' -w '\n%{http_code}\n'   # keep config_version N
k rollout restart deployment/propagator && k rollout status deployment/propagator
k scale deployment/propagator --replicas=3 && k rollout status deployment/propagator
sleep 10
k get pods -l app.kubernetes.io/name=propagator -o name
curl -s "$CTL/api/services" | jq -c '.services[] | select(.name=="propagator") | [.instances[] | {instance, config_version}]'
curl -s "$CTL/api/config/propagator" | jq -c '{in_force: .in_force.config_version, instances: [.instances[] | {instance, config_version, ok}]}'
```
Expected: the PUT answers `200` with `config_version` N and `applied: true`;
after the restart and the scale to 3, the three pod names are all new (none
from before the PUT), every heartbeat instance is one of them and reports
`config_version` N, and `instances` of the config lists each new pod with N
and `ok: true` (it also keeps the confirmations of the old pods, as sent),
and `k exec <new pod> -- cat /var/lib/propagator/config.json` shows N and
120. The new pods' `emptyDir` was empty when they started, so N
came from the stream. Then:
```sh
nats_cli kv del launch_window last -f
curl -s -X POST "$API/launches" -H 'content-type: application/json' \
  -d '{"mass_kg":10,"position":{"x_m":0,"y_m":0,"z_m":0},"azimuth_deg":0,"elevation_deg":80,"force_n":5000,"burn_duration_s":10}' | jq -r .launch_id
sleep 8
curl -s "$VIZ/api/launches?limit=1" | jq -c '.items[0] | {end_reason, flight_time_s}'
```
Expected: `END_REASON_TIME_LIMIT`, `flight_time_s` 120 (the new config in
force on whichever pod took it). Restore:
```sh
curl -s -X PUT "$CTL/api/config/propagator" -H 'content-type: application/json' \
  -d '{"values":{"propagation_time_s":60,"sample_step_s":0.01}}' >/dev/null
k scale deployment/propagator --replicas=2
```

### k8s#5 Start and Stop scale the real deployments
```sh
curl -s "$CTL/api/services" | jq -c '{adapter, adapter_error}'
curl -s -X POST "$CTL/api/services/propagator/stop" | jq -c .replicas
k get deployment propagator -o jsonpath='{.spec.replicas}{"\n"}'
curl -s -X POST "$CTL/api/services/propagator/start" | jq -c .replicas
k rollout status deployment/propagator && k get deployment propagator -o jsonpath='{.spec.replicas}{"\n"}'
curl -s "$CTL/api/services" | jq -c '.services[] | select(.name=="propagator") | .replicas'
```
Expected: `{"adapter":"kubernetes","adapter_error":null}`; stop answers
`desired` 0 and the deployment has `0` replicas; start answers `desired` 2
(the `trajectory.local/default-replicas` annotation, not 1) and the
deployment has `2`; a few seconds later the row shows
`{"ready":2,"desired":2}`. In the UI at `http://control.trajectory.local/` the
header shows "Kubernetes" (not "Simulated: no Kubernetes"), and Stop and
Start ask for confirmation as in [control#3](control.md#control3-stop-and-start-with-confirmation-ui).

### k8s#6 control-web may only read the workloads and scale deployments in its namespace
```sh
sa=system:serviceaccount:trajectory:control-web
for check in \
  "get deployments -n trajectory" "list deployments -n trajectory" "watch deployments -n trajectory" \
  "list statefulsets -n trajectory" "list pods -n trajectory" \
  "patch deployments --subresource=scale -n trajectory" "update deployments --subresource=scale -n trajectory" \
  "delete deployments -n trajectory" "patch deployments -n trajectory" "create deployments -n trajectory" \
  "patch statefulsets --subresource=scale -n trajectory" "get secrets -n trajectory" "delete pods -n trajectory" \
  "create pods --subresource=exec -n trajectory" "patch deployments --subresource=scale -n default" \
  "list deployments -n kube-system" "list nodes"; do
  printf '%-55s %s\n' "$check" "$(kubectl --context minikube auth can-i $check --as $sa 2>/dev/null)"
done
k get deployment control-web -o jsonpath='{.spec.template.spec.serviceAccountName}{"\n"}'
```
Expected: `yes` for the first seven lines (get, list, watch of deployments;
list of statefulsets and pods; patch and update of the `scale` subresource of
deployments in `trajectory`), `no` for every other line; the deployment runs
as `control-web`. Write the subresource with `--subresource=scale`: in
`kubectl auth can-i patch deployments/scale`, `scale` is read as the name of
a deployment and the answer is `no`, whatever the Role says. No other
workload of the namespace mounts a ServiceAccount token:
```sh
k get deployments -o custom-columns='NAME:.metadata.name,SA:.spec.template.spec.serviceAccountName,TOKEN:.spec.template.spec.automountServiceAccountToken'
```
Expected: only `control-web` has the ServiceAccount `control-web`; the five
others show `false` under TOKEN.

### k8s#7 Secrets: three of them, separate DB credentials, no value anywhere
```sh
k get secrets -o json | jq -r '.items[] | "\(.metadata.name) \(.data | keys | join(","))"'
k get deployment store viz-web control-web -o json | jq -r '.items[] | .metadata.name as $d | .spec.template.spec.containers[].env[] | select(.valueFrom.secretKeyRef) | "\($d) \(.name) <- \(.valueFrom.secretKeyRef.name)/\(.valueFrom.secretKeyRef.key)"'
k get deployment viz-web -o json | jq -r '.spec.template.spec.containers[].env[] | select(.name=="DATABASE_USER") | .value'
```
Expected: the Secrets `postgres-admin` (`POSTGRES_PASSWORD`, `POSTGRES_USER`),
`store-config-key` (`STORE_CONFIG_KEY`), `viz-web-db` (`VIZ_WEB_DB_PASSWORD`);
store reads `DATABASE_USER`, `DATABASE_PASSWORD` from `postgres-admin` and
`STORE_CONFIG_KEY` from `store-config-key`; control-web reads
`STORE_CONFIG_KEY` from `store-config-key`; viz-web reads `DATABASE_PASSWORD`
from `viz-web-db` and its `DATABASE_USER` is `viz_web` (the read-only login
of [storage#4](storage.md#storage4-the-viewers-database-user-is-read-only)).

No value of `.env` in the repository, the output of `up.sh` (saved as
`up.log` when you ran it) or a pod log:
```sh
for v in POSTGRES_PASSWORD VIZ_WEB_DB_PASSWORD STORE_CONFIG_KEY; do
  val=$(grep "^$v=" .env | cut -d= -f2-); [ -n "$val" ] || continue
  printf '%s repo=%s up=%s pods=%s\n' "$v" \
    "$(git grep -lF -- "$val" -- deploy | wc -l)" "$(grep -cF -- "$val" up.log)" \
    "$(for p in $(k get pods -o name); do k logs "$p" --all-containers 2>/dev/null; done | grep -cF -- "$val")"
done
```
Expected: `repo=0 up=0 pods=0` for each variable. (With the `.env.example`
values, `POSTGRES_PASSWORD` and `VIZ_WEB_DB_PASSWORD` are the documented
example strings and appear in `.env.example` only, outside `deploy/`.)

A changed value restarts only the deployments that read it:
```sh
k get pods -o custom-columns='NAME:.metadata.name' --no-headers | sort > /tmp/k8s7-before
sed -i 's|^VIZ_WEB_DB_PASSWORD=.*|VIZ_WEB_DB_PASSWORD=changed-for-k8s7-local-only|' .env
deploy/k8s/up.sh --skip-build > up.log 2>&1; echo "exit $?"
k get pods -o custom-columns='NAME:.metadata.name' --no-headers | sort > /tmp/k8s7-after
comm -13 /tmp/k8s7-before /tmp/k8s7-after
curl -s -o /dev/null -w '%{http_code}\n' "$VIZ/api/launches"
```
Expected: `exit 0`; the new pods are the two `viz-web` pods and the pods of
the two Jobs (`nats-init`, `db-init`) only; the history answers `200` (db-init
set the new password of `viz_web`, viz-web reads it from the Secret). Put the
earlier value back and run `up.sh --skip-build` again.

### k8s#8 Reachable only inside minikube and through the ingress
```sh
k get services -o custom-columns='NAME:.metadata.name,TYPE:.spec.type'
k get ingress -o custom-columns='NAME:.metadata.name,CLASS:.spec.ingressClassName,HOSTS:.spec.rules[*].host'
curl -s -o /dev/null -w '%{http_code}\n' "http://$(minikube ip)/"
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: other.local' "http://$(minikube ip)/"
curl -s -o /dev/null -w '%{http_code}\n' "$API/healthz"
curl -s -o /dev/null -w '%{http_code}\n' "$VIZ/healthz"
curl -s -o /dev/null -w '%{http_code}\n' "$CTL/healthz"
```
Expected: every Service is `ClusterIP` (no `NodePort`, no `LoadBalancer`);
the Ingress objects `trajectory` (`api.trajectory.local`,
`control.trajectory.local`) and `viz-web` (`trajectory.local`), class
`nginx`; the minikube IP without a known host answers `404` twice (the
controller's default backend); the three hosts answer `200`.

The live view streams through the ingress without buffering:
```sh
curl -s -N --max-time 5 "$VIZ/api/live" | grep -E '^(event|id):'
```
Expected: `event: bus` within the first second, as in
[viewer#1](viewer.md#viewer1-the-live-stream-replays-the-latest-trajectory-and-pushes-new-ones),
not all at once at the 5 s timeout.

### k8s#9 From 202 to the live view in under 2 s
With no launch accepted in the last 300 s (or after
`nats_cli kv del launch_window last -f`):
```sh
( curl -s -N --max-time 30 "$VIZ/api/live" | while IFS= read -r l; do
    case $l in id:*) echo "$(date +%s.%N) $l" ;; esac; done > /tmp/k8s9-sse ) &
sleep 3
t0=$(date +%s.%N)
ID=$(curl -s -X POST "$API/launches" -H 'content-type: application/json' -d "$REF" | jq -r .launch_id)
sleep 5
t1=$(grep -F "id: $ID" /tmp/k8s9-sse | cut -d' ' -f1)
echo "$ID $(echo "$t1 - $t0" | bc)"
```
Expected: the launch id and a time below `2` (seconds, from sending the
`POST` through the ingress to the trajectory event at the browser's end of
the SSE stream, through the ingress too). Repeat three times (deleting the
window between them): every time below 2.

In the browser, with `http://trajectory.local/` open on Live: send a launch;
the toast "New trajectory <first 8 characters>…" shows in under 2 s after
the `curl` returns (a stopwatch, or the browser's network panel: the SSE
event time minus the `POST` time).
