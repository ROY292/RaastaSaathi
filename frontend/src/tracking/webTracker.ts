import { WebPlugin } from "@capacitor/core";

import type { SettingsTarget, TrackerPermissions, TrackerStatus, TrackingRecord } from "./trackerTypes";

type NewRecord = { type: "fix"; latitude: number; longitude: number; accuracy: number | null; timestamp: number; receivedAt: number; speed: number | null; bearing: number | null }
  | { type: "event"; kind: Extract<TrackingRecord, { type: "event" }>["kind"]; message: string; timestamp: number };

class TrackerError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

/** Foreground-only browser fallback with the same shape as the native plugin. It cannot track while the screen is locked. */
export class WebLocationTracker extends WebPlugin {
  private records: TrackingRecord[] = [];
  private seq = 0;
  private watchId: number | null = null;

  private push(record: NewRecord): void {
    const stored = { ...record, seq: ++this.seq } as TrackingRecord;
    this.records.push(stored);
    void this.notifyListeners("record", stored);
  }

  private async permissions(): Promise<TrackerPermissions> {
    let location: TrackerPermissions["location"] = "prompt";
    try {
      const result = await navigator.permissions?.query({ name: "geolocation" });
      if (result) location = result.state === "granted" ? "granted" : result.state === "denied" ? "denied" : "prompt";
    } catch {
      // Some browsers do not support querying geolocation permission.
    }
    return { location, notifications: "granted", locationEnabled: true };
  }

  async checkPermissions(): Promise<TrackerPermissions> {
    return this.permissions();
  }

  async requestPermissions(): Promise<TrackerPermissions> {
    if (!navigator.geolocation) throw new TrackerError("This browser does not support location services.", "UNSUPPORTED");
    const location = await new Promise<TrackerPermissions["location"]>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        () => resolve("granted"),
        (error) => {
          if (error.code === error.PERMISSION_DENIED) resolve("denied");
          else reject(new TrackerError(error.message || "GPS location is unavailable. Check location settings and try again.", "LOCATION_DISABLED"));
        },
        { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
      );
    });
    return { location, notifications: "granted", locationEnabled: true };
  }

  async start(): Promise<TrackerStatus> {
    if (!navigator.geolocation) throw new TrackerError("This browser does not support location services.", "UNSUPPORTED");
    if (this.watchId === null) {
      this.push({ type: "event", kind: "service_started", message: "Browser GPS started. It stops when the screen locks or the page is hidden.", timestamp: Date.now() });
      this.watchId = navigator.geolocation.watchPosition(
        (position) => this.push({
          type: "fix",
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: position.timestamp,
          receivedAt: Date.now(),
          speed: position.coords.speed,
          bearing: position.coords.heading,
        }),
        (error) => {
          if (error.code === error.PERMISSION_DENIED) {
            this.stopWatching("Location permission was denied.");
            this.push({ type: "event", kind: "permission_lost", message: "Location permission was denied.", timestamp: Date.now() });
          } else {
            this.push({ type: "event", kind: "location_unavailable", message: error.message || "Location is currently unavailable.", timestamp: Date.now() });
          }
        },
        { enableHighAccuracy: true, timeout: 30_000, maximumAge: 0 },
      );
    }
    return this.getStatus();
  }

  private stopWatching(reason: string): void {
    if (this.watchId === null) return;
    navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    this.push({ type: "event", kind: "service_stopped", message: reason, timestamp: Date.now() });
  }

  async stop(): Promise<void> {
    this.stopWatching("Stopped from the app.");
  }

  async getStatus(): Promise<TrackerStatus> {
    const running = this.watchId !== null;
    return { ...(await this.permissions()), serviceRunning: running, trackingRequested: running, lastSeq: this.seq, pendingCount: this.records.length };
  }

  async getBufferedFixes(options: { afterSeq?: number; limit?: number }): Promise<{ records: TrackingRecord[]; lastSeq: number }> {
    const afterSeq = options.afterSeq ?? 0;
    const limit = options.limit ?? 2000;
    return { records: this.records.filter((record) => record.seq > afterSeq).slice(0, limit), lastSeq: this.seq };
  }

  async acknowledge(options: { seq: number }): Promise<void> {
    this.records = this.records.filter((record) => record.seq > options.seq);
  }

  async openSettings(_options: { target: SettingsTarget }): Promise<{ fallback: boolean }> {
    return { fallback: true };
  }
}
