# Propagation (propagator)

Requirements: VR-9 to VR-13 ([README](README.md#traceability)). Source:
`project.md` > Core flows 2, Non-functional (physics accuracy),
`docs/design/propagation.md`. Shortcuts: [setup.md](setup.md#shortcuts-used-by-the-other-chapters).

The accuracy to 1e-9 relative on every sample is checked by the automated
tests (`services/propagator/tests/propagate_test.cpp`, against the closed
form); the manual steps check the end-to-end result on one launch per case.
Each step is one accepted launch: wait for the window between them.

## Reference values
The reference launch (`$REF`: m = 10 kg, F = 500 N, elevation 60°, azimuth
45°, burn 2 s, from the origin), with g = 9.80665 m/s² acting during the burn
too, has the closed-form values:

| Quantity | Value |
|---|---|
| burn end height | 66.98924037844 m |
| flight time (ground impact) | 16.59789167311 s |
| range | 779.89458365569 m |
| max height | 295.79103948828 m |

(z_burn = (F/m·sin a − g)·T²/2; then z(τ) = z_burn + v_z·τ − g·τ²/2 = 0.)

### propagation#1 The reference launch matches the closed form
After launch#1 (or a new reference launch, `ID` its id):
```sh
curl -s "$VIZ/api/launches?limit=1" | jq '.items[0] | {launch_id, end_reason, flight_time_s, range_m, max_height_m, sample_count}'
curl -s "$VIZ/api/launches/$ID/trajectory" | jq '{phases: ([.samples[].phase] | unique), last: .samples[-1]}'
```
Expected: `end_reason` `END_REASON_GROUND`; `flight_time_s`, `range_m` and
`max_height_m` equal the table above to 9 significant digits; the last sample
has `z_m` 0 (or below 1e-9 in magnitude) and `t_s` equal to the flight time;
the phases are `PHASE_BURN` and `PHASE_BALLISTIC`; `sample_count` is
1661 (1660 grid points every 0.01 s, the grid point at 0, the burn end on the
grid, plus the impact point).

### propagation#2 No lift-off ends at once on the ground
```sh
curl -s -X POST "$API/launches" -H 'content-type: application/json' \
  -d '{"mass_kg":10,"position":{"x_m":0,"y_m":0,"z_m":0},"azimuth_deg":0,"elevation_deg":30,"force_n":50,"burn_duration_s":2}'
sleep 3
curl -s "$VIZ/api/launches?limit=1" | jq '.items[0] | {end_reason, flight_time_s, sample_count}'
nats_cli stream info ERRORS --json | jq '.state.messages'
```
Expected: 202; then `END_REASON_GROUND`, `flight_time_s` 0, `sample_count`
1 (F·sin a = 25 N ≤ m·g = 98.07 N); the `ERRORS` stream message count did not
grow for it (not an error).

### propagation#3 The time limit ends a flight that does not land
With the default propagation time (60 s):
```sh
curl -s -X POST "$API/launches" -H 'content-type: application/json' \
  -d '{"mass_kg":10,"position":{"x_m":0,"y_m":0,"z_m":0},"azimuth_deg":0,"elevation_deg":80,"force_n":5000,"burn_duration_s":10}'
sleep 5
curl -s "$VIZ/api/launches?limit=1" | jq '.items[0] | {end_reason, flight_time_s, sample_count}'
```
Expected: 202; then `END_REASON_TIME_LIMIT`, `flight_time_s` 60,
`sample_count` 6001.
