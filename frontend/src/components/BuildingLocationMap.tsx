import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

import type { GeoPosition } from "../types/geolocation";

type BuildingPosition = { latitude: number; longitude: number } | null;

type BuildingLocationMapProps = {
  currentPosition: GeoPosition | null;
  buildingPosition: BuildingPosition;
  onBuildingPositionChange: (position: { latitude: number; longitude: number }) => void;
  readOnly?: boolean;
};

const INDIA_CENTER: L.LatLngExpression = [20.5937, 78.9629];

export function BuildingLocationMap({ currentPosition, buildingPosition, onBuildingPositionChange, readOnly = false }: BuildingLocationMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const buildingMarkerRef = useRef<L.CircleMarker | null>(null);
  const currentMarkerRef = useRef<L.CircleMarker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const onPositionChangeRef = useRef(onBuildingPositionChange);
  const fittedToPartnerRef = useRef(false);

  useEffect(() => { onPositionChangeRef.current = onBuildingPositionChange; }, [onBuildingPositionChange]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, { scrollWheelZoom: false }).setView(INDIA_CENTER, 4);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "© OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);
    const onMapClick = (event: L.LeafletMouseEvent) => {
      if (!readOnly) onPositionChangeRef.current({ latitude: event.latlng.lat, longitude: event.latlng.lng });
    };
    map.on("click", onMapClick);
    mapRef.current = map;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => map.invalidateSize());
    observer?.observe(containerRef.current);
    return () => {
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, [readOnly]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    buildingMarkerRef.current?.remove();
    buildingMarkerRef.current = null;
    if (buildingPosition) {
      const point: L.LatLngExpression = [buildingPosition.latitude, buildingPosition.longitude];
      buildingMarkerRef.current = L.circleMarker(point, { color: "#0f766e", fillColor: "#0f766e", fillOpacity: 1, radius: 9 })
        .bindTooltip("Building location")
        .addTo(map);
      map.setView(point, Math.max(map.getZoom(), 16));
    }
  }, [buildingPosition]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    currentMarkerRef.current?.remove();
    accuracyCircleRef.current?.remove();
    currentMarkerRef.current = null;
    accuracyCircleRef.current = null;
    if (currentPosition) {
      const point: L.LatLngExpression = [currentPosition.latitude, currentPosition.longitude];
      currentMarkerRef.current = L.circleMarker(point, { color: "#1d4ed8", fillColor: "#2563eb", fillOpacity: 1, radius: 7 })
        .bindTooltip("Current GPS position")
        .addTo(map);
      accuracyCircleRef.current = L.circle(point, { radius: currentPosition.accuracy, color: "#2563eb", fillColor: "#60a5fa", fillOpacity: 0.15 }).addTo(map);
      if (!buildingPosition) map.setView(point, 16);
      else if (readOnly && !fittedToPartnerRef.current) {
        // Show the partner and the destination together the first time a position arrives.
        fittedToPartnerRef.current = true;
        map.fitBounds(L.latLngBounds([point, [buildingPosition.latitude, buildingPosition.longitude]]), { padding: [32, 32], maxZoom: 17 });
      }
    }
  }, [buildingPosition, currentPosition, readOnly]);

  return (
    <section className="map-section" aria-labelledby="building-map-title">
      <h2 id="building-map-title">{readOnly ? "Building location" : "Confirm building location"}</h2>
      <p>{readOnly ? "The resident-provided approximate building point." : "Tap the map to set the approximate building point. This is separate from the delivery entrance."}</p>
      {!buildingPosition && (
        <p className="map-empty-state" role="status">
          {currentPosition
            ? "GPS is visible on the map, but it has not been confirmed as the building location."
            : "No building location selected yet. Tap the map to choose the approximate building point."}
        </p>
      )}
      <div ref={containerRef} className="location-map" role="application" aria-label={readOnly ? "Map showing the building location" : "Map for selecting the building location"} />
    </section>
  );
}
