import type { GeoPosition, GeolocationStatus } from "../types/geolocation";

type GpsLocationPanelProps = {
  status: GeolocationStatus;
  position: GeoPosition | null;
  errorMessage: string | null;
  isWatching: boolean;
  onRequestPosition: () => void;
  onStartWatching: () => void;
  onStopWatching: () => void;
  onUseAsBuilding: () => void;
};

function statusMessage(status: GeolocationStatus): string {
  const messages: Record<GeolocationStatus, string> = {
    idle: "Use your device location as a starting point, then confirm the building point on the map.",
    requesting: "Requesting location permission…",
    locating: "Looking for your current location…",
    located: "Current location available. Confirm it before using it as the building point.",
    "permission-denied": "Location permission was denied. You can still select or enter building coordinates manually.",
    "position-unavailable": "Current location is unavailable. You can still select or enter building coordinates manually.",
    timeout: "Finding your location took too long. You can retry or select coordinates manually.",
    unsupported: "This browser does not support location services. Select or enter building coordinates manually.",
    error: "Current location could not be determined. You can retry or select coordinates manually.",
  };
  return messages[status];
}

export function GpsLocationPanel({
  status,
  position,
  errorMessage,
  isWatching,
  onRequestPosition,
  onStartWatching,
  onStopWatching,
  onUseAsBuilding,
}: GpsLocationPanelProps) {
  const isBusy = status === "requesting" || status === "locating";

  return (
    <section className="gps-panel" aria-labelledby="gps-panel-title">
      <h2 id="gps-panel-title">Current location</h2>
      <p role="status" aria-live="polite">{errorMessage ?? statusMessage(status)}</p>
      <div className="gps-actions">
        <button type="button" onClick={onRequestPosition} disabled={isBusy}>Find my location</button>
        {isWatching ? (
          <button type="button" className="secondary-button" onClick={onStopWatching}>Stop live updates</button>
        ) : (
          <button type="button" className="secondary-button" onClick={onStartWatching} disabled={isBusy}>Start live updates</button>
        )}
      </div>
      {position && (
        <div className="gps-details">
          <dl>
            <div><dt>Latitude</dt><dd>{position.latitude.toFixed(6)}</dd></div>
            <div><dt>Longitude</dt><dd>{position.longitude.toFixed(6)}</dd></div>
            <div><dt>Reported accuracy</dt><dd>About {Math.round(position.accuracy)} metres</dd></div>
            <div><dt>Last updated</dt><dd>{new Date(position.timestamp).toLocaleString()}</dd></div>
          </dl>
          <button type="button" onClick={onUseAsBuilding}>Use as building location</button>
        </div>
      )}
      <p className="manual-note">GPS accuracy varies by device and surroundings. It does not automatically identify the delivery entrance.</p>
    </section>
  );
}
