---
name: kubectl-trivy
description: kubectl v1.37.3 in the control-web image has 3 HIGH (x/net, x/text) ignored in .trivyignore.yaml until 2027-01-28 (PR #129); when and how to remove the rules
metadata:
  type: project
---

On 2026-11-28 (issue #123, PR #129), the kubectl binary pinned in the
control-web image (spec control-panel.md asks for it in M4, even though only M6
uses it) made the `vulnerabilities` image scan red. trivy 0.76.0 found:
- v1.37.3: 3 HIGH (golang.org/x/net v0.57.0 CVE-2026-78661 and CVE-2026-78669,
  golang.org/x/text v0.40.0 CVE-2026-56851)
- v1.36.7 and v1.35.11: 4 HIGH (the same three plus CVE-2026-39821)

The user chose option (a) in PR #129: three rules in `.trivyignore.yaml`, each
scoped by path `usr/local/bin/kubectl` AND by the exact module purl, with
`expired_at: 2027-01-28`. `ci/build-images.sh` loads the file with
`--ignorefile` (trivy only reads `.trivyignore` by default). Moving kubectl to
M6 was rejected: the spec stays as it is.

**Why:** the user accepts ignores only when they are narrow (no wildcard, no
other path), have a reason and an expiry, and are approved in the PR. See
[[buf-binary-grype]] and [[image-vuln-gate]].

**How to apply — remove the rules:**
- On or before 2027-01-28 (trivy re-reports them from that day and the gate
  goes red), or as soon as a kubectl release is built with x/net >= 0.62.0 and
  x/text >= 0.41.0, whichever comes first.
- Bump kubectl and both sha256 args in services/control-web/Dockerfile, delete
  the three rules (and the file if empty, plus the `--ignorefile` flags), check
  the gate is green. If no clean release exists by then, ask again in a PR; do
  not extend the date yourself.
- The purl pins the module version, so any kubectl bump that changes x/net or
  x/text re-flags: re-scan rather than editing the purl blindly.
- Scan a binary alone with `trivy rootfs <dir>` where `<dir>/usr/local/bin/kubectl`
  is the downloaded, executable binary (works when docker is blocked).
