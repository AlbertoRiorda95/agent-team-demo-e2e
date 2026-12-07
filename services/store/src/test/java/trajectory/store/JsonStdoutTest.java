package trajectory.store;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

import io.nats.client.support.JsonParser;
import io.nats.client.support.JsonValue;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;
import org.junit.jupiter.api.Test;

/**
 * VR-36 for the whole process: the real start script of {@code installDist} ({@code bin/store},
 * with its default JVM options) against PostgreSQL 17 and NATS (Testcontainers; needs Docker).
 * Flyway migrates, NATS goes away so that jnats logs its errors, then SIGTERM: every line on
 * stdout and stderr is one JSON object.
 */
class JsonStdoutTest {
  private static final Duration TIMEOUT = Duration.ofSeconds(60);

  @Test
  void everyLineTheProcessWritesIsOneJsonObject() throws Exception {
    Path bin = Path.of(System.getProperty("store.bin", "build/install/store/bin/store"));
    assertTrue(Files.isExecutable(bin), "run installDist first: " + bin);
    Path dir = Files.createTempDirectory("store-stdout");
    Path stdout = dir.resolve("stdout");
    Path stderr = dir.resolve("stderr");

    try (var postgres = TestInfra.postgres();
        var nats = TestInfra.nats()) {
      postgres.start();
      nats.start();
      TestInfra.createStreams(nats);

      ProcessBuilder pb =
          new ProcessBuilder(bin.toString())
              .redirectOutput(stdout.toFile())
              .redirectError(stderr.toFile());
      Map<String, String> env = pb.environment();
      // the JVM launcher prints these variables in plain text: the deployment must not set them
      for (String v :
          List.of("JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "_JAVA_OPTIONS", "JAVA_OPTS", "STORE_OPTS")) {
        env.remove(v);
      }
      env.put("JAVA_HOME", System.getProperty("java.home"));
      env.put(
          "DATABASE_URL",
          "postgresql://"
              + postgres.getHost()
              + ":"
              + postgres.getFirstMappedPort()
              + "/"
              + postgres.getDatabaseName());
      env.put("DATABASE_USER", postgres.getUsername());
      env.put("DATABASE_PASSWORD", postgres.getPassword());
      env.put("NATS_URL", TestInfra.natsUrl(nats));
      env.put("STORE_CONFIG_PATH", dir.resolve("config.json").toString());
      env.put("STORE_CONFIG_KEY", CredentialSealingTest.randomKey());

      Process store = pb.start();
      try {
        awaitLine(stderr, l -> l.contains("\"msg\":\"started\""), store);
        nats.stop();
        awaitLine(stderr, l -> l.contains("\"logger\":\"io.nats"), store);
        store.destroy(); // SIGTERM, as docker stop and Kubernetes do
        assertTrue(store.waitFor(TIMEOUT.toSeconds(), TimeUnit.SECONDS), "store did not stop");
      } finally {
        store.destroyForcibly();
      }
    }

    List<String> lines = new ArrayList<>();
    lines.addAll(Files.readAllLines(stdout, StandardCharsets.UTF_8));
    lines.addAll(Files.readAllLines(stderr, StandardCharsets.UTF_8));
    List<String> bad = lines.stream().filter(l -> !isJsonObject(l)).toList();
    assertEquals(List.of(), bad, "lines that are not one JSON object");
    // the libraries' output went through the JSON log, not around it
    assertTrue(lines.stream().anyMatch(l -> l.contains("\"logger\":\"org.flywaydb")), "no Flyway line");
    assertTrue(lines.stream().anyMatch(l -> l.contains("\"logger\":\"io.nats")), "no jnats line");
    assertTrue(lines.stream().anyMatch(l -> l.contains("\"msg\":\"stopped\"")), "no stopped line");
    assertTrue(lines.stream().noneMatch(l -> l.contains("sun.misc.Unsafe")), "Unsafe warning");
  }

  /** A whole line is one JSON object: blank lines and plain text are not. */
  static boolean isJsonObject(String line) {
    String t = line.strip();
    if (!t.startsWith("{") || !t.endsWith("}")) {
      return false;
    }
    try {
      JsonValue v = JsonParser.parse(t);
      return v.type == JsonValue.Type.MAP;
    } catch (Exception e) {
      return false;
    }
  }

  private static void awaitLine(Path file, Predicate<String> match, Process store)
      throws Exception {
    Instant deadline = Instant.now().plus(TIMEOUT);
    while (Instant.now().isBefore(deadline)) {
      if (Files.readAllLines(file, StandardCharsets.UTF_8).stream().anyMatch(match)) {
        return;
      }
      if (!store.isAlive()) {
        fail("store exited with " + store.exitValue() + ": " + Files.readString(file));
      }
      Thread.sleep(200);
    }
    fail("no matching line within " + TIMEOUT + ": " + Files.readString(file));
  }
}
