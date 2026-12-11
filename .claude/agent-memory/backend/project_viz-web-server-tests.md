---
name: viz-web-server-tests
description: How to run the viz-web server's tests/typecheck: workspace name @trajectory/viz-web-server, build the proto lib before a direct vitest run
metadata:
  type: project
---

The viz-web server workspace is `@trajectory/viz-web-server` (not `@agent-team-demo-e2e/...`); `npm test -w @trajectory/viz-web-server` builds the proto lib first. A direct `npx vitest run --root services/viz-web/server <file>` fails with "Failed to resolve entry for package @albertoriorda95/trajectory-proto" until `npm run build -w @albertoriorda95/trajectory-proto` has run once after `npm ci`. The server tsconfig has `noUncheckedIndexedAccess`: tests indexing arrays need `!`. The PostgreSQL integration tests (Testcontainers) run fine on the CI runner (~10 s).

**Why:** lost turns on both in #251.
**How to apply:** build the lib right after `npm ci`; run `npx tsc -p services/viz-web/server/tsconfig.json` before committing tests. See [[ci-runner-env]].
