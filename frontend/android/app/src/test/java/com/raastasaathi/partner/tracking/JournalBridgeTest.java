package com.raastasaathi.partner.tracking;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;

/**
 * Exercises the same path the React app uses (getBufferedFixes / acknowledge). Arguments are built by
 * parsing JSON text, because that is how Capacitor delivers them: small numbers become Integer, not Long.
 */
public class JournalBridgeTest {

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    private File directory;
    private TrackingJournal journal;

    @Before
    public void setUp() throws Exception {
        directory = folder.newFolder();
        journal = new TrackingJournal(directory);
    }

    private static JSONObject args(String json) throws Exception {
        return new JSONObject(json);
    }

    private static JSONObject fix(long timestamp) throws Exception {
        return new JSONObject().put("type", "fix").put("latitude", 12.9716).put("longitude", 77.5946)
                .put("accuracy", 4.5).put("timestamp", timestamp).put("receivedAt", timestamp + 5);
    }

    private JSONArray records(String argsJson) throws Exception {
        return JournalBridge.read(journal, args(argsJson)).getJSONArray("records");
    }

    @Test
    public void acknowledgeAcceptsAnIntegerSeqThatCapacitorProduces() throws Exception {
        for (int i = 1; i <= 3; i++) journal.append(fix(i * 1000L));
        assertTrue(args("{\"seq\":2}").get("seq") instanceof Integer);

        JournalBridge.acknowledge(journal, args("{\"seq\":2}"));

        assertEquals(1, journal.getPendingCount());
        assertEquals(3, records("{\"afterSeq\":0}").getJSONObject(0).getLong("seq"));
    }

    @Test
    public void acknowledgeAcceptsLongAndDoubleAndStringNumbers() throws Exception {
        for (int i = 1; i <= 6; i++) journal.append(fix(i * 1000L));
        JournalBridge.acknowledge(journal, args("{\"seq\":1}"));
        JournalBridge.acknowledge(journal, args("{\"seq\":2.0}"));
        JournalBridge.acknowledge(journal, new JSONObject().put("seq", 3L));
        JournalBridge.acknowledge(journal, args("{\"seq\":\"4\"}"));
        assertEquals(2, journal.getPendingCount());
    }

    @Test
    public void acknowledgeStillRejectsMissingOrInvalidSeq() throws Exception {
        assertEquals("seq is required.", assertThrows(IllegalArgumentException.class, () -> JournalBridge.acknowledge(journal, args("{}"))).getMessage());
        assertThrows(IllegalArgumentException.class, () -> JournalBridge.acknowledge(journal, args("{\"seq\":null}")));
        assertThrows(IllegalArgumentException.class, () -> JournalBridge.acknowledge(journal, args("{\"seq\":\"abc\"}")));
        assertThrows(IllegalArgumentException.class, () -> JournalBridge.acknowledge(journal, args("{\"seq\":1.5}")));
        assertThrows(IllegalArgumentException.class, () -> JournalBridge.acknowledge(journal, args("{\"seq\":-1}")));
    }

    @Test
    public void bufferedFixKeepsEveryRequiredField() throws Exception {
        journal.append(fix(1_764_400_000_000L));

        JSONObject result = JournalBridge.read(journal, args("{\"afterSeq\":0,\"limit\":100}"));
        JSONObject record = result.getJSONArray("records").getJSONObject(0);

        assertEquals("fix", record.getString("type"));
        assertEquals(1, record.getLong("seq"));
        assertEquals(12.9716, record.getDouble("latitude"), 0.0);
        assertEquals(77.5946, record.getDouble("longitude"), 0.0);
        assertEquals(4.5, record.getDouble("accuracy"), 0.0);
        assertEquals(1_764_400_000_000L, record.getLong("timestamp"));
        assertEquals(1, result.getLong("lastSeq"));
    }

    @Test
    public void bufferedServiceEventIsReturnedWithItsKindAndMessage() throws Exception {
        journal.appendEvent("service_started", "Tracking service started.");

        JSONObject record = records("{\"afterSeq\":0}").getJSONObject(0);

        assertEquals("event", record.getString("type"));
        assertEquals("service_started", record.getString("kind"));
        assertEquals("Tracking service started.", record.getString("message"));
        assertTrue(record.getLong("timestamp") > 0);
        assertEquals(1, record.getLong("seq"));
    }

    @Test
    public void mixedFixesAndEventsComeBackInStrictlyIncreasingSequenceOrder() throws Exception {
        journal.appendEvent("service_started", "started");
        journal.append(fix(1000));
        journal.append(fix(4000));
        journal.appendEvent("location_unavailable", "lost");
        journal.append(fix(9000));

        JSONArray all = records("{\"afterSeq\":0}");

        assertEquals(5, all.length());
        for (int i = 0; i < all.length(); i++) assertEquals(i + 1, all.getJSONObject(i).getLong("seq"));
    }

    @Test
    public void afterSeqIsHonouredWhenSentAsAnInteger() throws Exception {
        for (int i = 1; i <= 5; i++) journal.append(fix(i * 1000L));

        JSONArray after = records("{\"afterSeq\":3}");

        assertEquals(2, after.length());
        assertEquals(4, after.getJSONObject(0).getLong("seq"));
    }

    @Test
    public void limitCapsTheBatchAndTheRestFollowsOnTheNextRead() throws Exception {
        for (int i = 1; i <= 5; i++) journal.append(fix(i * 1000L));

        JSONArray first = records("{\"afterSeq\":0,\"limit\":2}");
        JSONArray second = records("{\"afterSeq\":2,\"limit\":2}");

        assertEquals(2, first.length());
        assertEquals(3, second.getJSONObject(0).getLong("seq"));
        assertEquals(4, second.getJSONObject(1).getLong("seq"));
    }

    @Test
    public void emptyBufferReturnsAnEmptyListAndTheLastSequence() throws Exception {
        JSONObject empty = JournalBridge.read(journal, args("{\"afterSeq\":0,\"limit\":2000}"));
        assertEquals(0, empty.getJSONArray("records").length());
        assertEquals(0, empty.getLong("lastSeq"));

        // Also empty once everything is acknowledged, while lastSeq keeps counting.
        journal.append(fix(1000));
        JournalBridge.acknowledge(journal, args("{\"seq\":1}"));
        JSONObject afterAck = JournalBridge.read(journal, args("{\"afterSeq\":1}"));
        assertEquals(0, afterAck.getJSONArray("records").length());
        assertEquals(1, afterAck.getLong("lastSeq"));
    }

    @Test
    public void readingIsRepeatableAndNeverRemovesRecordsBeforeAcknowledgement() throws Exception {
        for (int i = 1; i <= 3; i++) journal.append(fix(i * 1000L));

        JSONArray firstRead = records("{\"afterSeq\":0}");
        JSONArray secondRead = records("{\"afterSeq\":0}");

        assertEquals(3, firstRead.length());
        assertEquals(firstRead.toString(), secondRead.toString());
        assertEquals(3, journal.getPendingCount());
    }

    @Test
    public void acknowledgedRecordsAreGoneAndNewerOnesStillArrive() throws Exception {
        for (int i = 1; i <= 3; i++) journal.append(fix(i * 1000L));
        JournalBridge.acknowledge(journal, args("{\"seq\":3}"));
        journal.append(fix(4000));
        journal.appendEvent("no_fix", "No GPS fix for 21 s.");

        JSONArray remaining = records("{\"afterSeq\":0}");

        assertEquals(2, remaining.length());
        assertEquals(4, remaining.getJSONObject(0).getLong("seq"));
        assertEquals(5, remaining.getJSONObject(1).getLong("seq"));
    }

    @Test
    public void acknowledgingTwiceOrBeyondTheLastSequenceIsHarmless() throws Exception {
        for (int i = 1; i <= 3; i++) journal.append(fix(i * 1000L));
        JournalBridge.acknowledge(journal, args("{\"seq\":2}"));
        JournalBridge.acknowledge(journal, args("{\"seq\":2}"));
        assertEquals(1, journal.getPendingCount());

        JournalBridge.acknowledge(journal, args("{\"seq\":9999}"));
        assertEquals(0, journal.getPendingCount());
        // Sequence numbers must not be reused after an over-large acknowledgement.
        assertEquals(4, journal.append(fix(4000)).getLong("seq"));
    }

    @Test
    public void recordsWrittenWhileTheAppWasSuspendedSurviveAProcessRestartInOrder() throws Exception {
        // The service keeps writing with no listener and no JavaScript running.
        TrackingJournal.setListener(null);
        journal.appendEvent("service_started", "started");
        for (int i = 1; i <= 50; i++) journal.append(fix(i * 3000L));
        JournalBridge.acknowledge(journal, args("{\"seq\":10}"));
        journal.appendEvent("task_removed", "swiped away");

        TrackingJournal afterRestart = new TrackingJournal(directory);
        JSONArray resumed = JournalBridge.read(afterRestart, args("{\"afterSeq\":10,\"limit\":2000}")).getJSONArray("records");

        assertEquals(42, resumed.length());
        long previous = 10;
        for (int i = 0; i < resumed.length(); i++) {
            long seq = resumed.getJSONObject(i).getLong("seq");
            assertEquals(previous + 1, seq);
            previous = seq;
        }
        assertEquals("task_removed", resumed.getJSONObject(resumed.length() - 1).getString("kind"));
    }
}
