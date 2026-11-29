export type FixRecord = {
  seq: number;
  type: "fix";
  latitude: number;
  longitude: number;
  accuracy: number | null;
  /** Time of the GPS fix itself (milliseconds since 1970), not the time it reached JavaScript. */
  timestamp: number;
  elapsedRealtimeMs?: number;
  /** When the native service received the fix. */
  receivedAt?: number;
  speed?: number | null;
  bearing?: number | null;
  provider?: string | null;
};

export type EventKind =
  | "service_started"
  | "service_restarted"
  | "service_stopped"
  | "location_unavailable"
  | "location_available"
  | "no_fix"
  | "permission_lost"
  | "task_removed"
  | "start_failed"
  | "journal_overflow";

export type EventRecord = {
  seq: number;
  type: "event";
  kind: EventKind;
  message: string;
  timestamp: number;
};

export type TrackingRecord = FixRecord | EventRecord;

export type TrackingStatus = "starting" | "tracking" | "unavailable" | "permission-denied" | "stopped";

export type TrackerPermissions = {
  location: "granted" | "approximate" | "denied" | "prompt";
  notifications: "granted" | "denied";
  locationEnabled: boolean;
};

export type TrackerStatus = TrackerPermissions & {
  serviceRunning: boolean;
  trackingRequested: boolean;
  lastSeq: number;
  pendingCount: number;
  ignoringBatteryOptimizations?: boolean;
  manufacturer?: string;
  model?: string;
  androidVersion?: string;
  osName?: string;
};

export type SettingsTarget = "app" | "location" | "notifications" | "battery" | "autostart";

export type TrackerErrorCode = "PERMISSION_DENIED" | "LOCATION_DISABLED" | "START_FAILED" | "UNSUPPORTED";

export interface LocationTrackerPlugin {
  checkPermissions(): Promise<TrackerPermissions>;
  requestPermissions(): Promise<TrackerPermissions>;
  start(options: { wakeLock?: boolean }): Promise<TrackerStatus>;
  stop(): Promise<void>;
  getStatus(): Promise<TrackerStatus>;
  getBufferedFixes(options: { afterSeq?: number; limit?: number }): Promise<{ records: TrackingRecord[]; lastSeq: number }>;
  acknowledge(options: { seq: number }): Promise<void>;
  openSettings(options: { target: SettingsTarget }): Promise<{ fallback: boolean }>;
  addListener(eventName: "record", listener: (record: TrackingRecord) => void): Promise<{ remove: () => Promise<void> }>;
}
