package trajectory.store;

import java.time.Duration;
import java.util.Map;
import java.util.function.Function;

/**
 * Brings the database health back without waiting for a trajectory: while {@link ServiceHealth}
 * reports the database down, it runs a test connection, retried with {@link Backoff}; once it
 * succeeds the database is reported up again. While the database is up it only looks at the flag
 * every {@link #IDLE} (no query). Runs on a thread of its own until {@link #close()}.
 */
public final class DatabaseProbe implements AutoCloseable {
  /** One test connection with the credentials in force; throws when it fails. */
  @FunctionalInterface
  public interface Check {
    /** Connects and checks the connection. */
    void run() throws Exception;
  }

  /** How often the flag is looked at while the database is up. */
  public static final Duration IDLE = Duration.ofSeconds(1);

  private final ServiceHealth health;
  private final Check check;
  private final JsonLog log;
  private final StoreService.Sleeper sleeper;
  private final Function<Exception, String> describe;
  private Thread thread;

  /**
   * Creates the probe; nothing is checked before {@link #start()}.
   *
   * @param health read and updated
   * @param check the test connection
   * @param log one line per failed or successful check
   * @param sleeper waits between checks
   * @param describe a one-line error for the logs, without secrets
   */
  public DatabaseProbe(
      ServiceHealth health,
      Check check,
      JsonLog log,
      StoreService.Sleeper sleeper,
      Function<Exception, String> describe) {
    this.health = health;
    this.check = check;
    this.log = log;
    this.sleeper = sleeper;
    this.describe = describe;
  }

  /** Starts checking on its own thread. */
  public synchronized void start() {
    if (thread != null) {
      return;
    }
    thread = new Thread(this::run, "store-db-probe");
    thread.setDaemon(true);
    thread.start();
  }

  /** The loop of the thread; returns when stopped or interrupted. */
  void run() {
    int failures = 0;
    try {
      while (!Thread.currentThread().isInterrupted()) {
        if (health.databaseUp()) {
          failures = 0;
          sleeper.sleep(IDLE);
          continue;
        }
        try {
          check.run();
        } catch (InterruptedException e) {
          throw e;
        } catch (Exception e) {
          failures++;
          Duration delay = Backoff.delay(failures);
          log.warn(
              "database still unavailable",
              Map.of(
                  "error", describe.apply(e),
                  "health", "degraded",
                  "attempt", String.valueOf(failures),
                  "retry_in_ms", String.valueOf(delay.toMillis())));
          sleeper.sleep(delay);
          continue;
        }
        health.database(true);
        failures = 0;
        log.info("database available again", Map.of("health", health.report().health().toString()));
      }
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    }
  }

  /** Stops checking. */
  @Override
  public void close() {
    Thread t;
    synchronized (this) {
      t = thread;
      thread = null;
    }
    if (t != null) {
      t.interrupt();
      try {
        t.join(10_000);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
      }
    }
  }
}
