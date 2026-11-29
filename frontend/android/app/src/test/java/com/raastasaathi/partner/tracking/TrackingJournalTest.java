package com.raastasaathi.partner.tracking;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

public class TrackingJournalTest {

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    private static JSONObject fix(long timestamp) throws Exception {
        return new JSONObject().put("type", "fix").put("latitude", 12.9).put("longitude", 77.6).put("accuracy", 8.0).put("timestamp", timestamp);
    }

    @Test
    public void assignsIncreasingSequenceNumbersAndReturnsRecordsInOrder() throws Exception {
        TrackingJournal journal = new TrackingJournal(folder.newFolder());
        journal.append(fix(1000));
        journal.appendEvent("service_started", "started");
        journal.append(fix(4000));

        List<JSONObject> records = journal.readAfter(0, 100);
        assertEquals(3, records.size());
        assertEquals(1, records.get(0).getLong("seq"));
        assertEquals(2, records.get(1).getLong("seq"));
        assertEquals("event", records.get(1).getString("type"));
        assertEquals(3, records.get(2).getLong("seq"));
        assertEquals(2, journal.readAfter(1, 100).size());
    }

    @Test
    public void keepsRecordsAcrossRestartUntilAcknowledged() throws Exception {
        java.io.File directory = folder.newFolder();
        TrackingJournal first = new TrackingJournal(directory);
        for (int i = 1; i <= 5; i++) first.append(fix(i * 1000L));
        first.acknowledge(2);

        TrackingJournal reopened = new TrackingJournal(directory);
        List<JSONObject> records = reopened.readAfter(0, 100);
        assertEquals(3, records.size());
        assertEquals(3, records.get(0).getLong("seq"));
        assertEquals(5, reopened.getLastSeq());
    }

    @Test
    public void sequenceContinuesAfterEverythingWasAcknowledged() throws Exception {
        java.io.File directory = folder.newFolder();
        TrackingJournal first = new TrackingJournal(directory);
        first.append(fix(1000));
        first.append(fix(2000));
        first.acknowledge(2);

        TrackingJournal reopened = new TrackingJournal(directory);
        assertEquals(0, reopened.getPendingCount());
        assertEquals(3, reopened.append(fix(3000)).getLong("seq"));
    }

    @Test
    public void notifiesListenerForEveryRecordAndSurvivesListenerFailure() throws Exception {
        TrackingJournal journal = new TrackingJournal(folder.newFolder());
        List<Long> seen = new ArrayList<>();
        TrackingJournal.setListener(record -> {
            seen.add(record.optLong("seq"));
            throw new IllegalStateException("UI went away");
        });
        try {
            journal.append(fix(1000));
            journal.append(fix(2000));
        } finally {
            TrackingJournal.setListener(null);
        }
        assertEquals(2, seen.size());
        assertEquals(2, journal.getPendingCount());
    }

    @Test
    public void dropsOldestRecordsWhenBufferOverflowsAndSaysSo() throws Exception {
        TrackingJournal journal = new TrackingJournal(folder.newFolder());
        for (int i = 0; i < TrackingJournal.MAX_RECORDS + 1; i++) journal.append(fix(i));

        List<JSONObject> records = journal.readAfter(0, TrackingJournal.MAX_RECORDS * 2);
        assertTrue(records.size() < TrackingJournal.MAX_RECORDS + 1);
        JSONObject last = records.get(records.size() - 1);
        assertEquals("journal_overflow", last.getString("kind"));
        assertTrue(records.get(0).getLong("seq") > 1);
    }

    @Test
    public void skipsHalfWrittenLastLineAfterACrash() throws Exception {
        java.io.File directory = folder.newFolder();
        TrackingJournal first = new TrackingJournal(directory);
        first.append(fix(1000));
        try (java.io.FileWriter writer = new java.io.FileWriter(new java.io.File(directory, "tracking-journal.jsonl"), true)) {
            writer.write("{\"seq\":2,\"type\":\"fi");
        } catch (IOException e) {
            throw new AssertionError(e);
        }
        TrackingJournal recovered = new TrackingJournal(directory);
        assertEquals(1, recovered.getPendingCount());
        recovered.append(fix(2000));
        assertEquals(2, new TrackingJournal(directory).getPendingCount());
    }
}
