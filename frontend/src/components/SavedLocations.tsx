import { useCallback, useEffect, useState } from "react";

import { getLocations, LocationApiError } from "../services/locationApi";
import { LandmarkManager } from "./LandmarkManager";
import type { LocationResponse } from "../types/location";

type SavedLocationsProps = {
  refreshToken: number;
  onCreateDelivery?: (location: LocationResponse) => void;
  isCreatingDelivery?: boolean;
};

function formatCreatedAt(createdAt: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function SavedLocations({ refreshToken, onCreateDelivery, isCreatingDelivery = false }: SavedLocationsProps) {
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
              <LandmarkManager locationId={location.id} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
