package trajectory.store;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.logging.Level;
import java.util.logging.LogRecord;
import org.junit.jupiter.api.Test;

class JsonLoggingTest {
  private final ByteArrayOutputStream out = new ByteArrayOutputStream();
  private final JsonLog log = new JsonLog(new PrintStream(out, true, StandardCharsets.UTF_8));

  private List<String> lines() {
    return out.toString(StandardCharsets.UTF_8).lines().toList();
  }

  @Test
  void aLibraryRecordIsOneJsonLineWithItsLoggerAndStackTrace() {
    LogRecord record = new LogRecord(Level.SEVERE, "exceptionOccurred, Connection: {0}");
    record.setParameters(new Object[] {"42"});
    record.setLoggerName("io.nats.client.impl.ErrorListenerLoggerImpl");
    record.setThrown(new IllegalStateException("boom"));

    new JsonLogging.JulHandler(log).publish(record);

    List<String> lines = lines();
    assertEquals(1, lines.size(), out.toString(StandardCharsets.UTF_8));
    String line = lines.get(0);
    assertTrue(JsonStdoutTest.isJsonObject(line), line);
    assertTrue(line.contains("\"level\":\"error\""), line);
    assertTrue(line.contains("\"msg\":\"exceptionOccurred, Connection: 42\""), line);
    assertTrue(line.contains("\"logger\":\"io.nats.client.impl.ErrorListenerLoggerImpl\""), line);
    assertTrue(line.contains("java.lang.IllegalStateException: boom\\n\\tat "), line);
  }

  @Test
  void levelsMapToTheJsonLevels() {
    assertEquals("error", JsonLogging.level(Level.SEVERE));
    assertEquals("warn", JsonLogging.level(Level.WARNING));
    assertEquals("info", JsonLogging.level(Level.INFO));
    assertEquals("info", JsonLogging.level(Level.FINE));
  }

  @Test
  void printedTextBecomesOneJsonLinePerLine() {
    PrintStream err = JsonLogging.lineStream(log, "stderr", "warn");
    err.print("WARNING: first\r\nsecond, \"quoted\"\n\n");
    err.print("partial");
    assertEquals(2, lines().size(), out.toString(StandardCharsets.UTF_8));
    err.close();

    List<String> lines = lines();
    assertEquals(3, lines.size(), out.toString(StandardCharsets.UTF_8));
    lines.forEach(l -> assertTrue(JsonStdoutTest.isJsonObject(l), l));
    assertTrue(lines.get(0).contains("\"level\":\"warn\",\"service\":\"store\",\"msg\":\"WARNING: first\",\"source\":\"stderr\""), lines.get(0));
    assertTrue(lines.get(1).contains("\"msg\":\"second, \\\"quoted\\\"\""), lines.get(1));
    assertTrue(lines.get(2).contains("\"msg\":\"partial\""), lines.get(2));
  }

  @Test
  void plainTextIsNotAJsonObject() {
    assertFalse(JsonStdoutTest.isJsonObject("Picked up JAVA_TOOL_OPTIONS: -XX:MaxRAMPercentage=75"));
    assertFalse(JsonStdoutTest.isJsonObject("INFO: Database: jdbc:postgresql://db"));
    assertFalse(JsonStdoutTest.isJsonObject("{not json}"));
    assertFalse(JsonStdoutTest.isJsonObject(""));
  }
}
