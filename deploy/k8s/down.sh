#!/usr/bin/env bash
# deploy/k8s/down.sh: tears the system down on minikube
# (docs/design/kubernetes-deployment.md > User flows > Tear down).
#
#   deploy/k8s/down.sh            remove every object of the system, keep the volumes
#                                 (PostgreSQL history, JetStream) and the empty namespace
#   deploy/k8s/down.sh --purge    delete the namespace trajectory, volumes included
#
# The volumes are PersistentVolumeClaims of the namespace: deleting the
# namespace always deletes them, so the default keeps the namespace and
# deletes everything else (all of it carries app.kubernetes.io/part-of=trajectory).
# deploy/k8s/up.sh brings it back on the kept volumes.
#
# Environment: MINIKUBE_PROFILE, the kubectl context (default: minikube). It
# never uses the current kubectl context.
set -euo pipefail

namespace=trajectory
profile=${MINIKUBE_PROFILE:-minikube}
purge=false

case "${1:-}" in
  "") ;;
  --purge) purge=true ;;
  -h | --help) sed -n '2,15p' "$0"; exit 0 ;;
  *) echo "usage: $0 [--purge]" >&2; exit 2 ;;
esac

command -v kubectl >/dev/null 2>&1 || { echo "down.sh: kubectl is not installed" >&2; exit 1; }
k() { kubectl --context "$profile" "$@"; }

if ! k get namespace "$namespace" >/dev/null 2>&1; then
  echo "namespace $namespace not found in the context $profile: nothing to do"
  exit 0
fi

if $purge; then
  echo "deleting the namespace $namespace with its volumes (history and JetStream are lost)"
  k delete namespace "$namespace" --wait=true --timeout=300s
else
  echo "deleting the objects of $namespace, keeping its volumes"
  k -n "$namespace" delete \
    ingresses,deployments,statefulsets,jobs,services,configmaps,secrets,rolebindings,roles,serviceaccounts \
    -l app.kubernetes.io/part-of=trajectory --ignore-not-found --wait=true --timeout=300s
  k -n "$namespace" get persistentvolumeclaims
  echo "kept: the volumes above; 'deploy/k8s/down.sh --purge' deletes them"
fi
