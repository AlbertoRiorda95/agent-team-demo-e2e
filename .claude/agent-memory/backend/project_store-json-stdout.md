---
name: store-json-stdout
description: How the store keeps every stdout/stderr line JSON (#210) and the launcher line it cannot fix; how JsonStdoutTest runs bin/store
metadata:
  type: project
---

Since #210 (2026-12-07) `JsonLogging.install()` in store's `Main` routes JUL (Flyway, jnats, pgjdbc), direct prints and uncaught exceptions through `JsonLog`. `JsonStdoutTest` runs the real `build/install/store/bin/store` (test task `dependsOn(installDist)`, path in system property `store.bin`) with Testcontainers and checks every line.
The JVM launcher's `Picked up JAVA_TOOL_OPTIONS` cannot be caught in Java: JVM options belong in `applicationDefaultJvmArgs` (build.gradle.kts); removing the variable from compose/k8s is a devops alignment task (docs/alignment/2026-12-07-210.md).

**Why:** nf#1 failed for store only (VR-36); a new library or JVM flag can bring plain-text lines back.
**How to apply:** for a new JVM option or library in store, rerun `JsonStdoutTest`; never add a `*_JAVA_OPTIONS` env var. Branch names are `feat/<issue>-<slug>` (docs/agents/merge-requests.md).
