import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TrackerStatus, TrackingRecord } from "./trackerTypes";

const plugin = vi.hoisted(() => ({
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  getStatus: vi.fn(),
  getBufferedFixes: vi.fn(),
  acknowledge: vi.fn(),
  openSettings: vi.fn(),
  addListener: vi.fn(),
}));

vi.mock("./locationTracker", () => ({ LocationTracker: plugin }));

import { useBackgroundTracker } from "./useBackgroundTracker";
import { TrackingPanel } from "../components/TrackingPanel";

const T0 = Date.now();
const idleStatus: TrackerStatus = {
  location: "granted", notifications: "granted", locationEnabled: true,
  serviceRunning: false, trackingRequested: false, lastSeq: 0, pendingCount: 0,
};

function fix(seq: number, secondsAgo: number): TrackingRecord {
  const timestamp = T0 - secondsAgo * 1000;
  return { seq, type: "fix", latitude: 12.97, longitude: 77.59, accuracy: 9, timestamp, receivedAt: timestamp };
}

let listener: ((record: TrackingRecord) => void) | null = null;

beforeEach(() => {
  window.localStorage.clear();
  listener = null;
  Object.values(plugin).forEach((mock) => mock.mockReset());
  plugin.getStatus.mockResolvedValue(idleStatus);
  plugin.getBufferedFixes.mockResolvedValue({ records: [], lastSeq: 0 });
  plugin.acknowledge.mockResolvedValue(undefined);
  plugin.addListener.mockImplementation(async (_name: string, callback: (record: TrackingRecord) => void) => {
    listener = callback;
    return { remove: vi.fn().mockResolvedValue(undefined) };
  });
});

afterEach(() => { vi.restoreAllMocks(); });

describe("useBackgroundTracker buffered record retrieval", () => {
  type Rec = TrackingRecord;

  /** In-memory stand-in for the native journal with the same contract as TrackingJournal / JournalBridge. */
  function installFakeJournal(initial: Rec[] = []) {
    const journal = { records: [...initial], lastSeq: initial.reduce((max, record) => Math.max(max, record.seq), 0), failAck: false };
    plugin.getStatus.mockImplementation(async () => ({ ...idleStatus, serviceRunning: true, trackingRequested: true, lastSeq: journal.lastSeq }));
    plugin.getBufferedFixes.mockImplementation(async ({ afterSeq = 0, limit = 2000 }: { afterSeq?: number; limit?: number }) => ({
      records: journal.records.filter((record) => record.seq > afterSeq).slice(0, limit),
      lastSeq: journal.lastSeq,
    }));
    plugin.acknowledge.mockImplementation(async ({ seq }: { seq: number }) => {
      if (typeof seq !== "number") throw new Error("seq is required.");
      if (journal.failAck) throw new Error("bridge unavailable");
      journal.records = journal.records.filter((record) => record.seq > seq);
    });
    return {
      journal,
      add(record: Rec) { journal.records.push(record); journal.lastSeq = Math.max(journal.lastSeq, record.seq); },
    };
  }

  const startedEvent = (seq: number, secondsAgo: number): TrackingRecord => ({ seq, type: "event", kind: "service_started", message: "Tracking service started.", timestamp: T0 - secondsAgo * 1000 });

  it("does not mistake an older buffered snapshot for a journal reset after a live fix arrives", async () => {
    let finish!: (value: { records: TrackingRecord[]; lastSeq: number }) => void;
    plugin.getBufferedFixes.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValue({ records: [], lastSeq: 2 });
    const { result } = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(plugin.getBufferedFixes).toHaveBeenCalled());
    act(() => listener?.(fix(1, 1)));
    await act(async () => { finish({ records: [], lastSeq: 0 }); });
    act(() => listener?.(fix(2, 0)));
    expect(result.current.lastFix?.seq).toBe(2);
    expect(result.current.stats.fixes).toBe(2);
  });

  it("shows a buffered fix with its latitude, longitude, accuracy and timestamp", async () => {
    installFakeJournal([fix(1, 2)]);
    const { result } = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(result.current.lastFix).not.toBeNull());
    expect(result.current.lastFix).toMatchObject({ seq: 1, latitude: 12.97, longitude: 77.59, accuracy: 9, timestamp: T0 - 2000 });
    expect(result.current.entries.some((entry) => entry.text.includes("Could not"))).toBe(false);
  });

  it("applies a buffered service event to the visible state and log", async () => {
    installFakeJournal([startedEvent(1, 5)]);
    const { result } = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(result.current.entries.some((entry) => entry.text.includes("SERVICE STARTED"))).toBe(true));
    expect(result.current.status).toBe("starting");
  });

  it("handles an empty buffer without errors or acknowledgements", async () => {
    installFakeJournal([]);
    const { result } = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(plugin.getBufferedFixes).toHaveBeenCalled());
    await act(async () => { await result.current.refresh(); });
    expect(plugin.acknowledge).not.toHaveBeenCalled();
    expect(result.current.entries.some((entry) => entry.kind === "error" && entry.text.includes("buffered"))).toBe(false);
    expect(result.current.stats.fixes).toBe(0);
  });

  it("acknowledges with a numeric seq, after which the phone no longer returns those records", async () => {
    const fake = installFakeJournal([fix(1, 6), fix(2, 3)]);
    const { result } = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(result.current.stats.fixes).toBe(2));
    await waitFor(() => expect(plugin.acknowledge).toHaveBeenCalledWith({ seq: 2 }));
    expect(fake.journal.records).toHaveLength(0);

    fake.add(fix(3, 0));
    await act(async () => { await result.current.refresh(); });
    expect(result.current.stats.fixes).toBe(3);
    expect(result.current.lastFix?.seq).toBe(3);
  });

  it("keeps records on the phone and never shows them twice when acknowledgement fails and reading is repeated", async () => {
    const fake = installFakeJournal([fix(1, 6), fix(2, 3)]);
    fake.journal.failAck = true;
    const { result } = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(result.current.stats.fixes).toBe(2));
    await act(async () => { await result.current.refresh(); });
    await act(async () => { await result.current.refresh(); });

    expect(result.current.stats.fixes).toBe(2);
    expect(fake.journal.records).toHaveLength(2);
    expect(result.current.entries.some((entry) => entry.text.includes("Could not acknowledge"))).toBe(true);
    expect(result.current.entries.some((entry) => entry.text.includes("Could not read buffered"))).toBe(false);

    fake.journal.failAck = false;
    await act(async () => { await result.current.refresh(); });
    await act(async () => { await result.current.refresh(); });
    expect(result.current.stats.fixes).toBe(2);
  });

  it("counts a service event once even when it arrives both live and from the buffer", async () => {
    const fake = installFakeJournal([]);
    const { result } = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(plugin.addListener).toHaveBeenCalled());
    const restarted: TrackingRecord = { seq: 1, type: "event", kind: "service_restarted", message: "Android restarted the tracking service.", timestamp: T0 };

    fake.add(restarted);
    act(() => listener?.(restarted));
    act(() => listener?.(restarted));
    await act(async () => { await result.current.refresh(); });

    expect(result.current.stats.restarts).toBe(1);
    expect(result.current.entries.filter((entry) => entry.text.includes("RESTARTED BY ANDROID"))).toHaveLength(1);
  });

  it("recovers after the app was suspended: only records after what was already shown arrive, in order", async () => {
    const fake = installFakeJournal([startedEvent(1, 60), fix(2, 57), fix(3, 54)]);
    const first = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(first.result.current.stats.fixes).toBe(2));
    first.unmount();

    // JavaScript is gone; the native service keeps writing.
    for (let seq = 4; seq <= 20; seq += 1) fake.add(fix(seq, 54 - (seq - 3) * 3));
    fake.add({ seq: 21, type: "event", kind: "task_removed", message: "The app was swiped away from Recents; the tracking service is still running.", timestamp: T0 });
    const callsBefore = plugin.getBufferedFixes.mock.calls.length;

    const resumed = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(resumed.result.current.entries.some((entry) => entry.text.includes("APP SWIPED AWAY"))).toBe(true));
    expect(plugin.getBufferedFixes.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(plugin.getBufferedFixes.mock.calls[callsBefore][0]).toMatchObject({ afterSeq: expect.any(Number) });

    const fixTimes = resumed.result.current.entries.filter((entry) => entry.kind === "fix").map((entry) => entry.time);
    expect(fixTimes).toEqual([...fixTimes].sort((a, b) => a - b));
    expect(new Set(resumed.result.current.entries.map((entry) => entry.id)).size).toBe(resumed.result.current.entries.length);
    expect(resumed.result.current.lastFix?.seq).toBe(20);
    expect(resumed.result.current.stats.outOfOrder).toBe(0);
  });
});

describe("useBackgroundTracker", () => {
  it("returns the tracking control to a usable retry after a startup error", async () => {
    plugin.checkPermissions.mockResolvedValue(idleStatus);
    plugin.start.mockRejectedValueOnce(new Error("GPS failed"));
    function Panel() {
      return <TrackingPanel tracker={useBackgroundTracker()} canStart />;
    }
    render(<Panel />);
    fireEvent.click(screen.getByRole("button", { name: "Start tracking" }));
    await waitFor(() => expect(screen.getByText("GPS failed")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Retry tracking" })).toBeEnabled();
  });

  it("prevents concurrent starts and resets the startup indicator after failure", async () => {
    plugin.checkPermissions.mockResolvedValue(idleStatus);
    let reject!: (error: Error) => void;
    plugin.start.mockReturnValue(new Promise((_resolve, fail) => { reject = fail; }));
    const { result } = renderHook(() => useBackgroundTracker());
    let first!: Promise<boolean>;
    await act(async () => { first = result.current.start(); });
    await waitFor(() => expect(plugin.start).toHaveBeenCalledOnce());
    expect(result.current.isStarting).toBe(true);
    await act(async () => { expect(await result.current.start()).toBe(false); });
    await act(async () => { reject(new Error("GPS failed")); expect(await first).toBe(false); });
    expect(result.current.error).toBe("GPS failed");
    expect(result.current.isStarting).toBe(false);
    expect(result.current.status).toBe("stopped");
  });

  it("times out an unanswered permission prompt and ignores a late answer", async () => {
    vi.useFakeTimers();
    try {
      let resolve!: (value: typeof idleStatus) => void;
      plugin.checkPermissions.mockResolvedValue({ ...idleStatus, location: "prompt" });
      plugin.requestPermissions.mockReturnValue(new Promise((done) => { resolve = done; }));
      const { result } = renderHook(() => useBackgroundTracker());
      let start!: Promise<boolean>;
      await act(async () => { start = result.current.start(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
      expect(await start).toBe(false);
      expect(result.current.error).toMatch(/timed out/i);
      expect(result.current.isStarting).toBe(false);
      await act(async () => { resolve(idleStatus); });
      expect(plugin.start).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("shows Permission denied and does not start the service when permission is refused", async () => {
    plugin.checkPermissions.mockResolvedValue({ ...idleStatus, location: "prompt" });
    plugin.requestPermissions.mockResolvedValue({ ...idleStatus, location: "denied" });
    const { result } = renderHook(() => useBackgroundTracker());
    await act(async () => { expect(await result.current.start()).toBe(false); });
    expect(result.current.status).toBe("permission-denied");
    expect(result.current.error).toMatch(/denied/i);
    expect(plugin.start).not.toHaveBeenCalled();
  });

  it("shows Location unavailable when GPS is switched off", async () => {
    plugin.checkPermissions.mockResolvedValue(idleStatus);
    plugin.start.mockRejectedValue(Object.assign(new Error("Location (GPS) is turned off."), { code: "LOCATION_DISABLED" }));
    const { result } = renderHook(() => useBackgroundTracker());
    await act(async () => { await result.current.start(); });
    expect(result.current.status).toBe("unavailable");
    expect(result.current.error).toContain("turned off");
  });

  it("starts the service, then shows fixes delivered by the phone and acknowledges them", async () => {
    plugin.checkPermissions.mockResolvedValue(idleStatus);
    plugin.start.mockResolvedValue({ ...idleStatus, serviceRunning: true, trackingRequested: true });
    const { result } = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(plugin.addListener).toHaveBeenCalled());
    await act(async () => { expect(await result.current.start()).toBe(true); });
    expect(plugin.start).toHaveBeenCalledWith({ wakeLock: false });
    expect(result.current.status).toBe("starting");

    act(() => listener?.(fix(1, 0)));
    expect(result.current.status).toBe("tracking");
    expect(result.current.lastFix).toMatchObject({ latitude: 12.97, accuracy: 9 });
  });

  it("delivers fixes buffered while JavaScript was suspended, in order, when the app resumes", async () => {
    plugin.getStatus.mockResolvedValue({ ...idleStatus, serviceRunning: true, trackingRequested: true, lastSeq: 4 });
    plugin.getBufferedFixes
      .mockResolvedValueOnce({ records: [fix(1, 90), fix(2, 60), fix(3, 30), fix(4, 3)], lastSeq: 4 })
      .mockResolvedValue({ records: [], lastSeq: 4 });
    const { result } = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(result.current.stats.fixes).toBe(4));
    expect(result.current.stats.bufferedDelivered).toBe(4);
    expect(result.current.stats.outOfOrder).toBe(0);
    expect(result.current.lastFix?.seq).toBe(4);
    expect(result.current.stats.gaps).toBe(3);
    expect(plugin.acknowledge).toHaveBeenCalledWith({ seq: 4 });
  });

  it("falls back to reading the buffer when a live record arrives out of sequence", async () => {
    plugin.getStatus.mockResolvedValue({ ...idleStatus, serviceRunning: true, trackingRequested: true });
    const { result } = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(plugin.addListener).toHaveBeenCalled());
    plugin.getBufferedFixes.mockResolvedValue({ records: [fix(1, 6), fix(2, 3), fix(3, 0)], lastSeq: 3 });
    act(() => listener?.(fix(3, 0)));
    await waitFor(() => expect(result.current.stats.fixes).toBe(3));
    expect(result.current.lastFix?.seq).toBe(3);
  });

  it("reports an interrupted session when the service died but tracking had been requested", async () => {
    plugin.getStatus.mockResolvedValue({ ...idleStatus, serviceRunning: false, trackingRequested: true });
    window.localStorage.setItem("raastasaathi.tracking.v1", JSON.stringify({ lastSeq: 0, entries: [] }));
    const { result } = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(result.current.interrupted).toBe(true));
    expect(result.current.status).toBe("stopped");
  });

  it("stops tracking and shows Stopped", async () => {
    plugin.getStatus.mockResolvedValue({ ...idleStatus, serviceRunning: true, trackingRequested: true });
    plugin.stop.mockResolvedValue(undefined);
    const { result } = renderHook(() => useBackgroundTracker());
    await waitFor(() => expect(result.current.status).toBe("starting"));
    plugin.getStatus.mockResolvedValue(idleStatus);
    await act(async () => { await result.current.stop(); });
    expect(plugin.stop).toHaveBeenCalled();
    expect(result.current.status).toBe("stopped");
  });
});
