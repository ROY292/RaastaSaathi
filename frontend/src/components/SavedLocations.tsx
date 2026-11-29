import { useCallback, useEffect, useState } from "react";

import { getLocations, LocationApiError } from "../services/locationApi";
import { LandmarkList } from "./LandmarkManager";
import { getLocationLandmarks } from "../services/landmarkApi";
import type { LandmarkResponse } from "../types/landmark";
import type { LocationResponse } from "../types/location";

type SavedLocationsProps = {
  refreshToken: number;
  onCreateDelivery?: (location: LocationResponse) => void;
  isCreatingDelivery?: boolean;
  onEditLocation?: (location: LocationResponse) => void;
  onShowDelivery?: (location: LocationResponse) => void;
};

function ExistingLandmarks({ locationId }: { locationId: string }) {
  const [landmarks, setLandmarks] = useState<LandmarkResponse[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    getLocationLandmarks(locationId).then((items) => { if (active) setLandmarks(items); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [locationId]);
  if (error) return <p className="message error" role="alert">Previously saved landmark photos could not be loaded.</p>;
  return landmarks.length ? <LandmarkList landmarks={landmarks} title="Previously saved landmarks" /> : null;
}

function formatCreatedAt(createdAt: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function SavedLocations({ refreshToken, onCreateDelivery, onShowDelivery, onEditLocation, isCreatingDelivery = false }: SavedLocationsProps) {
  const [locations, setLocations] = useState<LocationResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedLocationId, setCopiedLocationId] = useState<string | null>(null);

  const loadLocations = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      setLocations(await getLocations());
    } catch (error) {
      setErrorMessage(error instanceof LocationApiError ? error.message : "Saved locations could not be loaded. Please try again.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => { void loadLocations(); }, [loadLocations, refreshToken]);

  async function copyLocationId(locationId: string) {
    try {
      await navigator.clipboard?.writeText(locationId);
      setCopiedLocationId(locationId);
    } catch {
      setCopiedLocationId(null);
    }
  }

  return (
    <section className="saved-locations" aria-labelledby="saved-locations-title">
      <div className="section-heading">
        <div><p className="eyebrow">Saved places</p><h2 id="saved-locations-title">Saved Locations</h2></div>
        <button className="secondary-button" type="button" onClick={() => void loadLocations()} disabled={isLoading}>
          {isLoading ? "Refreshing…" : "Refresh"}
        </button>
      </div>
      {isLoading && <p className="message loading" role="status">Loading saved locations…</p>}
      {!isLoading && errorMessage && (
        <div className="message error" role="alert"><p>{errorMessage}</p><button className="secondary-button" type="button" onClick={() => void loadLocations()}>Retry</button></div>
      )}
      {!isLoading && !errorMessage && locations.length === 0 && <p className="message empty-state">No locations saved yet. Add your first location above.</p>}
      {!isLoading && !errorMessage && locations.length > 0 && (
        <ul className="location-list">
          {locations.map((location) => (
            <li key={location.id} className="location-card">
              <h3>{location.name}</h3>
              <p>{location.landmark_description}</p>
              {location.notes && <p className="location-notes">Note: {location.notes}</p>}
              <p>Checkpoints: {location.checkpoint_count ?? "unavailable"}</p>
              <p className="location-date">Saved {formatCreatedAt(location.created_at)}</p>
              <div className="location-id-row">
                <code title={location.id}>{location.id}</code>
                <button className="copy-button" type="button" onClick={() => void copyLocationId(location.id)} aria-label={`Copy location ID for ${location.name}`}>
                  {copiedLocationId === location.id ? "Copied" : "Copy ID"}
                </button>
              </div>
              {onCreateDelivery && (
                <button className="secondary-button create-delivery-button" type="button" onClick={() => onCreateDelivery(location)} disabled={isCreatingDelivery}>
                  {isCreatingDelivery ? "Creating delivery…" : "Create demo delivery"}
                </button>
              )}
              {onShowDelivery && <button className="secondary-button" type="button" onClick={() => onShowDelivery(location)} disabled={isCreatingDelivery}>Show existing delivery code</button>}
              {onEditLocation && <button className="secondary-button" type="button" onClick={() => onEditLocation(location)}>Edit map</button>}
              <ExistingLandmarks locationId={location.id} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
