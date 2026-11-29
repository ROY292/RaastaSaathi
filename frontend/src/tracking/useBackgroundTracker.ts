import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";

import { LocationTracker } from "./locationTracker";
import {
  appendEntry,
  applyRecords,
  formatLog,
  initialTrackerState,
  type DiagnosticEntry,
  type TrackerState,
} from "./trackingRecords";
import type { SettingsTarget, TrackerStatus, TrackingRecord, TrackingStatus } from "./trackerTypes";

const STORAGE_KEY = "raastasaathi.tracking.v1";
const WAKE_LOCK_KEY = "raastasaathi.tracking.wakeLock";
const DRAIN_LIMIT = 2000;
const POLL_INTERVAL_MS = 5000;
const ACK_EVERY = 10;
// Android starts the service asynchronously; do not judge it "not running" for a few seconds after Start.
const START_GRACE_MS = 5000;
const START_TIMEOUT_MS = 30000;

function withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), START_TIMEOUT_MS);
    promise.then(
      (value) => { window.clearTimeout(timer); resolve(value); },
      (error: unknown) => { window.clearTimeout(timer); reject(error); },
    );
  });
}

type Persisted = { lastSeq: number; entries: DiagnosticEntry[] };

function loadState(): TrackerState {
  const base = initialTrackerState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Persisted;
    return { ...base, lastSeq: saved.lastSeq ?? 0, entries: Array.isArray(saved.entries) ? saved.entries : [] };
  } catch {
    return base;
  }
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : typeof error === "object" && error !== null && "message" in error ? String((error as { message: unknown }).message) : "Unknown error";
}

/**
 * Starts and stops native GPS tracking and mirrors what the Android service recorded.
 * The service (not this hook) collects fixes; this hook only reads and displays them.
 */
export function useBackgroundTracker() {
  const stateRef = useRef<TrackerState>(loadState());
  const [state, setState] = useState<TrackerState>(stateRef.current);
  const [device, setDevice] = useState<TrackerStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [interrupted, setInterrupted] = useState(false);
  const [wakeLock, setWakeLockState] = useState(() => window.localStorage.getItem(WAKE_LOCK_KEY) === "true");
  const wakeLockRef = useRef(wakeLock);
  const draining = useRef<Promise<void> | null>(null);
  const drainAgain = useRef(false);
  const sinceAck = useRef(0);
  const persistTimer = useRef<number | null>(null);
  const startingRef = useRef(false);
  const [isStarting, setIsStarting] = useState(false);
  const startGeneration = useRef(0);
  const pendingServiceStart = useRef(false);
  const lastStartAtRef = useRef(0);

  const commit = useCallback((next: TrackerState) => {
    stateRef.current = next;
    setState(next);
    if (persistTimer.current === null) {
      persistTimer.current = window.setTimeout(() => {
        persistTimer.current = null;
        try {
          const saved: Persisted = { lastSeq: stateRef.current.lastSeq, entries: stateRef.current.entries };
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
        } catch {
          // Storage may be full or unavailable; diagnostics just will not survive a reload.
        }
      }, 1500);
    }
  }, []);

  const note = useCallback((kind: DiagnosticEntry["kind"], text: string, status?: TrackingStatus) => {
    const current = stateRef.current;
    const withStatus = status ? { ...current, status } : current;
    commit(appendEntry(withStatus, { time: Date.now(), kind, text }));
  }, [commit]);

  const ingest = useCallback((records: TrackingRecord[]) => {
    for (const record of records) {
      if (record.seq <= stateRef.current.lastSeq) continue;
      if (record.type === "fix" || (record.type === "event" && record.kind === "location_available")) setError(null);
      else if (record.type === "event" && (record.kind === "start_failed" || record.kind === "permission_lost" || record.kind === "location_unavailable" || record.kind === "no_fix")) setError(record.message);
    }
    commit(applyRecords(stateRef.current, records, Date.now()));
  }, [commit]);

  const runDrain = useCallback(async () => {
    do {
      drainAgain.current = false;
      for (;;) {
        const afterSeq = stateRef.current.lastSeq;
        const { records, lastSeq } = await LocationTracker.getBufferedFixes({ afterSeq, limit: DRAIN_LIMIT });
        if (lastSeq < afterSeq && stateRef.current.lastSeq === afterSeq) {
          // The phone's journal was reset (for example app data cleared); start counting again.
          commit({ ...stateRef.current, lastSeq: 0 });
          continue;
        }
        if (records.length === 0) break;
        ingest(records);
        // Only after the records are in React state may the phone discard them. A failure here keeps them
        // on the phone; the next read returns only records after lastSeq, so nothing is shown twice.
        try {
          await LocationTracker.acknowledge({ seq: stateRef.current.lastSeq });
          sinceAck.current = 0;
        } catch (caught) {
          note("error", `Could not acknowledge GPS records (they stay safely on the phone): ${errorMessage(caught)}`);
        }
        if (records.length < DRAIN_LIMIT) break;
      }
    } while (drainAgain.current);
  }, [commit, ingest, note]);

  const drain = useCallback(async () => {
    if (draining.current) {
      drainAgain.current = true;
      return draining.current;
    }
    draining.current = runDrain().catch((caught: unknown) => note("error", `Could not read buffered GPS fixes: ${errorMessage(caught)}`)).finally(() => { draining.current = null; });
    return draining.current;
  }, [note, runDrain]);

  const refresh = useCallback(async () => {
    try {
      const status = await LocationTracker.getStatus();
      setDevice(status);
      await drain();
      const current = stateRef.current;
      const justStarted = startingRef.current || Date.now() - lastStartAtRef.current < START_GRACE_MS;
      if (!status.serviceRunning) {
        setInterrupted(status.trackingRequested);
        const isStale = status.trackingRequested
          ? current.status !== "stopped" && current.status !== "permission-denied"
          : current.status === "starting" || current.status === "tracking";
        if (isStale && !justStarted) {
          note("error", status.trackingRequested
            ? "The tracking service is no longer running even though tracking was started. Android may have stopped it."
            : "The tracking service is not running.", "stopped");
        }
      } else {
        setInterrupted(false);
        if (current.status === "stopped") commit({ ...current, status: "starting" });
      }
    } catch (caught) {
      note("error", `Could not read tracking status: ${errorMessage(caught)}`);
    }
  }, [commit, drain, note]);

  useEffect(() => {
    let active = true;
    let handle: { remove: () => Promise<void> } | null = null;

    void LocationTracker.addListener("record", (record) => {
      if (record.seq === stateRef.current.lastSeq + 1) {
        ingest([record]);
        sinceAck.current += 1;
        if (sinceAck.current >= ACK_EVERY) {
          sinceAck.current = 0;
          void LocationTracker.acknowledge({ seq: stateRef.current.lastSeq }).catch(() => undefined);
        }
      } else {
        void drain();
      }
    }).then((added) => {
      if (active) handle = added; else void added.remove();
    });
    void refresh();

    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    const onOnline = () => note("app", "Network is back online. GPS tracking is not affected by network loss.");
    const onOffline = () => note("app", "Network is offline. GPS tracking continues on the phone; delivery status updates will fail until it reconnects.");
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    const poll = window.setInterval(() => { if (document.visibilityState === "visible") void drain(); }, POLL_INTERVAL_MS);

    return () => {
      active = false;
      void handle?.remove();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.clearInterval(poll);
      if (persistTimer.current !== null) window.clearTimeout(persistTimer.current);
    };
  }, [drain, ingest, note, refresh]);

  const start = useCallback(async (): Promise<boolean> => {
    if (startingRef.current) return false;
    if (pendingServiceStart.current) {
      setError("A previous GPS startup is still pending. Please wait for it to finish before retrying.");
      return false;
    }
    const generation = ++startGeneration.current;
    startingRef.current = true;
    setIsStarting(true);
    setError(null);
    setInterrupted(false);
    note("app", `Start requested (CPU wake lock ${wakeLockRef.current ? "on" : "off"}).`, "starting");
    try {
      let permissions = await withTimeout(LocationTracker.checkPermissions(), "Checking location permission timed out. Please try again.");
      if (generation !== startGeneration.current) return false;
      if (permissions.location !== "granted") permissions = await withTimeout(LocationTracker.requestPermissions(), "Location permission request timed out. Check your permission settings and try again.");
      if (generation !== startGeneration.current) return false;
      if (permissions.location !== "granted") {
        const message = permissions.location === "approximate"
          ? "Only approximate location was allowed. Delivery tracking needs precise location."
          : "Location permission was denied. Tracking cannot start.";
        setError(message);
        note("error", message, "permission-denied");
        return false;
      }
      pendingServiceStart.current = true;
      const serviceStart = LocationTracker.start({ wakeLock: wakeLockRef.current }).then(async (result) => {
        if (generation !== startGeneration.current) await LocationTracker.stop();
        return result;
      }).finally(() => { pendingServiceStart.current = false; });
      const started = await withTimeout(serviceStart, "Starting GPS timed out. Check location settings and try again.");
      if (generation !== startGeneration.current) return false;
      setDevice(started);
      lastStartAtRef.current = Date.now();
      void drain();
      return true;
    } catch (caught) {
      if (generation !== startGeneration.current) return false;
      startGeneration.current++;
      const code = errorCode(caught);
      const message = errorMessage(caught);
      setError(message);
      note("error", `Start failed (${code ?? "unknown"}): ${message}`, code === "LOCATION_DISABLED" ? "unavailable" : code === "PERMISSION_DENIED" ? "permission-denied" : "stopped");
      return false;
    } finally {
      if (generation === startGeneration.current || generation + 1 === startGeneration.current) {
        startingRef.current = false;
        setIsStarting(false);
      }
    }
  }, [drain, note]);

  const stop = useCallback(async (): Promise<void> => {
    startGeneration.current++;
    startingRef.current = false;
    setIsStarting(false);
    try {
      await LocationTracker.stop();
      note("app", "Stop requested.");
      void drain();
      if (stateRef.current.status !== "stopped") commit({ ...stateRef.current, status: "stopped" });
      setInterrupted(false);
      setError(null);
      setDevice(await LocationTracker.getStatus());
    } catch (caught) {
      const message = `Could not stop GPS tracking: ${errorMessage(caught)}`;
      setError(message);
      note("error", message);
    }
  }, [commit, drain, note]);

  const openSettings = useCallback(async (target: SettingsTarget) => {
    try {
      const result = await LocationTracker.openSettings({ target });
      if (result.fallback) note("app", `The ${target} settings page is not available on this phone; opened the app info page instead.`);
    } catch (caught) {
      note("error", `Could not open settings: ${errorMessage(caught)}`);
    }
  }, [note]);

  const setWakeLock = useCallback((value: boolean) => {
    wakeLockRef.current = value;
    setWakeLockState(value);
    window.localStorage.setItem(WAKE_LOCK_KEY, String(value));
  }, []);

  const clearLog = useCallback(() => {
    commit({ ...stateRef.current, entries: [], stats: { ...stateRef.current.stats, gaps: 0, longestGapMs: 0, restarts: 0, bufferedDelivered: 0, outOfOrder: 0, fixes: 0 } });
  }, [commit]);

  const logText = useCallback(() => formatLog(stateRef.current.entries), []);

  return {
    isNative: Capacitor.isNativePlatform(),
    status: state.status,
    isStarting,
    lastFix: state.lastFix,
    stats: state.stats,
    entries: state.entries,
    device,
    error,
    interrupted,
    wakeLock,
    setWakeLock,
    start,
    stop,
    refresh,
    openSettings,
    clearLog,
    logText,
  };
}

export type BackgroundTracker = ReturnType<typeof useBackgroundTracker>;
