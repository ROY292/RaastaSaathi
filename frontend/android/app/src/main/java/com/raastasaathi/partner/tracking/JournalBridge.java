package com.raastasaathi.partner.tracking;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.List;

/**
 * The journal-facing part of the Capacitor plugin, kept free of Android classes so it can be unit tested.
 *
 * Capacitor hands plugin arguments over as parsed JSON, where small whole numbers are {@code Integer}.
 * {@code PluginCall.getLong()} returns its default for anything that is not a {@code Long}, which made
 * {@code acknowledge} reject every call and {@code getBufferedFixes} ignore {@code afterSeq}. Numbers are
 * therefore read here from any {@link Number}.
 */
final class JournalBridge {

    static final int DEFAULT_LIMIT = 2000;
    static final int MAX_LIMIT = 5000;

    private JournalBridge() {}

    /** Reads a whole number argument of any numeric JSON type; absent or null returns {@code defaultValue}. */
    static long readLong(JSONObject args, String name, long defaultValue) {
        Object value = args == null ? null : args.opt(name);
        if (value == null || JSONObject.NULL.equals(value)) return defaultValue;
        if (value instanceof Number) {
            double asDouble = ((Number) value).doubleValue();
            if (asDouble != Math.floor(asDouble) || Double.isInfinite(asDouble)) {
                throw new IllegalArgumentException(name + " must be a whole number.");
            }
            return ((Number) value).longValue();
        }
        if (value instanceof String) {
            try {
                return Long.parseLong(((String) value).trim());
            } catch (NumberFormatException e) {
                throw new IllegalArgumentException(name + " must be a whole number.");
            }
        }
        throw new IllegalArgumentException(name + " must be a whole number.");
    }

    /** Returns {@code {records: [...], lastSeq}} with records after {@code afterSeq}, oldest first. Does not remove anything. */
    static JSONObject read(TrackingJournal journal, JSONObject args) throws JSONException {
        long afterSeq = readLong(args, "afterSeq", 0);
        long limit = readLong(args, "limit", DEFAULT_LIMIT);
        if (afterSeq < 0) throw new IllegalArgumentException("afterSeq must not be negative.");
        int boundedLimit = (int) Math.max(1, Math.min(limit, MAX_LIMIT));

        List<JSONObject> records = journal.readAfter(afterSeq, boundedLimit);
        JSONArray array = new JSONArray();
        for (JSONObject record : records) array.put(record);
        return new JSONObject().put("records", array).put("lastSeq", journal.getLastSeq());
    }

    /** Permanently removes records up to and including {@code seq}. Safe to repeat. */
    static void acknowledge(TrackingJournal journal, JSONObject args) {
        if (args == null || !args.has("seq") || args.isNull("seq")) throw new IllegalArgumentException("seq is required.");
        long seq = readLong(args, "seq", -1);
        if (seq < 0) throw new IllegalArgumentException("seq must not be negative.");
        journal.acknowledge(seq);
    }
}
