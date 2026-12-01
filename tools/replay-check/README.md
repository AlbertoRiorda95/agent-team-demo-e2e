# replay-check

Standalone consumer of `@albertoriorda95/trajectory-proto`. It is outside the
npm workspaces on purpose: it installs the library from the GitHub Packages
registry at a pinned version, as any other project would, so Dependabot can
open version-bump PRs for it.

```bash
ci/registry.sh login        # read access to the registry (needs a token)
cd tools/replay-check && npm ci && npm run check
```
