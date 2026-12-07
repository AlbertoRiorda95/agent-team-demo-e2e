# Changelog

All changes of `@albertoriorda95/trajectory-proto`. The versions follow
semver: a minor version only adds messages, fields or oneof members.

## 0.3.1 — 2026-12-05
- 0.3.0 was never tagged or published: 0.3.1 is the first release after 0.2.0
  and includes the 0.3.0 changes below.
- No other change to the messages, the subjects or the exports since 0.3.0.

## 0.3.0 — 2026-11-28 (never tagged or published)
- Added `Ros2PublisherConfig` (`Ros2PublisherConfigSchema`): `domainId`
  (optional), `staticPeers`, `trajectoryTopic`; rules and defaults in
  `proto/README.md` > Ros2-publisher config.
- Added the `ros2Publisher` case to the `payload` oneof of `ConfigSet` (field 5)
  and `ConfigApplied` (field 9).
- Nothing removed or renamed: 0.2.0 code keeps working (a 0.2.0 decoder ignores
  the new member).

## 0.2.0 — 2026-11-24
- Added `StoreConfig` (`StoreConfigSchema`) and the `store` case of the
  `payload` oneof of `ConfigSet` (field 4) and `ConfigApplied` (field 8).

## 0.1.0
- First version: the messages of `trajectory.v1`, the NATS subjects
  (`src/subjects.ts`) and the deprecated `demo.v1.Ping`.
