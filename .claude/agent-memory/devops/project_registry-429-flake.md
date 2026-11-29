---
name: registry-429-flake
description: vulnerabilities job can go red from Maven Central HTTP 429 during the store image build (not a finding); the CI token cannot rerun jobs; ci/build-images.sh retries builds since PR #160
metadata:
  type: project
---

On 2026-11-29 (PR #160) the `vulnerabilities` job failed because Maven Central
returned `429 Too Many Requests` to `./gradlew installDist` in the store image.
Under `set -e` the script stopped, so no image after it was scanned. The store
Dockerfile's `gradlew dependencies > /dev/null` prefetch hides failed
resolutions, so the error shows up only at compileJava.

`gh run rerun` fails from the agent (`Resource not accessible by integration`);
only a push starts a new run.

**Why:** a red vulnerabilities job does not always mean a CVE. Read the log
(`gh run view <run> --job <id> --log-failed`, grep `429|Total:`) before
touching `.trivyignore.yaml`.

**How to apply:** if it is a 429 or other network error, say so in the PR with
the log lines. Since f57d654 (PR #160), `ci/build-images.sh` retries `docker
build` 3 times. Check that the retry is on main before you add another one.
See [[image-vuln-gate]], [[ci-sandbox-limits]].
