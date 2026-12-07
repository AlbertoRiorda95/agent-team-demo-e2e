# Verification

This document shows that the system does what `docs/design/project.md`
promises, requirement by requirement. Each requirement has an id (`VR-<n>`)
and a method:
- `auto`: an automated test, named, and the CI job of `.github/workflows/ci.yml`
  that runs it;
- `manual`: a procedure in one of the chapters below, run by a person on
  compose or minikube, with the expected result.

It is for the operator, who runs the manual checks before a demo or a
release, and for the reviewers. The spec is `docs/design/verification.md`.
This folder belongs to the team role (`AGENTS.md` > How work is delegated);
the software documentation is in `docs/software/` (writer).

## How to run the checks
1. Bring the system up as in [setup.md](setup.md) (compose, or
   [minikube](setup.md#minikube)) and define the shortcuts of
   [setup.md](setup.md#shortcuts-used-by-the-other-chapters) (minikube:
   [the minikube shortcuts](setup.md#shortcuts-on-minikube), with the table of
   the minikube forms of the compose commands).
2. Run the chapters in this order: [launch](launch.md),
   [propagation](propagation.md), [storage](storage.md), [ros2](ros2.md),
   [viewer](viewer.md), [control](control.md), [non-functional](non-functional.md),
   on minikube [kubernetes](kubernetes.md), and for the Gazebo scene
   (compose, profile `gazebo`) [gazebo](gazebo.md).
   Every accepted launch opens the global 300 s window: the chapters say where
   to wait for it.
3. Each step is a command (`curl`, `docker compose`, the `nats` CLI of
   `nats-box`, `psql`) or a UI action, and its expected result. The step
   passes only if what you see matches.
4. Record the run in a new file `runs/<yyyy-mm-dd>-<env>.md` (env `compose` or
   `minikube`): the commit, the versions, and for every manual step `pass`,
   `fail` (with what was seen) or `not verified` (with the reason). A step not
   run is never `pass`. A step that cannot apply to the environment is
   `n/a on <env>`.

A failing check is recorded and reported; the owning role fixes the service
in its own task.

## Chapters
| Chapter | Area |
|---|---|
| [setup.md](setup.md) | compose and minikube from zero, health, streams, heartbeats |
| [launch.md](launch.md) | `POST /launches`: 202, 422, 429, 503, the window |
| [propagation.md](propagation.md) | closed-form accuracy, no lift-off, time limit |
| [storage.md](storage.md) | storage, idempotency, PostgreSQL down, read-only user |
| [ros2.md](ros2.md) | ROS2 topic, degraded without a network |
| [viewer.md](viewer.md) | live, history, playback, states |
| [control.md](control.md) | status, start/stop, config, write-only credentials |
| [non-functional.md](non-functional.md) | JSON logs, secrets, invalid messages, outages, browsers, accessibility |
| [kubernetes.md](kubernetes.md) | minikube only: replicas and work sharing, config at start-up, real Start/Stop, RBAC, Secrets, ingress, the 2 s latency |
| [gazebo.md](gazebo.md) | compose profile `gazebo` only: install, configuration, start, the path of a launch in Gazebo, the bad parameter, no display |

## Run records
| Run | Commit | Result |
|---|---|---|
| [runs/2026-11-29-compose.md](runs/2026-11-29-compose.md) | `1fc8490` | 35 pass (5 API only), 2 fail (storage#1: no `trajectories.stored` on the stream; nf#1: store's non-JSON log lines), 7 not verified (UI, no browser) |
| [runs/2026-11-29-minikube.md](runs/2026-11-29-minikube.md) | `8532889` | 42 pass (5 API only), 5 fail (setup#m1, setup#m2: `up.sh` with the containerd runtime and outside the repository root; storage#1, nf#1 as on compose; storage#3: a store replica stays `degraded`), 7 not verified (UI) |
| [runs/2026-11-30-compose.md](runs/2026-11-30-compose.md) | `04f7c8f` | Gazebo chapter only, on a virtual display (Xvfb): 9 pass (install, gazebo#1 to gazebo#8), 0 fail |
| [runs/2026-12-07-compose.md](runs/2026-12-07-compose.md) | `fa9af69` | storage#1 only, after PR #219: 1 pass (`Nats-Msg-Id: <ID>:stored`), 0 fail |

## Traceability
Test names: pytest `file::test`; GoogleTest `file Suite.Name`; JUnit
`Class.method`; Vitest and Playwright `file` › "title". CI jobs: `api`,
`propagator`, `ros2-publisher`, `gazebo-scene`, `store`, `web`, `ui`, `k8s` (`.github/workflows/ci.yml`).
Environments: C = compose, M = minikube.

### Launch (project.md > Core flows 1)
| Id | Requirement | Source | Method | Env |
|---|---|---|---|---|
| VR-1 | A valid `POST /launches` gets 202 with a `launch_id`, and `launches.accepted` is published | project.md flow 1; launch-intake.md | auto `services/api/tests/test_launches.py::test_valid_launch_is_accepted_and_published_with_the_default_config`, `services/api/tests/integration/test_nats_launches.py::test_accepted_launch_is_on_the_launches_stream` (`api`); manual [launch#1](launch.md#launch1-a-valid-launch-is-accepted-202), [launch#2](launch.md#launch2-the-accepted-launch-is-on-nats-with-the-config-snapshot) | C, M |
| VR-2 | The accepted launch carries the propagation config snapshot | project.md flow 1 | auto `services/api/tests/test_launches.py::test_applied_config_is_the_snapshot`, `::test_refused_config_gives_the_defaults`, `services/api/tests/integration/test_nats_launches.py::test_applied_config_is_the_snapshot` (`api`); manual [control#4](control.md#control4-a-propagator-config-change-is-applied-and-kept-across-a-restart) | C, M |
| VR-3 | Within 300 s of the last accepted launch: 429, `Retry-After`, remaining seconds in the body | project.md flow 1 | auto `services/api/tests/test_launches.py::test_second_launch_within_the_window_is_rate_limited`, `services/api/tests/test_domain.py::test_remaining_seconds_are_rounded_up_within_the_window`, `services/api/tests/integration/test_nats_launches.py::test_second_launch_within_the_window_is_rate_limited` (`api`); manual [launch#3](launch.md#launch3-a-second-launch-in-the-window-is-rejected-429) | C, M |
| VR-4 | Rejected requests (429, 422, 503) do not restart the window | project.md flow 1 | auto `services/api/tests/test_launches.py::test_retry_after_decreases_and_rejected_requests_do_not_restart_the_window`, `::test_invalid_launch_does_not_touch_the_window`, `::test_publish_without_ack_releases_the_window`, `::test_publish_without_ack_leaves_an_earlier_window_as_it_was` (`api`); manual [launch#3](launch.md#launch3-a-second-launch-in-the-window-is-rejected-429) | C, M |
| VR-5 | The window is global, in a NATS KV bucket: it survives restarts and is shared by replicas | project.md flow 1 | auto `services/api/tests/integration/test_nats_launches.py::test_two_instances_at_the_same_time_accept_exactly_one` (`api`); manual [launch#5](launch.md#launch5-the-window-survives-an-api-restart); replicas: [k8s#2](kubernetes.md#k8s2-any-api-replica-answers-one-window-for-all-replicas) | C, M |
| VR-6 | A wrong format gets 422 `application/problem+json` listing every bad field | project.md flow 1 | auto `services/api/tests/test_launches.py::test_invalid_launch_is_rejected_with_a_validation_problem`, `::test_malformed_body_is_rejected_with_a_validation_problem`, `::test_non_finite_number_is_rejected`, `::test_invalid_launch_inside_the_window_is_a_validation_problem`, `services/api/tests/integration/test_nats_launches.py::test_three_bad_fields_are_listed_and_nothing_is_published` (`api`); manual [launch#4](launch.md#launch4-a-wrong-format-lists-every-bad-field-422) | C, M |
| VR-7 | NATS down: 503 to `POST /launches`, nothing accepted, recovery without restart | project.md > Integrations | auto `services/api/tests/test_launches.py::test_bus_down_answers_503_and_accepts_nothing`, `services/api/tests/integration/test_nats_launches.py::test_nats_outage_answers_503_and_recovers_without_restart`, `::test_publish_without_a_stream_answers_503_and_frees_the_window` (`api`); manual [launch#6](launch.md#launch6-nats-down-answers-503-and-recovers-without-a-restart) | C, M |
| VR-8 | After the window a new launch is accepted | project.md flow 1 | auto `services/api/tests/test_launches.py::test_launch_exactly_at_the_end_of_the_window_is_accepted`, `services/api/tests/integration/test_nats_launches.py::test_a_new_launch_is_accepted_after_the_window` (`api`); manual [launch#7](launch.md#launch7-a-launch-after-the-window-is-accepted) | C, M |

### Propagation (project.md > Core flows 2)
| Id | Requirement | Source | Method | Env |
|---|---|---|---|---|
| VR-9 | Exact piecewise analytic solution (force + gravity during the burn, then ballistics); samples match it to 1e-9 relative; exact ground-impact time | project.md flow 2, Non-functional (physics); propagation.md | auto `services/propagator/tests/propagate_test.cpp` `Propagate.VerticalIshLaunchLandsAfterItsApex`, `Propagate.ShallowLaunchLands`, `Propagate.LaunchFromAboveTheGroundLands`, `Propagate.LandingDuringTheBurnHasOnlyBurnSamples`, `Propagate.IsDeterministic` (`propagator`); manual [propagation#1](propagation.md#propagation1-the-reference-launch-matches-the-closed-form) | C, M |
| VR-10 | Samples every `sample_step_s`, plus the exact burn-end and ground-impact points | project.md flow 2 | auto `propagate_test.cpp` `Propagate.BurnEndOffTheGridAddsOnePoint`, `Propagate.PointsWithinANanosecondOfTheGridReplaceIt`, `Propagate.DefaultsOnALaunchThatDoesNotLandGive6001Samples` (`propagator`); manual [propagation#1](propagation.md#propagation1-the-reference-launch-matches-the-closed-form) | C, M |
| VR-11 | No lift-off (z = 0, F·sin a ≤ m·g) ends at once with `end_reason = ground`, not an error | project.md flow 2 | auto `propagate_test.cpp` `Propagate.NoLiftOffGivesOneSampleOnTheGround` (`propagator`); manual [propagation#2](propagation.md#propagation2-no-lift-off-ends-at-once-on-the-ground) | C, M |
| VR-12 | A flight that has not landed ends at the propagation time with `end_reason = time_limit` | project.md product, flow 2 | auto `propagate_test.cpp` `Propagate.BurnLongerThanThePropagationTimeEndsOnTheTimeLimit`, `Propagate.DefaultsOnALaunchThatDoesNotLandGive6001Samples` (`propagator`); manual [propagation#3](propagation.md#propagation3-the-time-limit-ends-a-flight-that-does-not-land) | C, M |
| VR-13 | propagator consumes `launches.accepted` and publishes the whole trajectory at once on `trajectories.computed` | project.md flow 2 | auto `services/propagator/tests/nats_integration_test.cpp` `PropagatorOnNats.ALaunchBecomesOneTrajectoryAndIsAcked`, `pipeline_test.cpp` `HandleLaunch.ComputesTheTrajectoryWithTheSnapshotOfTheMessage` (`propagator`); manual [viewer#1](viewer.md#viewer1-the-live-stream-replays-the-latest-trajectory-and-pushes-new-ones) | C, M |

### Storage (project.md > Core flows 3, 6; Integrations)
| Id | Requirement | Source | Method | Env |
|---|---|---|---|---|
| VR-14 | store writes the launch and its samples in one transaction and publishes `trajectories.stored` | project.md flow 3; persistence.md | auto `StoreIntegrationTest.storesTheLaunchAndEverySampleThenConfirms`, `StoreIntegrationTest.theSampleCapIsStoredAndConfirmedWithinTenSeconds`, `MigrationTest.appliesEveryMigrationOnAnEmptyDatabase` (`store`); manual [storage#1](storage.md#storage1-a-computed-trajectory-is-stored-with-every-sample) | C, M |
| VR-15 | Storage is idempotent on `launch_id` | project.md flow 3 | auto `StoreIntegrationTest.theSameMessageTwiceIsStoredOnceAndConfirmedTwice`, `StoreTrajectoryTest.storedAndDuplicateCarryTheStoredCount` (`store`); manual [storage#2](storage.md#storage2-one-launch-is-stored-once) | C, M |
| VR-16 | PostgreSQL down: store does not ack (messages wait), recovers without restart; the history shows its error state | project.md > Integrations | auto `DatabaseOutageTest.aTrajectoryWaitsForTheDatabaseWithoutARestart`, `StoreServiceTest.unreachableDatabaseIsDegradedAndRetried`, `StoreTrajectoryTest.databaseFailuresAreRetryOrRejected` (`store`); `services/viz-web/server/test/integration/history.test.ts` › "answers 503 problem+json while PostgreSQL is stopped and keeps running" (`web`); `e2e/viz-web/ui.spec.ts` › "History: error state with Retry" (`ui`); manual [storage#3](storage.md#storage3-postgresql-down-the-trajectory-waits-then-is-stored), [viewer#7](viewer.md#viewer7-history-error-state) | C, M |
| VR-17 | The viz-web server reads with its own read-only DB user | project.md flow 6 | auto `MigrationTest.aMemberOfTheReaderRoleReadsButCannotWrite` (`store`); `services/viz-web/server/test/integration/history.test.ts` › "denies INSERT, UPDATE and DELETE to the viz_web user on both tables of both prefixes" (`web`); manual [storage#4](storage.md#storage4-the-viewers-database-user-is-read-only); its own Secret: [k8s#7](kubernetes.md#k8s7-secrets-three-of-them-separate-db-credentials-no-value-anywhere) | C, M |
| VR-18 | store owns the schema (Flyway); a new table prefix makes store create the tables; the viewer follows it | project.md > Domain model | auto `MigrationTest.aSecondPrefixMigratesItsOwnTablesNextToTheFirst`, `StoreConfigIntegrationTest.aNewPrefixGetsItsTablesAndTheNextTrajectories`, `ApplyStoreConfigTest.aNewPrefixIsMigratedSavedThenInForce` (`store`); `services/viz-web/server/test/integration/history.test.ts` › "reads demo_launches after a config.store.applied with prefix demo_, without a restart" (`web`); manual [control#7](control.md#control7-a-new-table-prefix-gets-its-tables) | C, M |

### ROS2 (project.md > Core flows 4)
| Id | Requirement | Source | Method | Env |
|---|---|---|---|---|
| VR-19 | ros2-publisher publishes each computed trajectory on ROS2, whole, once (default topic `/trajectory`) | project.md flow 4; ros2-publishing.md | auto `services/ros2-publisher/test/nats_integration_test.cpp` `Ros2PublisherOnNats.ATrajectoryIsPublishedOnceOnRos2AndAcked`, `Ros2PublisherOnNats.The100000SampleTrajectoryIsReceivedWhole`, `ros_sink_test.cpp` `RosTrajectorySink.SendsOnTheDefaultTopicAndALateSubscriberGetsTheLatest`, `to_ros_test.cpp` `ToRos.KeepsEverySampleInOrder` (`ros2-publisher`); manual [ros2#2](ros2.md#ros22-with-a-ros2-domain-the-trajectory-is-on-trajectory) | C, M |
| VR-20 | With no ROS2 network it stays up and reports `degraded` | project.md flow 4, Integrations | auto `Ros2PublisherOnNats.WithNoDomainIdATrajectoryIsAckedAndDroppedAndTheServiceIsDegraded`, `Ros2PublisherOnNats.ASetWithNoDomainIdStopsPublishingAndTheServiceIsDegraded` (`ros2-publisher`); manual [ros2#1](ros2.md#ros21-without-a-ros2-network-the-publisher-stays-up-degraded) | C, M |

### Viewer (project.md > Core flows 5, 6; Screens)
| Id | Requirement | Source | Method | Env |
|---|---|---|---|---|
| VR-21 | The viz-web server pushes each computed trajectory to the browser over SSE; "Live" is the latest | project.md flow 5; viewer.md | auto `services/viz-web/server/test/live.test.ts` › "replays the latest trajectory after the bus event, with id = launch_id, in proto3 JSON", › "sends a new trajectory to every connected client", › "sends the same trajectory delivered twice once"; `services/viz-web/server/test/integration/live.test.ts` › "starts from the last trajectory of the stream and sends it to a new client within 1 s" (`web`); `services/viz-web/tests/liveState.test.ts` › "a new trajectory replaces the latest and is announced" (`web`); `e2e/viz-web/ui.spec.ts` › "a new live trajectory shows the toast and the live region, focus unchanged" (`ui`); manual [viewer#1](viewer.md#viewer1-the-live-stream-replays-the-latest-trajectory-and-pushes-new-ones), [viewer#3](viewer.md#viewer3-a-new-live-trajectory-replaces-the-latest-ui) | C, M |
| VR-22 | User-controlled playback: play, pause, rewind, scrub, speed 0.25×–4×; nothing forced to real time | project.md flow 5, Screens | auto `services/viz-web/tests/playback.test.ts` › "the clock scales wall time by the speed: 4 s gives 1, 4 and 16 s", › "the clock advances at 1x and stops at the end" (`web`); `e2e/viz-web/ui.spec.ts` › "success: replay on connect, playback, keyboard, no toast", › "playback runs to the end and stops", › "interpolation: readout between samples, keyboard steps, speed control, labels" (`ui`); manual [viewer#2](viewer.md#viewer2-live-view-playback-and-readout-ui) | C, M |
| VR-23 | History: paginated list and trajectories over REST, from PostgreSQL | project.md flow 6 | auto `services/viz-web/server/test/history.test.ts` › "returns 50 newest first and follows the cursors through all 120 once", › "answers 404 for an unknown id"; `services/viz-web/server/test/integration/history.test.ts` › "returns a stored trajectory that equals the TrajectoryComputed store consumed, to the microsecond" (`web`); `e2e/viz-web/ui.spec.ts` › "History: list, Load more, selection with click and Enter" (`ui`); manual [viewer#4](viewer.md#viewer4-history-list-and-trajectory-over-rest), [viewer#5](viewer.md#viewer5-history-in-the-ui) | C, M |
| VR-24 | Viewer states: empty, loading, error, live disconnected | project.md > Screens | auto `e2e/viz-web/ui.spec.ts` › "empty: waiting for the first trajectory", › "History: empty state", › "History: loading state", › "History: error state with Retry", › "live disconnected keeps the trajectory playable and clears on reconnect" (`ui`); `services/viz-web/server/test/integration/live.test.ts` › "sends bus disconnected when NATS stops and bus connected when it is back, without a restart" (`web`); manual [viewer#6](viewer.md#viewer6-live-disconnected), [viewer#7](viewer.md#viewer7-history-error-state), [viewer#8](viewer.md#viewer8-empty-states) | C, M |
| VR-25 | The 3D view has a text readout and a sample table as its alternative | project.md Non-functional (WCAG) | auto `e2e/viz-web/ui.spec.ts` › "success: replay on connect, playback, keyboard, no toast", › "one sample: sample #0, Play disabled" (`ui`); manual [viewer#2](viewer.md#viewer2-live-view-playback-and-readout-ui) | C, M |

### Control (project.md > Core flows 7, 8; Screens)
| Id | Requirement | Source | Method | Env |
|---|---|---|---|---|
| VR-26 | Per service: replicas from the kubectl adapter and the last heartbeat state, `unknown` after 15 s without one; table refreshed every 5 s | project.md flow 7, Screens; control-panel.md | auto `services/control-web/server/test/services.test.ts` › "lists the eight services in order, with the fake adapter and nothing heard yet", › "forgets an instance 15 s after its latest heartbeat: unknown, with the age still there", › "takes the worst state among the instances (down > degraded > ok) and its details"; `services/control-web/server/test/integration/nats.test.ts` › "shows a heartbeat sent on status.<service>" (`web`); `e2e/control-web/ui.spec.ts` › "${s.name}: layout, accessibility, screenshot" (`ui`); manual [control#1](control.md#control1-status-of-every-service), [control#2](control.md#control2-a-service-without-heartbeat-becomes-unknown-after-15-s) | C, M |
| VR-27 | Every service sends `status.<service>` every 5 s | project.md > Domain model (ServiceStatus) | auto `services/api/tests/integration/test_nats_launches.py::test_heartbeat_every_five_seconds` (`api`); `nats_integration_test.cpp` `PropagatorOnNats.SendsAHeartbeatEveryFiveSeconds` (`propagator`); `Ros2PublisherOnNats.TheHeartbeatComesEvery5SecondsAndReportsTheTopic` (`ros2-publisher`); `StoreIntegrationTest.aHeartbeatEveryFiveSeconds` (`store`); `services/viz-web/server/test/integration/nats.test.ts` › "sends a status.viz-web heartbeat every 5 s (± 1 s)", `services/control-web/server/test/heartbeat.test.ts` › "sends one right away and then one every 5 s until stopped" (`web`); manual [setup#6](setup.md#setup6-every-service-sends-its-heartbeat) | C, M |
| VR-28 | Start (scale to 1) and Stop (scale to 0) after a confirmation; PostgreSQL and NATS read-only; Kubernetes only through the kubectl adapter (fake in CI and compose); no cross-site request | project.md flow 7, Integrations | auto `services/control-web/server/test/services.test.ts` › "stops and starts a service with the fake adapter: 0/0 at the next read, then 1/1", › "answers 403 to a page of another site and scales nothing (no CSRF)"; `services/control-web/server/test/kubectl-cluster.test.ts` › "scales a deployment to 0 and to 1"; `services/control-web/tests/App.test.ts` › "Stop asks for confirmation and posts to the stop route" (`web`); `e2e/control-web/ui.spec.ts` › "Stop: Cancel changes nothing, Confirm posts and the row shows 0/0", › "read-only rows have no action" (`ui`); manual [control#3](control.md#control3-stop-and-start-with-confirmation-ui); real scaling: [k8s#5](kubernetes.md#k8s5-start-and-stop-scale-the-real-deployments) | C, M |
| VR-29 | Config changes go on `config.<service>.set`; the service applies and confirms on `config.<service>.applied` | project.md flows 7, 8 | auto `services/control-web/server/test/integration/config.test.ts` › "sends a ConfigSet on config.propagator.set and answers once it is applied", › "answers 409 with the error of a refused store config" (`web`); `PropagatorOnNats.AValidConfigIsAppliedSavedAndInForceAfterARestart`, `PropagatorOnNats.AnInvalidOrStaleConfigIsRefusedAndTheConfigInForceKept` (`propagator`); `Ros2PublisherOnNats.ATopicSetIsAppliedAndTheNextTrajectoryGoesOnTheNewTopic` (`ros2-publisher`); `ApplyStoreConfigTest.versionRuleHigherAppliedEqualAcknowledgedLowerStale` (`store`); `e2e/control-web/config.spec.ts` › "propagator: inline validation, then Applied" (`ui`); manual [control#4](control.md#control4-a-propagator-config-change-is-applied-and-kept-across-a-restart), [ros2#2](ros2.md#ros22-with-a-ros2-domain-the-trajectory-is-on-trajectory) | C, M |
| VR-30 | Each service saves the applied config to a local file and it survives a restart | project.md flow 8 | auto `config_test.cpp` `ConfigFile.SaveThenLoadGivesTheSameConfig` (`propagator`, `ros2-publisher`); `Ros2PublisherOnNats.AfterARestartTheSavedConfigIsInForceAndOnTheHeartbeat` (`ros2-publisher`); `StoreConfigIntegrationTest.aRestartUsesThePrefixAndTheCredentialsOfTheFile` (`store`); manual [control#4](control.md#control4-a-propagator-config-change-is-applied-and-kept-across-a-restart) | C, M |
| VR-31 | The config form validates (ranges, sample cap, prefix pattern, ROS2 names) | project.md > Screens (Control) | auto `services/control-web/server/test/config.test.ts` › "propagator: ranges and the sample cap", › "store: the prefix pattern and the credentials pair", › "ros2-publisher: domain, peers and topic"; `services/control-web/tests/validation.test.ts` › "propagator: ranges and the 100000-sample cap" (`web`); `e2e/control-web/config.spec.ts` › "propagator: inline validation, then Applied" (`ui`); manual [control#5](control.md#control5-an-invalid-config-lists-every-bad-field-422) | C, M |
| VR-32 | DB write credentials: write-only in the UI, sealed in transit for store only, encrypted at rest in store's local file, never in clear in a file or a log | project.md Non-functional (secrets) | auto `services/control-web/server/test/config.test.ts` › "seals the store credentials with STORE_CONFIG_KEY and never shows nor logs them"; `services/control-web/tests/ConfigCard.test.ts` › "credentials are never filled and are cleared after Save" (`web`); `CredentialSealingTest.opensBytesSealedAsTheSpecSaysByAnotherImplementation`, `LocalConfigFileTest.savesAndLoadsWithTheCredentialsStillSealed`, `StoreConfigIntegrationTest.sealedCredentialsSwitchTheWriterOnlyWhenTheyWork`, `StoreConfigTest.passwordAndNatsCredentialsAreNotPrinted` (`store`); `e2e/control-web/config.spec.ts` › "store: write-only credentials and the prefix confirmation" (`ui`); manual [control#6](control.md#control6-the-db-write-credentials-are-write-only) | C, M |

### Errors and non-functional (project.md > Core flows, Errors; Integrations; Non-functional requirements)
| Id | Requirement | Source | Method | Env |
|---|---|---|---|---|
| VR-33 | Failures go on `pipeline.errors`; an invalid NATS message is rejected, logged and never passed on | project.md > Errors; proto/README.md > Encoding | auto `PropagatorOnNats.AnInvalidLaunchIsAPipelineErrorAndIsNotRedelivered`, `PropagatorOnNats.AnUndecodableMessageIsAPipelineError` (`propagator`); `Ros2PublisherOnNats.AnInvalidTrajectoryIsAPipelineErrorNothingOnRos2AndNotRedelivered` (`ros2-publisher`); `StoreIntegrationTest.anInvalidMessageIsReportedNotStoredNotRedelivered` (`store`); `services/viz-web/server/test/integration/live.test.ts` › "does not push a message that does not decode and reports one PipelineError", `services/control-web/server/test/integration/nats.test.ts` › "reports a heartbeat that does not decode on pipeline.errors" (`web`); manual [nf#3](non-functional.md#nf3-an-invalid-nats-message-is-rejected-and-reported-never-passed-on) | C, M |
| VR-34 | Delivery at least once; every consumer idempotent on `launch_id` | project.md > Errors | auto `StoreIntegrationTest.theSameMessageTwiceIsStoredOnceAndConfirmedTwice` (`store`); `pipeline_test.cpp` `HandleTrajectory.SendsAValidTrajectoryOnceThenReportsDuplicates` (`ros2-publisher`); `HandleLaunch.IsDeterministic` (`propagator`); `services/viz-web/server/test/integration/nats.test.ts` › "lists a launch delivered twice once", `services/viz-web/server/test/live.test.ts` › "sends the same trajectory delivered twice once" (`web`); manual [storage#2](storage.md#storage2-one-launch-is-stored-once) | C, M |
| VR-35 | NATS down: every service reports `down`/`degraded`, retries with backoff, recovers without restart | project.md > Integrations | auto `services/api/tests/test_healthz.py::test_nats_bus_keeps_retrying_when_nats_is_unreachable` (`api`); `smoke_test.cpp` `Propagator.UnreachableNatsIsDegradedNotAnError`, `Propagator.BackoffDoublesUpToTheCap` (`propagator`); `Ros2PublisherStartUp.NatsDownIsRetriedWithoutExiting` (`ros2-publisher`); `StoreServiceTest.unreachableNatsIsDegradedAndRetried`, `BackoffTest.doublesFromHalfASecondUpToThirtySeconds` (`store`); `services/viz-web/server/test/integration/nats.test.ts` › "degrades without NATS, keeps serving the record and recovers without a restart", `services/control-web/server/test/integration/nats.test.ts` › "shows the bus disconnected while NATS is down, and recovers" (`web`); manual [nf#4](non-functional.md#nf4-nats-down-every-service-degrades-and-recovers-without-a-restart) | C, M |
| VR-36 | Structured JSON logs in every service | project.md Non-functional | auto `services/api/tests/test_launches.py::test_one_log_line_per_request` (`api`); `smoke_test.cpp` `Propagator.LogsOneEscapedJsonLine` (`propagator`); `service_test.cpp` `LogJson.WritesOneEscapedLine` (`ros2-publisher`); `JsonLogTest.writesOneEscapedJsonObject` (`store`); `services/viz-web/server/test/json-logs.test.ts` › "writes every line of a normal run, info and error alike, as one JSON object", › "writes an invalid configuration at start-up as one JSON error line and exits 1", `services/viz-web/server/test/nats-unreachable.test.ts` › "writes one structured JSON error line for every failed connection attempt", `services/control-web/server/test/json-logs.test.ts` › "writes every line of a normal run, info and error alike, as one JSON object", › "writes an invalid configuration at start-up as one JSON error line and exits 1", `services/control-web/server/test/nats-unreachable.test.ts` › "writes one structured JSON error line for every failed connection attempt" (`web`); manual [nf#1](non-functional.md#nf1-every-service-logs-one-json-object-per-line) (all six). Partial for store: see Gaps | C, M |
| VR-37 | No secret in a log | project.md Non-functional (secrets) | auto `smoke_test.cpp` `Propagator.RunNeverLogsCredentials` (`propagator`); `StoreServiceTest.errorsAreOneLineWithoutNatsCredentials`, `StoreConfigTest.passwordAndNatsCredentialsAreNotPrinted` (`store`); `services/viz-web/server/test/config.test.ts` › "never puts the password in an error" (`web`); manual [nf#2](non-functional.md#nf2-no-secret-in-the-logs), [control#6](control.md#control6-the-db-write-credentials-are-write-only) | C, M |
| VR-38 | Latest Chrome and Firefox; designed for 1280 px, usable down to 768 px | project.md Non-functional | auto the Playwright projects `*-tablet-768`, `*-desktop-1280` (Chromium) of `playwright.config.ts`, every test of `e2e/` (`ui`); manual [nf#5](non-functional.md#nf5-browsers-and-widths-ui) (Firefox only by hand) | C, M |
| VR-39 | WCAG 2.2 AA for the controls and forms | project.md Non-functional | auto the axe checks (`wcag2a`, `wcag2aa` tags) in `e2e/viz-web/ui.spec.ts`, `e2e/control-web/ui.spec.ts`, `e2e/control-web/config.spec.ts` › "three cards with defaults, layout and accessibility"; `e2e/viz-web/ui.spec.ts` › "keyboard focus is visible" (`ui`); manual [nf#6](non-functional.md#nf6-keyboard-and-accessibility-ui). Partial: see Gaps | C, M |
| VR-40 | English only | project.md Non-functional | manual [nf#7](non-functional.md#nf7-english-only-ui) | C, M |
| VR-41 | `GET /healthz` of api and the web servers for the Kubernetes probes | project.md > API surface, Decisions | auto `services/api/tests/test_healthz.py::test_healthz_is_ok_when_connected_to_nats`, `::test_healthz_is_degraded_without_nats` (`api`); `services/viz-web/server/test/healthz.test.ts` › "answers 200 ok with no failing dependency", `services/control-web/server/test/healthz.test.ts` › "answers 200 {\"status\":\"ok\"} as server/openapi.yaml says" (`web`); manual [setup#4](setup.md#setup4-health-endpoints) | C, M |

### Kubernetes (project.md > Users and roles, Integrations, Non-functional; M6)
Manual procedures in [kubernetes.md](kubernetes.md) and the minikube part of
[setup.md](setup.md#minikube); no Kubernetes cluster runs in CI.
| Id | Requirement | Source | Method | Env |
|---|---|---|---|---|
| VR-42 | From 202 to visible in the live view in under 2 s on minikube | project.md Non-functional | manual [k8s#9](kubernetes.md#k8s9-from-202-to-the-live-view-in-under-2-s); related auto `services/viz-web/server/test/integration/live.test.ts` › "sends a new trajectory to two connected clients within 500 ms" (`web`) | M |
| VR-43 | Pipeline replicas with load balancing; one launch window across api replicas | project.md > Roadmap M6; kubernetes-deployment.md flows 3, 4 | manual [k8s#1](kubernetes.md#k8s1-default-replicas-and-their-annotation), [k8s#2](kubernetes.md#k8s2-any-api-replica-answers-one-window-for-all-replicas), [k8s#3](kubernetes.md#k8s3-work-sharing-ten-launches-a-propagator-pod-deleted-mid-run-none-lost); related auto `services/api/tests/integration/test_nats_launches.py::test_two_instances_at_the_same_time_accept_exactly_one` (`api`) | M |
| VR-44 | The JetStream stream is the single config source: replicas read the latest set at start-up, the local file is a fallback | project.md flow 8 | auto `PropagatorOnNats.TheStreamSetIsInForceBeforeAnyLaunch`, `PropagatorOnNats.AnEmptyStreamFallsBackToTheLocalFile`, `PropagatorOnNats.ARefusedStreamSetKeepsTheLocalFileAndIsReported` (`propagator`); `StoreConfigIntegrationTest.theLatestSetOfTheStreamIsAppliedBeforeTheFirstTrajectory`, `StoreConfigIntegrationTest.anEmptyStreamFallsBackToTheLocalFile` (`store`); `Ros2PublisherOnNats.TheLatestSetOfTheStreamIsInForceBeforeTheFirstTrajectory`, `Ros2PublisherOnNats.WithNoSetInTheStreamTheLocalFileIsInForce`, `Ros2PublisherOnNats.ARefusedSetInTheStreamKeepsTheFileAndIsAPipelineError` (`ros2-publisher`); manual [k8s#4](kubernetes.md#k8s4-a-new-replica-and-a-restarted-pod-start-with-the-latest-config) | M |
| VR-45 | The control-web ServiceAccount may only get/list/watch deployments, statefulsets and pods and update `deployments/scale` in its namespace; Start/Stop scale the real deployments | project.md > Users and roles, flow 7; kubernetes-deployment.md flow 6 | auto `services/control-web/server/test/kubectl-cluster.test.ts` › "scales a deployment to 0 and to 1" (`web`, fake `kubectl`); manual [k8s#6](kubernetes.md#k8s6-control-web-may-only-read-the-workloads-and-scale-deployments-in-its-namespace), [k8s#5](kubernetes.md#k8s5-start-and-stop-scale-the-real-deployments) | M (n/a on compose) |
| VR-46 | DB credentials as Kubernetes Secrets; the viz-web read-only user has its own Secret; `STORE_CONFIG_KEY` from a Secret | project.md Non-functional (secrets) | manual [k8s#7](kubernetes.md#k8s7-secrets-three-of-them-separate-db-credentials-no-value-anywhere) | M (n/a on compose) |
| VR-47 | Reachable only inside minikube and through the local ingress `trajectory.local` | project.md > Users and roles | manual [k8s#8](kubernetes.md#k8s8-reachable-only-inside-minikube-and-through-the-ingress), [setup#m4](setup.md#setupm4-the-hosts-resolve-to-the-ingress-health-endpoints) | M (n/a on compose) |
| VR-48 | One script brings the whole system up on a fresh minikube, every pod ready; a second run changes nothing | project.md > Roadmap M6; kubernetes-deployment.md flow 1 | manual [setup#m2](setup.md#setupm2-bring-up-from-zero), [setup#m3](setup.md#setupm3-every-pod-is-ready-both-jobs-complete), [setup#m7](setup.md#setupm7-a-second-run-changes-nothing); related auto `ci/k8s-validate.sh` (`k8s`: `deploy/k8s/generated/` matches its sources, the base renders with `kubectl kustomize`, every object passes `kubeconform -strict`; no cluster). Partial: see Gaps | M (n/a on compose) |

### Gazebo scene (gazebo-scene.md; compose profile `gazebo`)
Manual procedures in [gazebo.md](gazebo.md), compose only (the scene is not
deployed to minikube); Gazebo and its display are not in CI, by decision of the
spec, so the window is checked only by hand.
| Id | Requirement | Source | Method | Env |
|---|---|---|---|---|
| VR-49 | The path keeps samples 0, N, 2N... and always the last: N = 10 with 101 samples gives 0..100, with 105 it ends with 104 | gazebo-scene.md flow 3, Acceptance | auto `services/gazebo-scene/test/filter_test.cpp` `KeptIndices.With10And101SamplesKeeps0To100By10`, `KeptIndices.With10And105SamplesEndsWithTheLastSample`; `services/gazebo-scene/test/filter_node_test.cpp` `FilterNodeTest.PublishesTheKeptSamplesAsAPath` (`gazebo-scene`); manual [gazebo#4](gazebo.md#gazebo4-a-launch-shows-its-path) | C |
| VR-50 | The path is a `nav_msgs/Path` on `/gazebo_scene/path`, frame `world`, one pose per kept sample (position from `x/y/z_m`, identity orientation, stamp from `t_s`) | gazebo-scene.md > Data and API | auto `services/gazebo-scene/test/filter_test.cpp` `ToPath.HasTheKeptSamplesAsPosesInFrameWorld`, `ToPath.TheStampOfAPoseIsItsTimeSinceTheLaunch` (`gazebo-scene`); manual [gazebo#4](gazebo.md#gazebo4-a-launch-shows-its-path) | C |
| VR-51 | `keep_every_n` (default 10): 1 keeps every sample; 0 or a non-integer stops the node with a logged reason | gazebo-scene.md flows (Configuration), Acceptance | auto `services/gazebo-scene/test/filter_test.cpp` `KeptIndices.With1KeepsEverySample`, `KeptIndices.ZeroIsRefused`, `ParseKeepEveryN.AcceptsIntegersFrom1`, `ParseKeepEveryN.RefusesZeroAndNegativesWithTheReason`, `ParseKeepEveryN.RefusesWhatIsNotAnIntegerWithTheReason`; `services/gazebo-scene/test/filter_node_test.cpp` `FilterNodeTest.KeepEveryNDefaultsTo10`, `FilterNodeTest.KeepEveryNIsReadOnly`, `FilterNodeTest.WithKeepEveryN1EverySampleIsKept`, `FilterNodeTest.ABadKeepEveryNStopsTheNodeWithTheReason` (`gazebo-scene`); manual [gazebo#2](gazebo.md#gazebo2-start-the-scene), [gazebo#6](gazebo.md#gazebo6-keep_every_n--1-keeps-every-sample), [gazebo#7](gazebo.md#gazebo7-a-bad-keep_every_n-stops-the-scene) | C |
| VR-52 | The incoming messages are not modified and no M5 topic is published | gazebo-scene.md > Out of scope, Acceptance | auto `services/gazebo-scene/test/filter_test.cpp` `ToPath.DoesNotModifyTheTrajectory`; `services/gazebo-scene/test/filter_node_test.cpp` `FilterNodeTest.TheIncomingTrajectoryIsNotModified`, `FilterNodeTest.PublishesOnlyThePathTopic` (`gazebo-scene`) | C |
| VR-53 | Edge cases: fewer samples than N gives first and last; one sample gives one pose, logged; an unreadable message is logged and dropped and the shown path stays; a late subscriber gets the latest path | gazebo-scene.md > Edge cases | auto `services/gazebo-scene/test/filter_test.cpp` `KeptIndices.FewerSamplesThanNKeepsFirstAndLast`, `KeptIndices.ExactlyNSamplesKeepsFirstAndLast`, `KeptIndices.OneSampleKeepsIt`, `KeptIndices.NoSamplesKeepsNothing`, `ToPath.AOneSampleTrajectoryIsAPathOfOnePose`, `UnreadableReason.AValidTrajectoryIsReadable`, `UnreadableReason.NoSamples`, `UnreadableReason.APositionThatIsNotFinite`, `UnreadableReason.ATimeThatIsNotFiniteOrNegative`; `services/gazebo-scene/test/filter_node_test.cpp` `FilterNodeTest.AOneSampleTrajectoryIsAPathOfOnePose`, `FilterNodeTest.AnUnreadableTrajectoryIsDroppedAndThePathStays`, `FilterNodeTest.ALateSubscriberGetsTheLatestPath` (`gazebo-scene`) | C |
| VR-54 | `docker compose up` without the profile does not start gazebo-scene; `--profile gazebo up` starts it next to ros2-publisher, with an empty world (ground, axes) until a trajectory arrives | gazebo-scene.md flow 1, Acceptance | manual [gazebo#1](gazebo.md#gazebo1-the-profile-is-off-by-default), [gazebo#2](gazebo.md#gazebo2-start-the-scene), [gazebo#3](gazebo.md#gazebo3-the-empty-world) | C |
| VR-55 | A `POST /launches` shows its path in Gazebo; the next launch's path replaces it | gazebo-scene.md flows 2-4, Acceptance | manual [gazebo#4](gazebo.md#gazebo4-a-launch-shows-its-path), [gazebo#5](gazebo.md#gazebo5-the-next-launch-replaces-the-path); related auto `services/gazebo-scene/test/path_marker_test.cpp` `ToMarker.IsALineStripThroughThePoses`, `ToMarker.EveryPathHasTheSameNamespaceAndIdSoItReplacesThePrevious` (`gazebo-scene`) | C |
| VR-56 | No display on the host: the container exits with a log naming `DISPLAY` | gazebo-scene.md > Edge cases | manual [gazebo#8](gazebo.md#gazebo8-without-a-display-the-scene-does-not-start) | C |

## Known limits
Listed, not fixed:
- store writes as the PostgreSQL superuser (`POSTGRES_USER`), in compose and
  in minikube. Acceptable for local use only.
- On compose the control-web server uses the fake kubectl adapter: Start and
  Stop change simulated replicas only (the UI says "Simulated: no
  Kubernetes"); real scaling is checked on minikube (VR-28, VR-43).
- The UI tests run on Chromium only; Firefox is checked by hand (VR-38).
- On compose JetStream is in memory: a NATS restart loses the streams, the
  launch window and the config history until `docker compose up nats-init`
  creates the streams again (setup.md). Minikube keeps them on the NATS
  volume.
- Minikube runs one replica of NATS and of PostgreSQL, plain HTTP, no TLS
  (kubernetes-deployment.md > Out of scope); the checks of
  [kubernetes.md](kubernetes.md) need the docker container runtime
  (setup#m1).

## Gaps
Requirements without verification, or only partly verified. Each becomes its
own task for the owning role; this document does not write tests.
- VR-48 (bring-up on minikube), partial: the CI job `k8s`
  (`ci/k8s-validate.sh`) renders and validates `deploy/k8s/` without a cluster,
  but nothing runs `up.sh` on a minikube automatically: a fresh bring-up, every
  pod ready and the second run changing nothing are checked only by hand
  (setup#m2, setup#m3, setup#m7). Owner: devops (`.github/workflows/`, `ci/`).
- VR-39 (WCAG 2.2 AA), partial: the axe checks enable only the `wcag2a` and
  `wcag2aa` tags (WCAG 2.0 rules); the rules of WCAG 2.1 and 2.2 (`wcag21aa`,
  `wcag22aa`, for example target size) are not checked automatically, and the
  manual check nf#6 covers the keyboard only. Owner: frontend (`e2e/`), task
  #214 (open).
- VR-36 (JSON logs), partial for store only: every service has an automated
  test of its log format, but the manual check nf#1 still finds one plain-text
  line in the store's log on compose and minikube, the JVM launcher's
  `Picked up JAVA_TOOL_OPTIONS: ...`, as long as `compose.yml` and
  `deploy/k8s/store/deployment.yaml` set `JAVA_TOOL_OPTIONS`
  (`docs/alignment/2026-12-07-210.md`). Owner: devops (`compose.yml`,
  `deploy/`).
