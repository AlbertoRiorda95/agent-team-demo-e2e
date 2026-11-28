---
name: kubectl-trivy
description: Every upstream kubectl release (1.35.11, 1.36.7, 1.37.3 on 2026-11-28) fails the trivy image gate with HIGH x/net and x/text findings; control-web image ships it (PR for #123)
metadata:
  type: project
---

On 2026-11-28 (issue #123), the kubectl binary pinned in the control-web image
(spec control-panel.md asks for it in M4, even though only M6 uses it) made the
`vulnerabilities` image scan red. trivy 0.76.0 found:
- v1.37.3: 3 HIGH (golang.org/x/net v0.57.0 CVE-2026-78661 and CVE-2026-78669,
  golang.org/x/text v0.40.0 CVE-2026-56851)
- v1.36.7 and v1.35.11: 4 HIGH (the same three plus CVE-2026-39821)

No ignore was committed. The PR asks the user to choose between a scoped
trivy ignore with an expiry, moving kubectl to M6, and building kubectl from
source.

**Why:** the user accepts ignores only when they are narrow, have a reason and
an expiry, and are approved in the PR. See [[buf-binary-grype]] and [[image-vuln-gate]].

**How to apply:** when you bump kubectl, scan the binary alone first, by
mounting its folder into `aquasec/trivy rootfs` (it must be executable). Look
for a release built with x/net >= 0.62.0 and x/text >= 0.41.0, then drop any
ignore rule.
