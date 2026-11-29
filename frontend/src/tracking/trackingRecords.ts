import type { EventRecord, FixRecord, TrackingRecord, TrackingStatus } from "./trackerTypes";

export const GAP_THRESHOLD_MS = 10_000;
export const BUFFERED_DELIVERY_THRESHOLD_MS = 15_000;
export const MAX_LOG_ENTRIES = 1000;

export type DiagnosticKind = "fix" | "event" | "gap" | "app" | "error";

export type DiagnosticEntry = { id: string; time: number; kind: DiagnosticKind; text: string };

export type TrackerStats = {
  fixes: number;
  gaps: number;
  longestGapMs: number;
  restarts: number;
  bufferedDelivered: number;
  outOfOrder: number;
};

export type TrackerState = {
  status: TrackingStatus;
  lastFix: FixRecord | null;
  /** Highest native sequence number already processed (used to ignore duplicates). */
  lastSeq: number;
  /** Timestamp of the previous fix in the current tracking session, used to measure gaps. */
  gapBaseline: number | null;
  stats: TrackerStats;
  entries: DiagnosticEntry[];
};

export const emptyStats: TrackerStats = { fixes: 0, gaps: 0, longestGapMs: 0, restarts: 0, bufferedDelivered: 0, outOfOrder: 0 };

export function initialTrackerState(): TrackerState {
  return { status: "stopped", lastFix: null, lastSeq: 0, gapBaseline: null, stats: emptyStats, entries: [] };
}

export function formatClock(time: number): string {
  return new Date(time).toLocaleTimeString("en-GB", { hour12: false });
}

export function formatDuration(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} min ${seconds % 60} s`;
}

/**
 * The native service assigns sequence numbers in the order fixes are written (each batch from Android is
 * sorted by GPS time first), so sequence order is timestamp order. `outOfOrder` in the stats would expose
 * any violation. Events share the same sequence so they stay correctly placed between fixes.
 */
export function orderRecords(records: TrackingRecord[]): TrackingRecord[] {
  return [...records].sort((a, b) => a.seq - b.seq);
}

export function appendEntry(state: TrackerState, entry: Omit<DiagnosticEntry, "id"> & { id?: string }): TrackerState {
  const id = entry.id ?? `app-${entry.time}-${state.entries.length}`;
  const entries = [...state.entries, { ...entry, id }];
  return { ...state, entries: entries.length > MAX_LOG_ENTRIES ? entries.slice(entries.length - MAX_LOG_ENTRIES) : entries };
}

function statusAfterEvent(current: TrackingStatus, event: EventRecord): TrackingStatus {
  switch (event.kind) {
    case "service_started":
    case "service_restarted":
      return "starting";
    case "service_stopped":
    case "start_failed":
      return "stopped";
    case "location_unavailable":
    case "no_fix":
      return "unavailable";
    case "location_available":
      return current === "unavailable" ? "starting" : current;
    case "permission_lost":
      return "permission-denied";
    default:
      return current;
  }
}

const eventLabels: Record<EventRecord["kind"], string> = {
  service_started: "SERVICE STARTED",
  service_restarted: "SERVICE RESTARTED BY ANDROID",
  service_stopped: "SERVICE STOPPED",
  location_unavailable: "LOCATION UNAVAILABLE",
  location_available: "LOCATION AVAILABLE",
  no_fix: "NO GPS FIX",
  permission_lost: "PERMISSION LOST",
  task_removed: "APP SWIPED AWAY",
  start_failed: "START FAILED",
  journal_overflow: "BUFFER OVERFLOW",
};

export function formatFixText(fix: FixRecord): string {
  const accuracy = fix.accuracy === null ? "accuracy unknown" : `±${Math.round(fix.accuracy)} m`;
  return `${fix.latitude.toFixed(6)}, ${fix.longitude.toFixed(6)} ${accuracy}`;
}

/**
 * Applies a batch of native records to the tracker state. Duplicates (already-seen sequence numbers)
 * are ignored, records are processed in timestamp order, and gaps / buffered deliveries are logged.
 * Pure function: `now` is the time the batch reached JavaScript.
 */
export function applyRecords(state: TrackerState, incoming: TrackingRecord[], now: number): TrackerState {
  const fresh = orderRecords(incoming.filter((record) => record.seq > state.lastSeq));
  if (fresh.length === 0) return state;

  let next = state;
  const oldestReceived = Math.min(...fresh.map((record) => (record.type === "fix" ? record.receivedAt ?? record.timestamp : record.timestamp)));
  const delayMs = now - oldestReceived;
  if (fresh.length > 1 && delayMs > BUFFERED_DELIVERY_THRESHOLD_MS) {
    next = {
      ...appendEntry(next, {
        time: now,
        kind: "app",
        text: `Delivered ${fresh.length} buffered records in order; the oldest was recorded ${formatDuration(delayMs)} earlier (${formatClock(oldestReceived)}).`,
      }),
      stats: { ...next.stats, bufferedDelivered: next.stats.bufferedDelivered + fresh.length },
    };
  }

  for (const record of fresh) {
    next = { ...next, lastSeq: Math.max(next.lastSeq, record.seq) };
    if (record.type === "event") {
      next = appendEntry({ ...next, status: statusAfterEvent(next.status, record) }, {
        id: `n-${record.seq}`,
        time: record.timestamp,
        kind: "event",
        text: `${eventLabels[record.kind] ?? record.kind}: ${record.message}`,
      });
      if (record.kind === "service_started") next = { ...next, gapBaseline: null };
      if (record.kind === "service_restarted") next = { ...next, stats: { ...next.stats, restarts: next.stats.restarts + 1 } };
      continue;
    }

    const stats = { ...next.stats, fixes: next.stats.fixes + 1 };
    if (next.lastFix && record.timestamp < next.lastFix.timestamp) stats.outOfOrder += 1;
    let entryState: TrackerState = { ...next, status: "tracking", lastFix: record, stats };
    if (next.gapBaseline !== null) {
      const gapMs = record.timestamp - next.gapBaseline;
      if (gapMs > GAP_THRESHOLD_MS) {
        entryState = appendEntry(
          { ...entryState, stats: { ...stats, gaps: stats.gaps + 1, longestGapMs: Math.max(stats.longestGapMs, gapMs) } },
          { id: `g-${record.seq}`, time: record.timestamp, kind: "gap", text: `GAP of ${formatDuration(gapMs)} without a GPS fix (${formatClock(next.gapBaseline)} → ${formatClock(record.timestamp)})` },
        );
      }
    }
    next = appendEntry({ ...entryState, gapBaseline: record.timestamp }, { id: `n-${record.seq}`, time: record.timestamp, kind: "fix", text: formatFixText(record) });
  }
  return next;
}

export function formatLog(entries: DiagnosticEntry[]): string {
  return entries
    .map((entry) => `${new Date(entry.time).toISOString()} [${entry.kind.toUpperCase()}] ${entry.text}`)
    .join("\n");
}
