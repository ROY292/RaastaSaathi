package com.raastasaathi.partner.tracking;

import android.content.Context;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Append-only, file-backed record of everything the tracking service observes (GPS fixes and
 * service events). The service writes here even when the WebView is suspended or the app process
 * has been restarted, and the React app later reads the records in order and acknowledges them.
 *
 * Every record has a strictly increasing {@code seq}. Records stay on disk until acknowledged.
 */
public class TrackingJournal {

    public interface Listener {
        void onRecord(JSONObject record);
    }

    static final int MAX_RECORDS = 10_000;

    private static TrackingJournal instance;
    private static volatile Listener listener;

    private final File journalFile;
    private final File ackFile;
    private final List<JSONObject> records = new ArrayList<>();
    private long lastSeq;

    public static synchronized TrackingJournal get(Context context) {
        if (instance == null) {
            instance = new TrackingJournal(context.getApplicationContext().getFilesDir());
        }
        return instance;
    }

    public static void setListener(Listener newListener) {
        listener = newListener;
    }

    public TrackingJournal(File directory) {
        journalFile = new File(directory, "tracking-journal.jsonl");
        ackFile = new File(directory, "tracking-acked-seq.txt");
        load();
    }

    private void load() {
        long ackedSeq = readAckedSeq();
        lastSeq = ackedSeq;
        boolean needsRewrite = false;
        if (!journalFile.exists()) return;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream(journalFile), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.trim().isEmpty()) continue;
                try {
                    JSONObject record = new JSONObject(line);
                    long seq = record.optLong("seq", 0);
                    lastSeq = Math.max(lastSeq, seq);
                    if (seq > ackedSeq) records.add(record);
                } catch (JSONException ignored) {
                    // A half-written last line after a crash is dropped and the file is cleaned below.
                    needsRewrite = true;
                }
            }
        } catch (IOException ignored) {
            // An unreadable journal is treated as empty rather than blocking tracking.
        }
        if (needsRewrite) rewriteFile();
    }

    private long readAckedSeq() {
        if (!ackFile.exists()) return 0;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream(ackFile), StandardCharsets.UTF_8))) {
            String line = reader.readLine();
            return line == null ? 0 : Long.parseLong(line.trim());
        } catch (IOException | NumberFormatException e) {
            return 0;
        }
    }

    public JSONObject append(JSONObject record) {
        int dropped = 0;
        synchronized (this) {
            try {
                record.put("seq", ++lastSeq);
            } catch (JSONException e) {
                throw new IllegalStateException(e);
            }
            records.add(record);
            writeLine(record);
            if (records.size() > MAX_RECORDS) {
                dropped = MAX_RECORDS / 10;
                records.subList(0, dropped).clear();
                rewriteFile();
            }
        }
        notifyListener(record);
        if (dropped > 0) {
            appendEvent("journal_overflow", "Phone storage buffer was full; " + dropped + " oldest records were dropped.");
        }
        return record;
    }

    public JSONObject appendEvent(String kind, String message) {
        JSONObject event = new JSONObject();
        try {
            event.put("type", "event");
            event.put("kind", kind);
            event.put("message", message);
            event.put("timestamp", System.currentTimeMillis());
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        return append(event);
    }

    public synchronized List<JSONObject> readAfter(long afterSeq, int limit) {
        List<JSONObject> result = new ArrayList<>();
        for (JSONObject record : records) {
            if (record.optLong("seq", 0) > afterSeq) {
                result.add(record);
                if (result.size() >= limit) break;
            }
        }
        return result;
    }

    public synchronized void acknowledge(long upToSeq) {
        long effective = Math.min(upToSeq, lastSeq);
        if (effective <= 0) return;
        boolean removed = records.removeIf(record -> record.optLong("seq", 0) <= effective);
        writeAckedSeq(Math.max(readAckedSeq(), effective));
        if (removed) rewriteFile();
    }

    public synchronized long getLastSeq() {
        return lastSeq;
    }

    public synchronized int getPendingCount() {
        return records.size();
    }

    private void notifyListener(JSONObject record) {
        Listener current = listener;
        if (current != null) {
            try {
                current.onRecord(record);
            } catch (RuntimeException ignored) {
                // A failing UI listener must never stop GPS collection.
            }
        }
    }

    private void writeLine(JSONObject record) {
        try (FileOutputStream stream = new FileOutputStream(journalFile, true)) {
            stream.write((record.toString() + "\n").getBytes(StandardCharsets.UTF_8));
        } catch (IOException ignored) {
            // Keep the in-memory copy; the next rewrite will persist it.
        }
    }

    private void rewriteFile() {
        File temp = new File(journalFile.getParentFile(), journalFile.getName() + ".tmp");
        try (FileOutputStream stream = new FileOutputStream(temp)) {
            for (JSONObject record : records) {
                stream.write((record.toString() + "\n").getBytes(StandardCharsets.UTF_8));
            }
        } catch (IOException e) {
            return;
        }
        // renameTo replaces the target on Android; the delete-then-rename fallback covers filesystems that refuse.
        if (!temp.renameTo(journalFile)) {
            journalFile.delete();
            if (!temp.renameTo(journalFile)) temp.delete();
        }
    }

    private void writeAckedSeq(long seq) {
        try (FileOutputStream stream = new FileOutputStream(ackFile)) {
            stream.write(Long.toString(seq).getBytes(StandardCharsets.UTF_8));
        } catch (IOException ignored) {
            // Only affects sequence continuity after a restart with an empty journal.
        }
    }
}
