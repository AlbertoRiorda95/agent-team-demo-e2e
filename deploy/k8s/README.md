# deploy/k8s: the system on minikube

Kustomize base of NATS, PostgreSQL and the six services in the namespace
`trajectory` (docs/design/kubernetes-deployment.md). Local use only: no TLS,
no registry, one replica of NATS and PostgreSQL.

| Path | What |
|---|---|
| `kustomization.yaml` | the base: every object, the generated ConfigMaps |
| `nats/`, `postgres/` | the StatefulSets, their Services, the `nats-init` and `db-init` Jobs |
| `<service>/` | each Deployment, its Service (api, viz-web, control-web) |
| `control-web/rbac.yaml` | ServiceAccount, Role and RoleBinding `control-web` |
| `ingress.yaml` | the three hosts on the minikube ingress addon |
| `generated/` | copies of `deploy/nats/nats.conf` and `proto/nats/streams/*.json`: `sync.sh` |
| `up.sh`, `down.sh` | bring up and tear down on minikube |

## Minikube

### Prerequisites
- `minikube` (1.34 or newer), `kubectl`, and the `docker` CLI on the host
  (the images are built with it straight into minikube's docker daemon).
- A running cluster with the **docker container runtime** and room for the
  builds and the 12 pods:
  `minikube start --container-runtime=docker --cpus 4 --memory 8g --disk-size 30g`.
  Since minikube 1.39 the default runtime is `containerd`: without
  `--container-runtime=docker` `up.sh` stops before applying anything. To
  change the runtime of an existing cluster: `minikube delete`, then the
  `minikube start` above.
- The `.env` file at the repository root, the same one compose reads: copy
  `.env.example` and set at least `POSTGRES_USER`, `POSTGRES_PASSWORD`,
  `VIZ_WEB_DB_PASSWORD`; `STORE_CONFIG_KEY` may stay empty (store then runs
  `degraded`, as in compose). The database name is always `trajectory` here.

### Bring up
    deploy/k8s/up.sh                 # first run: builds the six images (propagator takes minutes)
    deploy/k8s/up.sh --skip-build    # images already in minikube

It runs from any folder (the paths resolve from the repository root). In
order, it: checks the tools and the `.env` variables (a missing one stops
it before anything reaches the cluster, naming the variable, never a value);
checks that minikube runs and that its node uses the docker runtime;
enables the `ingress` addon and waits for its controller; builds
`trajectory/<service>:dev` into minikube; creates or updates the Secrets
`postgres-admin`, `store-config-key` and `viz-web-db`; deletes the finished
init Jobs and applies the base; waits for NATS, PostgreSQL, the two Jobs (a
failed Job prints its log and the script exits non-zero) and the six rollouts;
prints the URLs and, when missing, the `/etc/hosts` line:

    echo "$(minikube ip) trajectory.local control.trajectory.local api.trajectory.local" | sudo tee -a /etc/hosts

| URL | Service |
|---|---|
| `http://trajectory.local/` | viz-web (the viewer) |
| `http://control.trajectory.local/` | control-web (the control panel) |
| `http://api.trajectory.local/launches` | api (`POST /launches`) |

With the docker driver on macOS or Windows the minikube IP is not reachable
from the host: run `minikube tunnel` in another terminal and map the three
hosts to `127.0.0.1` instead.

`up.sh` only uses the kubectl context of the minikube profile
(`MINIKUBE_PROFILE`, default `minikube`), never the current context. Another
dotenv file: `TRAJECTORY_ENV_FILE=/path/to/file deploy/k8s/up.sh`.

Re-running is safe. Unchanged objects stay as they are; the two init Jobs run
again (both are idempotent). A changed Secret value restarts only the
deployments that read it: their pod template carries
`trajectory.local/secrets-checksum`. Rebuilt images keep the tag `:dev`, so
restart the deployment to run them:
`kubectl -n trajectory rollout restart deployment/<service>`.

Changing `POSTGRES_USER` or `POSTGRES_PASSWORD` after the first run does not
change the database, which keeps the credentials it was created with (as in
compose): `down.sh --purge` and bring it up again.

### Tear down
    deploy/k8s/down.sh            # every object goes, the volumes stay
    deploy/k8s/down.sh --purge    # the namespace goes, volumes included

The volumes (PostgreSQL history 2 Gi, JetStream 1 Gi) are claims of the
namespace and deleting a namespace deletes its claims, so the default keeps
the (empty) namespace with its claims and deletes everything labelled
`app.kubernetes.io/part-of=trajectory`. The next `up.sh` reuses the volumes.

### Rollback
Nothing here is applied by CI. To go back to a previous version of the
manifests or the scripts:

    git checkout <previous commit> -- deploy/k8s
    deploy/k8s/up.sh --skip-build      # or without the flag to rebuild the images

To remove the system: `deploy/k8s/down.sh` (keeps the data) or
`deploy/k8s/down.sh --purge`. The ingress addon stays enabled; turn it off with
`minikube addons disable ingress`.

### Access control of control-web
control-web runs as the ServiceAccount `control-web`: read the deployments,
statefulsets and pods of `trajectory`, scale its deployments, nothing else.
To check it (a subresource needs `--subresource`: in `deployments/scale`,
`kubectl auth can-i` reads `scale` as the name of a deployment):

    sa=system:serviceaccount:trajectory:control-web
    kubectl auth can-i patch deployments --subresource=scale -n trajectory --as $sa   # yes
    kubectl auth can-i list statefulsets -n trajectory --as $sa                       # yes
    kubectl auth can-i delete deployments -n trajectory --as $sa                      # no
    kubectl auth can-i patch deployments -n trajectory --as $sa                       # no
    kubectl auth can-i patch deployments --subresource=scale -n default --as $sa      # no
    kubectl auth can-i get secrets -n trajectory --as $sa                             # no

### Troubleshooting
| Symptom | Fix |
|---|---|
| `minikube profile minikube is not running` | `minikube start --container-runtime=docker --cpus 4 --memory 8g --disk-size 30g` |
| `... runs the container runtime 'containerd', this script needs docker` | `minikube delete`, then `minikube start --container-runtime=docker --cpus 4 --memory 8g --disk-size 30g` |
| `docker is not installed` | install the docker CLI on the host, or use `up.sh --skip-build` with the images already in minikube |
| `the ingress controller is not ready` | `kubectl -n ingress-nginx get pods`; `minikube addons disable ingress`, then `up.sh` again |
| `X is missing or empty in .env` | set it as in `.env.example` |
| `job/db-init failed` | store has not created the role `trajectory_reader`: `kubectl -n trajectory logs deployment/store` |
| `job/nats-init failed` | `kubectl -n trajectory logs statefulset/nats` |
| a pod in `ErrImageNeverPull` | the image is not in minikube: run `up.sh` without `--skip-build` |
| the hosts do not resolve | add the `/etc/hosts` line printed by `up.sh` |

## Changing the base
- After a change to `deploy/nats/nats.conf` or `proto/nats/streams/`, run
  `deploy/k8s/sync.sh` and commit `generated/` (`sync.sh --check` fails when a copy is out of date).
- Render without a cluster: `kubectl kustomize deploy/k8s`.
- Validate as CI does (the `k8s` job): `ci/install-scanners.sh kubeconform`,
  then `ci/k8s-validate.sh` (sync check, render, `kubeconform -strict`
  against the Kubernetes 1.31 schemas; the output in `reports/k8s-rendered.yaml`).
