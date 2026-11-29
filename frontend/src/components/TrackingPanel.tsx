import { useEffect, useState } from "react";

import type { BackgroundTracker } from "../tracking/useBackgroundTracker";
import { formatClock } from "../tracking/trackingRecords";
import type { TrackingStatus } from "../tracking/trackerTypes";

const statusLabels: Record<TrackingStatus, string> = {
  starting: "Waiting for GPS",
  tracking: "Tracking",
  unavailable: "Location unavailable",
  "permission-denied": "Permission required",
  stopped: "Stopped",
};

const statusHints: Record<TrackingStatus, string> = {
  starting: "Waiting for the first GPS fix. This can take up to a minute outdoors.",
  tracking: "GPS fixes are being recorded.",
  unavailable: "No GPS location right now. Check that Location is on and you have a clear view of the sky.",
  "permission-denied": "RaastaSaathi needs precise location permission to track your delivery.",
  stopped: "Tracking is not running.",
};

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  return online;
}

type TrackingPanelProps = {
  tracker: BackgroundTracker;
  /** False until the delivery has been started by the partner. */
  canStart: boolean;
  startBlockedMessage?: string;
};

export function TrackingPanel({ tracker, canStart, startBlockedMessage }: TrackingPanelProps) {
  const now = useNow(1000);
  const online = useOnline();
  const { status, lastFix, device, error, interrupted } = tracker;
  const isActive = status === "starting" || status === "tracking" || (status === "unavailable" && !!device?.serviceRunning);
  const ageSeconds = lastFix ? Math.max(0, Math.round((now - lastFix.timestamp) / 1000)) : null;

  return (
    <section className="tracking-panel" aria-labelledby="tracking-title">
      <h3 id="tracking-title">GPS tracking</h3>
      <p className={`tracking-state tracking-state-${status}`} role="status" aria-live="polite">
        <strong>{statusLabels[status]}</strong>
      </p>
      <p className="manual-note">{error ?? statusHints[status]}</p>
      {interrupted && status === "stopped" && <p className="message error" role="alert">Tracking was interrupted — Android stopped the tracking service. Tap “Start tracking” to continue.</p>}
      {!tracker.isNative && <p className="manual-note">This is browser GPS: it only works while this page is open and the screen is on. Use the Android app for locked-screen tracking.</p>}
      {device && tracker.isNative && device.notifications === "denied" && <p className="message error" role="alert">Notifications are blocked, so the tracking notification is hidden. Tracking still runs, but allow notifications for a visible indicator.</p>}
      {!online && <p className="message error" role="status">You are offline. GPS tracking continues, but delivery updates will fail until you reconnect.</p>}
      {lastFix ? (
        <dl className="tracking-details">
          <div><dt>Latitude</dt><dd>{lastFix.latitude.toFixed(6)}</dd></div>
          <div><dt>Longitude</dt><dd>{lastFix.longitude.toFixed(6)}</dd></div>
          <div><dt>GPS accuracy</dt><dd>{lastFix.accuracy === null ? "Unknown" : `About ${Math.round(lastFix.accuracy)} metres`}</dd></div>
          <div><dt>Last fix</dt><dd>{formatClock(lastFix.timestamp)}{ageSeconds !== null && ` (${ageSeconds} s ago)`}</dd></div>
        </dl>
      ) : <p className="manual-note">No GPS position received yet.</p>}
      <div className="guidance-actions">
        {tracker.isStarting ? (
          <button type="button" className="secondary-button" onClick={() => void tracker.stop()}>Cancel GPS startup</button>
        ) : isActive ? (
          <button type="button" className="secondary-button" onClick={() => void tracker.stop()}>Stop tracking</button>
        ) : (
          <button type="button" disabled={!canStart} onClick={() => void tracker.start()}>{error || status === "permission-denied" || status === "unavailable" ? "Retry tracking" : "Start tracking"}</button>
        )}
        {status === "permission-denied" && <button type="button" className="secondary-button" onClick={() => void tracker.openSettings("app")}>Open app settings</button>}
        {status === "unavailable" && device && !device.locationEnabled && <button type="button" className="secondary-button" onClick={() => void tracker.openSettings("location")}>Open location settings</button>}
      </div>
      {!canStart && !isActive && startBlockedMessage && <p className="manual-note">{startBlockedMessage}</p>}
    </section>
  );
}
