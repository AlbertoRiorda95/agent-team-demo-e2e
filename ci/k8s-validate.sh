#!/usr/bin/env bash
# ci/k8s-validate.sh: checks the Kustomize base of deploy/k8s/ without a cluster.
#   1. deploy/k8s/generated/ matches its sources (deploy/k8s/sync.sh --check)
#   2. the base renders (kubectl kustomize deploy/k8s)
#   3. every rendered object is valid against the Kubernetes JSON schemas
#      (kubeconform -strict: unknown fields fail, missing schemas fail)
# Needs kubectl (preinstalled on the GitHub runners) and kubeconform
# (ci/install-scanners.sh kubeconform). Nothing is sent to a cluster.
# Writes the rendered manifests to $REPORTS_DIR/k8s-rendered.yaml.
#
# K8S_SCHEMA_VERSION: the Kubernetes version of the schemas, the default of
# the oldest minikube that deploy/k8s/README.md supports (1.34 -> v1.31.0).
# K8S_SCHEMA_REF: commit of yannh/kubernetes-json-schema, pinned so that the
# same commit of this repository always gets the same result.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
source "$root/ci/scanners.env"
cd "$root"

K8S_SCHEMA_VERSION=${K8S_SCHEMA_VERSION:-1.31.0}
K8S_SCHEMA_REF=${K8S_SCHEMA_REF:-e62c03bd5a52fd34ff6ac28d083e2a300e0ae7c1}
schemas="https://raw.githubusercontent.com/yannh/kubernetes-json-schema/${K8S_SCHEMA_REF}"

mkdir -p "$REPORTS_DIR"
rendered="$REPORTS_DIR/k8s-rendered.yaml"

echo "== deploy/k8s/generated/ is up to date"
deploy/k8s/sync.sh --check

echo "== render deploy/k8s"
kubectl kustomize deploy/k8s > "$rendered"
objects=$(grep -c '^kind: ' "$rendered" || true)
if [ "$objects" -eq 0 ]; then
  echo "kubectl kustomize rendered no object" >&2
  exit 1
fi
echo "$objects objects rendered into $rendered"

echo "== validate against the Kubernetes $K8S_SCHEMA_VERSION schemas"
kubeconform -strict -summary \
  -kubernetes-version "$K8S_SCHEMA_VERSION" \
  -schema-location "${schemas}/{{.NormalizedKubernetesVersion}}-standalone{{.StrictSuffix}}/{{.ResourceKind}}{{.KindSuffix}}.json" \
  "$rendered"
