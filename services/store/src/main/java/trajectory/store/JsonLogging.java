package trajectory.store;

import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.io.PrintStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.logging.Handler;
import java.util.logging.Level;
import java.util.logging.LogManager;
import java.util.logging.LogRecord;
import java.util.logging.Logger;
import java.util.logging.SimpleFormatter;

/**
 * Makes everything the process writes one JSON object per line (VR-36): the libraries' {@code
 * java.util.logging} records (Flyway, jnats, pgjdbc), any line printed to {@code System.out} or
 * {@code System.err}, and uncaught exceptions all go through a {@link JsonLog}.
 *
 * <p>The JVM launcher's own messages (for example {@code Picked up JAVA_TOOL_OPTIONS}) are written
 * before any Java code runs and cannot be caught here.
 */
public final class JsonLogging {
  private JsonLogging() {}

  /**
   * Installs the JSON output for the whole process. Call it first in {@code main}.
   *
   * @return the log that writes to the original standard error
   */
  public static JsonLog install() {
    JsonLog log = new JsonLog(System.err);
    System.setOut(lineStream(log, "stdout", "info"));
    System.setErr(lineStream(log, "stderr", "warn"));

    LogManager.getLogManager().reset();
    Logger root = Logger.getLogger("");
    root.setLevel(Level.INFO);
    root.addHandler(new JulHandler(log));

    Thread.setDefaultUncaughtExceptionHandler(
        (thread, e) -> {
          Map<String, String> fields = new LinkedHashMap<>();
          fields.put("thread", thread.getName());
          fields.put("error", stackTrace(e));
          log.error("uncaught exception", fields);
        });
    return log;
  }

  /** A stream that writes each line it receives as one JSON line at {@code level}. */
  static PrintStream lineStream(JsonLog log, String source, String level) {
    return new PrintStream(new LineOutputStream(log, source, level), true, StandardCharsets.UTF_8);
  }

  /** The level of a {@code java.util.logging} record in the JSON log. */
  static String level(Level level) {
    if (level.intValue() >= Level.SEVERE.intValue()) {
      return "error";
    }
    if (level.intValue() >= Level.WARNING.intValue()) {
      return "warn";
    }
    return "info";
  }

  static String stackTrace(Throwable e) {
    StringWriter sw = new StringWriter();
    e.printStackTrace(new PrintWriter(sw));
    return sw.toString().stripTrailing();
  }

  /** A {@code java.util.logging} handler that writes each record as one JSON line. */
  static final class JulHandler extends Handler {
    private final JsonLog log;
    private final SimpleFormatter formatter = new SimpleFormatter();

    JulHandler(JsonLog log) {
      this.log = log;
    }

    @Override
    public void publish(LogRecord record) {
      if (record == null || !isLoggable(record)) {
        return;
      }
      Map<String, String> fields = new LinkedHashMap<>();
      fields.put("logger", record.getLoggerName() == null ? "" : record.getLoggerName());
      if (record.getThrown() != null) {
        fields.put("error", stackTrace(record.getThrown()));
      }
      String msg = formatter.formatMessage(record);
      log.log(level(record.getLevel()), msg == null ? "" : msg, fields);
    }

    @Override
    public void flush() {}

    @Override
    public void close() {}
  }

  /** Buffers bytes up to a newline, then writes the line (without the newline) as JSON. */
  private static final class LineOutputStream extends OutputStream {
    private final JsonLog log;
    private final String source;
    private final String level;
    private final ByteArrayOutputStream line = new ByteArrayOutputStream();

    LineOutputStream(JsonLog log, String source, String level) {
      this.log = log;
      this.source = source;
      this.level = level;
    }

    @Override
    public synchronized void write(int b) {
      if (b == '\n') {
        emit();
      } else {
        line.write(b);
      }
    }

    @Override
    public synchronized void write(byte[] b, int off, int len) {
      for (int i = off; i < off + len; i++) {
        write(b[i]);
      }
    }

    @Override
    public synchronized void close() {
      if (line.size() > 0) {
        emit();
      }
    }

    private void emit() {
      String text = line.toString(StandardCharsets.UTF_8).stripTrailing();
      line.reset();
      if (text.isBlank()) {
        return;
      }
      log.log(level, text, Map.of("source", source));
    }
  }
}
