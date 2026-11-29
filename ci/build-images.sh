#!/usr/bin/env bash
# ci/build-images.sh: build the image of every service that has a Dockerfile
# (services/<name>/Dockerfile) and scan it with trivy. Built locally only,
# never pushed.
# Every Dockerfile is built with the repository root as its context (the web
# apps are npm workspaces of the root package.json, and the services will
# need proto/); each one has its own services/<name>/Dockerfile.dockerignore.
# Reports: reports/trivy-image-<name>.json. Fails when an image has a finding
# of severity TRIVY_FAIL_SEVERITY (ci/scanners.env). Ignore rules, approved
# in a PR and with an expiry: .trivyignore.yaml.
# Usage: ci/build-images.sh [name...]   (default: every service)
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=ci/scanners.env
source ci/scanners.env
export PATH="$HOME/.local/bin:$PATH"    # where ci/install-scanners.sh puts trivy
mkdir -p reports

if [ "$#" -gt 0 ]; then
  names=("$@")
else
  names=()
  for df in services/*/Dockerfile; do
    [ -f "$df" ] && names+=("$(basename "$(dirname "$df")")")
  done
fi
if [ "${#names[@]}" -eq 0 ]; then
  echo "build-images: no services/*/Dockerfile yet, nothing to build"
  exit 0
fi

# A build downloads from public registries (Maven Central, npm, PyPI, Conan
# Center), which rate-limit shared CI runners (HTTP 429). Retry the build only:
# the layer cache keeps what already succeeded, and the scan below is the same.
# Still failing after the last attempt: the job fails.
build_attempts=3
build_image() {
  local svc="$1" attempt
  for ((attempt = 1; attempt <= build_attempts; attempt++)); do
    if docker build --file "services/$svc/Dockerfile" --tag "$svc:ci" .; then
      return 0
    fi
    if [ "$attempt" -lt "$build_attempts" ]; then
      echo "build-images: $svc build failed (attempt $attempt/$build_attempts), retrying in $((attempt * 45))s"
      sleep "$((attempt * 45))"
    fi
  done
  return 1
}

status=0
for svc in "${names[@]}"; do
  echo "::group::$svc"
  if ! build_image "$svc"; then
    echo "::error::build-images: $svc image build failed after $build_attempts attempts"
    exit 1
  fi
  # --show-suppressed: the ignored findings stay visible in the report
  trivy image --ignorefile .trivyignore.yaml --show-suppressed \
    --format json --output "reports/trivy-image-$svc.json" "$svc:ci"
  trivy image --ignorefile .trivyignore.yaml --show-suppressed \
    --severity "$TRIVY_FAIL_SEVERITY" --exit-code 1 "$svc:ci" || status=1
  echo "::endgroup::"
done
exit "$status"
