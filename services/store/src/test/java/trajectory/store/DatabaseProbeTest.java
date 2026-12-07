package trajectory.store;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/** Unit: the probe loop with a fake test connection and a recording sleeper. */
class DatabaseProbeTest {
  private final ByteArrayOutputStream logs = new ByteArrayOutputStream();
  private final JsonLog log = new JsonLog(new PrintStream(logs, true, StandardCharsets.UTF_8));

  /** Healthy apart from the database. */
  private static ServiceHealth degradedByTheDatabase() {
    ServiceHealth health = new ServiceHealth();
    health.nats(true);
    health.consumer(true);
    health.database(false);
    return health;
  }

  /** Records the delays and stops the loop (interrupt) after {@code max} sleeps. */
  private static StoreService.Sleeper recording(List<Duration> delays, int max) {
    return delay -> {
      delays.add(delay);
      if (delays.size() >= max) {
        throw new InterruptedException("stop");
      }
    };
  }

  @Test
  void reportsTheDatabaseUpOnceATestConnectionSucceeds() {
    ServiceHealth health = degradedByTheDatabase();
    AtomicInteger calls = new AtomicInteger();
    List<Duration> delays = new ArrayList<>();
    DatabaseProbe probe =
        new DatabaseProbe(
            health,
            () -> {
              if (calls.incrementAndGet() <= 3) {
                throw new SQLException("Connection refused", "08001");
              }
            },
            log,
            recording(delays, 4),
            Exception::getMessage);

    probe.run();
    Thread.interrupted(); // clear the flag the stop left on the test thread

    assertEquals(4, calls.get());
    assertEquals(Health.OK, health.report().health());
    // backoff: 0.5 s, 1 s, 2 s, then the idle look at the flag (no test connection while up)
    assertEquals(
        List.of(
            Duration.ofMillis(500), Duration.ofSeconds(1), Duration.ofSeconds(2), DatabaseProbe.IDLE),
        delays);
    String text = logs.toString(StandardCharsets.UTF_8);
    assertTrue(text.contains("\"msg\":\"database still unavailable\""), text);
    assertTrue(text.contains("\"attempt\":\"3\""), text);
    assertTrue(text.contains("\"msg\":\"database available again\""), text);
  }

  @Test
  void staysDegradedWhileTheTestConnectionFails() {
    ServiceHealth health = degradedByTheDatabase();
    List<Duration> delays = new ArrayList<>();
    DatabaseProbe probe =
        new DatabaseProbe(
            health,
            () -> {
              throw new SQLException("Connection refused", "08001");
            },
            log,
            recording(delays, 9),
            Exception::getMessage);

    probe.run();
    Thread.interrupted();

    assertEquals(Health.DEGRADED, health.report().health());
    assertEquals(ServiceHealth.DATABASE_DOWN, health.report().detail());
    assertEquals(Backoff.MAX, delays.get(delays.size() - 1), "capped at 30 s");
  }

  @Test
  void neverChecksWhileTheDatabaseIsUp() {
    ServiceHealth health = degradedByTheDatabase();
    health.database(true);
    AtomicInteger calls = new AtomicInteger();
    List<Duration> delays = new ArrayList<>();
    DatabaseProbe probe =
        new DatabaseProbe(health, calls::incrementAndGet, log, recording(delays, 3), e -> "");

    probe.run();
    Thread.interrupted();

    assertEquals(0, calls.get());
    assertEquals(List.of(DatabaseProbe.IDLE, DatabaseProbe.IDLE, DatabaseProbe.IDLE), delays);
  }

  @Test
  void closeStopsTheThread() throws Exception {
    ServiceHealth health = degradedByTheDatabase();
    AtomicInteger calls = new AtomicInteger();
    DatabaseProbe probe =
        new DatabaseProbe(
            health,
            () -> {
              calls.incrementAndGet();
              throw new SQLException("Connection refused", "08001");
            },
            log,
            Thread::sleep,
            Exception::getMessage);
    probe.start();
    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
    while (calls.get() == 0 && System.nanoTime() < deadline) {
      Thread.sleep(10);
    }
    probe.close();

    assertTrue(calls.get() >= 1);
    assertFalse(
        Thread.getAllStackTraces().keySet().stream()
            .anyMatch(t -> t.getName().equals("store-db-probe") && t.isAlive()),
        "the probe thread has stopped");
  }
}
