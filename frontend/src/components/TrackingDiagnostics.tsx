import { useState } from "react";

import type { BackgroundTracker } from "../tracking/useBackgroundTracker";
import { formatDuration } from "../tracking/trackingRecords";

const VISIBLE_ENTRIES = 100;

export function HyperOsGuide({ tracker }: { tracker: BackgroundTracker }) {
  return (
    <details className="hyperos-guide">
      <summary>POCO / Xiaomi HyperOS: keep tracking alive with the screen locked</summary>
      <p className="manual-note">Menu names vary slightly between HyperOS versions. Do these once, then run the locked-screen test.</p>
      <ol>
        <li><strong>Location:</strong> allow <em>Precise</em> location. “While using the app” is enough because tracking starts while the app is open; if tracking still stops, try “Allow all the time”.</li>
        <li><strong>Notifications:</strong> allow notifications so the tracking notification is visible.</li>
        <li><strong>Autostart:</strong> Settings → Apps → Manage apps → RaastaSaathi → turn on <em>Autostart</em>.</li>
        <li><strong>Battery:</strong> Settings → Apps → Manage apps → RaastaSaathi → <em>Battery saver</em> → choose <em>No restrictions</em>.</li>
        <li><strong>Lock in Recents:</strong> open Recents, long-press the RaastaSaathi card and tap the lock icon so it is not cleared.</li>
        <li><strong>Battery saver:</strong> keep the phone’s global Battery saver off during the test, then repeat with it on to see the difference.</li>
        <li>Do not swipe the app away or use “Force stop” unless you are testing recovery.</li>
      </ol>
      <div className="guidance-actions">
        <button type="button" className="secondary-button" onClick={() => void tracker.openSettings("app")}>App info</button>
        <button type="button" className="secondary-button" onClick={() => void tracker.openSettings("autostart")}>Autostart</button>
        <button type="button" className="secondary-button" onClick={() => void tracker.openSettings("battery")}>Battery optimisation</button>
        <button type="button" className="secondary-button" onClick={() => void tracker.openSettings("notifications")}>Notifications</button>
        <button type="button" className="secondary-button" onClick={() => void tracker.openSettings("location")}>Location</button>
      </div>
    </details>
  );
}

export function TrackingDiagnostics({ tracker }: { tracker: BackgroundTracker }) {
  const { stats, entries, device, status } = tracker;
  const [copied, setCopied] = useState<string | null>(null);
  const isActive = status === "starting" || status === "tracking" || (status === "unavailable" && !!device?.trackingRequested);
  const recent = entries.slice(-VISIBLE_ENTRIES).reverse();

  async function copyLog(): Promise<void> {
    try {
      await navigator.clipboard.writeText(tracker.logText());
      setCopied(`Copied ${entries.length} log lines.`);
    } catch {
      setCopied("Could not copy automatically. Select the log text and copy it manually.");
    }
  }

  return (
    <section className="tracking-diagnostics" aria-label="GPS diagnostics">
      <p className="manual-note">
        Use this to test background GPS without a delivery code. Press <strong>Start GPS test</strong>, lock the screen, walk for a while, then come back and read the log.
      </p>
      <div className="guidance-actions">
        {tracker.isStarting
          ? <button type="button" className="secondary-button" onClick={() => void tracker.stop()}>Cancel GPS startup</button>
          : isActive
          ? <button type="button" className="secondary-button" onClick={() => void tracker.stop()}>Stop GPS test</button>
          : <button type="button" onClick={() => void tracker.start()}>Start GPS test</button>}
        <button type="button" className="secondary-button" onClick={() => void tracker.refresh()}>Refresh</button>
      </div>
      {tracker.error && <p className="message error" role="alert">{tracker.error}</p>}
      <label className="checkbox-row">
        <input type="checkbox" checked={tracker.wakeLock} disabled={isActive} onChange={(event) => tracker.setWakeLock(event.target.checked)} />
        Keep CPU awake while tracking (uses more battery; applies on next start)
      </label>
      <dl className="tracking-details tracking-stats">
        <div><dt>Fixes received</dt><dd>{stats.fixes}</dd></div>
        <div><dt>Gaps over 10 s</dt><dd>{stats.gaps}</dd></div>
        <div><dt>Longest gap</dt><dd>{stats.longestGapMs ? formatDuration(stats.longestGapMs) : "none"}</dd></div>
        <div><dt>Service restarts</dt><dd>{stats.restarts}</dd></div>
        <div><dt>Buffered fixes delivered late</dt><dd>{stats.bufferedDelivered}</dd></div>
        <div><dt>Out-of-order fixes</dt><dd>{stats.outOfOrder}</dd></div>
      </dl>
      {device && (
        <p className="manual-note">
          Device: {[device.manufacturer, device.model].filter(Boolean).join(" ") || "browser"}
          {device.osName ? ` · ${device.osName}` : ""}{device.androidVersion ? ` · Android ${device.androidVersion}` : ""}
          {device.ignoringBatteryOptimizations !== undefined && ` · battery optimisation exempt: ${device.ignoringBatteryOptimizations ? "yes" : "no"}`}
          {` · location permission: ${device.location} · notifications: ${device.notifications} · location services: ${device.locationEnabled ? "on" : "off"}`}
        </p>
      )}
      <HyperOsGuide tracker={tracker} />
      <div className="guidance-actions">
        <button type="button" className="secondary-button" onClick={() => void copyLog()}>Copy log</button>
        <button type="button" className="secondary-button" onClick={tracker.clearLog}>Clear log</button>
      </div>
      {copied && <p className="manual-note" role="status">{copied}</p>}
      <ol className="tracking-log" aria-label="GPS log, newest first">
        {recent.length === 0 ? <li className="manual-note">No log entries yet.</li> : recent.map((entry, index) => (
          <li key={`${entry.id}-${entries.length - 1 - index}`} className={`log-${entry.kind}`}>
            <time>{new Date(entry.time).toLocaleTimeString("en-GB", { hour12: false })}</time> {entry.text}
          </li>
        ))}
      </ol>
      {entries.length > VISIBLE_ENTRIES && <p className="manual-note">Showing the latest {VISIBLE_ENTRIES} of {entries.length} entries. “Copy log” copies all of them.</p>}
    </section>
  );
}
