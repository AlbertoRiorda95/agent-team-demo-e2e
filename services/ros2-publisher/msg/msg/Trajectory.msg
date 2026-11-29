# One computed trajectory, whole. Frame ENU (x east, y north, z up), SI units.
uint8 END_REASON_GROUND=1
uint8 END_REASON_TIME_LIMIT=2

std_msgs/Header header                    # stamp = computed_at, frame_id = "world"
string launch_id
builtin_interfaces/Time accepted_at
# the launch as requested
float64 mass_kg
float64 x_m
float64 y_m
float64 z_m
float64 azimuth_deg
float64 elevation_deg
float64 force_n
float64 burn_duration_s
# the propagation settings used
float64 propagation_time_s
float64 sample_step_s
float64 gravity_mps2
uint64 config_version
# the result
uint8 end_reason
float64 flight_time_s
float64 max_height_m
float64 range_m
TrajectorySample[] samples                # in order of seq
