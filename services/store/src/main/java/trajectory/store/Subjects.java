package trajectory.store;

/** The NATS names the store uses (proto/README.md > NATS subjects, Streams). */
public final class Subjects {
  private Subjects() {}

  /** The service name on the subjects. */
  public static final String SERVICE = "store";
  /** Input: {@code trajectory.v1.TrajectoryComputed}. */
  public static final String TRAJECTORIES_COMPUTED = "trajectories.computed";
  /** Output: {@code trajectory.v1.TrajectoryStored}. */
  public static final String TRAJECTORIES_STORED = "trajectories.stored";
  /** Output: {@code trajectory.v1.PipelineError}. */
  public static final String PIPELINE_ERRORS = "pipeline.errors";
  /** Output: {@code trajectory.v1.ServiceStatus}, every 5 s (core NATS). */
  public static final String STATUS = "status." + SERVICE;
  /** Input: {@code trajectory.v1.ConfigSet}, core subscription per instance. */
  public static final String CONFIG_SET = "config." + SERVICE + ".set";
  /** Output: {@code trajectory.v1.ConfigApplied} (the {@code CONFIG} stream keeps the latest). */
  public static final String CONFIG_APPLIED = "config." + SERVICE + ".applied";
  /** The stream of {@code config.>}: the latest message of each subject. */
  public static final String CONFIG_STREAM = "CONFIG";
  /** The stream of {@code trajectories.>}. */
  public static final String TRAJECTORIES_STREAM = "TRAJECTORIES";
  /** The durable pull consumer, shared by the replicas. */
  public static final String DURABLE = "store";

  /**
   * The {@code Nats-Msg-Id} of the {@code TrajectoryStored} of a launch: {@code <launch_id>:stored}.
   * Not the bare launch_id, which the {@code trajectories.computed} message of the same launch
   * already uses on the same stream (proto/README.md > Encoding).
   *
   * @param launchId the launch_id of the trajectory
   * @return the deduplication id
   */
  public static String storedMsgId(String launchId) {
    return launchId + ":stored";
  }
}
