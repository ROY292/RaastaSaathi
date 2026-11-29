import { checkpointPhotoUrl } from "../services/checkpointApi";
import type { CheckpointResponse } from "../types/checkpoint";
import type { LocationResponse } from "../types/location";
import type { GpsQuality } from "../tracking/gpsQuality";
import type { FixRecord } from "../tracking/trackerTypes";
import { checkpointRelationship } from "./checkpointDetails";

type Props = {
  location: LocationResponse;
  checkpoints: CheckpointResponse[] | undefined;
  currentFix: FixRecord | null;
  gpsQuality: GpsQuality;
  selectedId: string | null;
  onSelectCheckpoint: (id: string) => void;
};

function coordinates(latitude: number | null | undefined, longitude: number | null | undefined): string {
  return typeof latitude === "number" && Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && typeof longitude === "number" && Number.isFinite(longitude) && Math.abs(longitude) <= 180
    ? `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`
    : "Coordinates unavailable";
}

export function DeliveryJourneySummary({ location, checkpoints, currentFix, gpsQuality, selectedId, onSelectCheckpoint }: Props) {
  const selected = checkpoints?.find((checkpoint) => checkpoint.id === selectedId);
  return <section className="delivery-journey" aria-labelledby="delivery-journey-title">
    <h3 id="delivery-journey-title">Journey recognition summary</h3>
    <p className="manual-note">Checkpoints are optional, unordered recognition references—not route waypoints, stops or required confirmations. The driving route goes directly to the destination.</p>
    <div className="journey-start">
      <h4>START · Delivery partner</h4>
      {gpsQuality.fresh && currentFix
        ? <p>{coordinates(currentFix.latitude, currentFix.longitude)}</p>
        : <p>{gpsQuality.label}{gpsQuality.ageSeconds !== null ? ` · last fix ${gpsQuality.ageSeconds} seconds ago` : ""}</p>}
      {gpsQuality.fresh && <p>GPS accuracy: {gpsQuality.accuracy === null ? "Unavailable" : `±${Math.round(gpsQuality.accuracy)} m`} · {gpsQuality.label} · Last fix {gpsQuality.ageSeconds} seconds ago</p>}
    </div>
    <section className="journey-references" aria-label="Optional landmark references">
      <h4>Optional landmark references</h4>
      {checkpoints === undefined
        ? <p>Checkpoint reference information is unavailable.</p>
        : checkpoints.length === 0
          ? <p>No optional checkpoint references were provided.</p>
        : <ul>{checkpoints.map((checkpoint) => <li key={checkpoint.id}>
          <button type="button" className="secondary-button" aria-pressed={selected?.id === checkpoint.id} onClick={() => onSelectCheckpoint(checkpoint.id)}>{checkpoint.name}</button>
          <p>{checkpoint.description || "No description provided."}</p>
          <p>Relationship: {checkpointRelationship(checkpoint)}</p>
        </li>)}</ul>}
      {selected && <div className="delivery-map-details" role="region" aria-label="Selected checkpoint details" aria-live="polite">
        <h4>Reference details: {selected.name}</h4>
        <p>{selected.description || "No description provided."}</p>
        <p>Relationship: {checkpointRelationship(selected)}</p>
        {selected.photo_url && <img src={checkpointPhotoUrl(selected.photo_url)} alt={`Map photo of ${selected.name}`} />}
      </div>}
    </section>
    <div className="journey-destination">
      <h4>DESTINATION · Building</h4>
      <p>{location.name} · {coordinates(location.latitude, location.longitude)}</p>
      {location.building_photo_url
        ? <img src={checkpointPhotoUrl(location.building_photo_url)} alt={`Building photograph of ${location.name}`} />
        : <p>No building photograph provided.</p>}
    </div>
    <div className="journey-entrance">
      <h4>FINAL APPROACH · Entrance</h4>
      {location.entrance_latitude !== null && location.entrance_longitude !== null
        ? <p>{coordinates(location.entrance_latitude, location.entrance_longitude)}</p>
        : <p>Entrance coordinates not provided.</p>}
      {location.entrance_photo_url
        ? <img src={checkpointPhotoUrl(location.entrance_photo_url)} alt="Final approach entrance photograph" />
        : <p>No entrance photograph provided.</p>}
    </div>
  </section>;
}
