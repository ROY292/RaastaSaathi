import { describe, expect, it } from "vitest";

import { applyRecords, formatLog, initialTrackerState } from "./trackingRecords";
import type { EventRecord, FixRecord } from "./trackerTypes";

const T0 = Date.UTC(2026, 10, 29, 10, 0, 0);

function fix(seq: number, secondsAfterStart: number, accuracy: number | null = 8): FixRecord {
  const timestamp = T0 + secondsAfterStart * 1000;
  return { seq, type: "fix", latitude: 12.9716 + seq * 0.0001, longitude: 77.5946, accuracy, timestamp, receivedAt: timestamp };
}

function event(seq: number, kind: EventRecord["kind"], secondsAfterStart: number, message = kind): EventRecord {
  return { seq, type: "event", kind, message, timestamp: T0 + secondsAfterStart * 1000 };
}

describe("applyRecords", () => {
  it("moves through starting and tracking and keeps the latest fix with its accuracy", () => {
    let state = applyRecords(initialTrackerState(), [event(1, "service_started", 0)], T0);
    expect(state.status).toBe("starting");
    state = applyRecords(state, [fix(2, 3, 12)], T0 + 3000);
    expect(state.status).toBe("tracking");
    expect(state.lastFix).toMatchObject({ seq: 2, accuracy: 12 });
  });

  it("processes a buffered batch in sequence order and reports the late delivery", () => {
    const batch = [fix(4, 9), fix(2, 3), fix(3, 6), fix(1, 0)];
    const state = applyRecords(initialTrackerState(), batch, T0 + 120_000);
    expect(state.stats.fixes).toBe(4);
    expect(state.stats.outOfOrder).toBe(0);
    expect(state.lastFix?.seq).toBe(4);
    expect(state.lastSeq).toBe(4);
    expect(state.stats.bufferedDelivered).toBe(4);
    expect(state.entries.some((entry) => entry.kind === "app" && entry.text.includes("buffered"))).toBe(true);
    const fixTimes = state.entries.filter((entry) => entry.kind === "fix").map((entry) => entry.time);
    expect(fixTimes).toEqual([...fixTimes].sort((a, b) => a - b));
  });

  it("ignores records that were already processed", () => {
    const first = applyRecords(initialTrackerState(), [fix(1, 0), fix(2, 3)], T0 + 3000);
    const second = applyRecords(first, [fix(1, 0), fix(2, 3)], T0 + 4000);
    expect(second).toBe(first);
    expect(second.stats.fixes).toBe(2);
  });

  it("logs a gap when consecutive fixes are more than 10 seconds apart", () => {
    let state = applyRecords(initialTrackerState(), [event(1, "service_started", 0), fix(2, 1), fix(3, 4)], T0 + 4000);
    expect(state.stats.gaps).toBe(0);
    state = applyRecords(state, [fix(4, 64)], T0 + 64_000);
    expect(state.stats.gaps).toBe(1);
    expect(state.stats.longestGapMs).toBe(60_000);
    expect(state.entries.some((entry) => entry.kind === "gap" && entry.text.includes("1 min"))).toBe(true);
  });

  it("does not report a gap across a deliberate stop and restart", () => {
    let state = applyRecords(initialTrackerState(), [fix(1, 0), event(2, "service_stopped", 1)], T0 + 1000);
    state = applyRecords(state, [event(3, "service_started", 300), fix(4, 303)], T0 + 303_000);
    expect(state.stats.gaps).toBe(0);
    expect(state.status).toBe("tracking");
  });

  it("keeps the gap when Android restarts the service", () => {
    let state = applyRecords(initialTrackerState(), [event(1, "service_started", 0), fix(2, 3)], T0 + 3000);
    state = applyRecords(state, [event(3, "service_restarted", 90), fix(4, 93)], T0 + 93_000);
    expect(state.stats.restarts).toBe(1);
    expect(state.stats.gaps).toBe(1);
  });

  it("maps availability, permission and stop events to visible states", () => {
    let state = applyRecords(initialTrackerState(), [event(1, "service_started", 0), fix(2, 3)], T0 + 3000);
    state = applyRecords(state, [event(3, "location_unavailable", 10)], T0 + 10_000);
    expect(state.status).toBe("unavailable");
    state = applyRecords(state, [event(4, "location_available", 20)], T0 + 20_000);
    expect(state.status).toBe("starting");
    state = applyRecords(state, [fix(5, 23)], T0 + 23_000);
    expect(state.status).toBe("tracking");
    state = applyRecords(state, [event(6, "permission_lost", 30)], T0 + 30_000);
    expect(state.status).toBe("permission-denied");
    state = applyRecords(state, [event(7, "service_stopped", 31)], T0 + 31_000);
    expect(state.status).toBe("stopped");
  });

  it("handles fixes without a reported accuracy and formats the log", () => {
    const state = applyRecords(initialTrackerState(), [fix(1, 0, null)], T0);
    expect(state.entries[0].text).toContain("accuracy unknown");
    expect(formatLog(state.entries)).toContain("[FIX]");
  });
});
