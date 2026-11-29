import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

import { checkpointPhotoUrl } from "../services/checkpointApi";
import type { CheckpointResponse } from "../types/checkpoint";
import type { LocationResponse } from "../types/location";
import type { FixRecord, TrackingStatus } from "../tracking/trackerTypes";
import { assessGpsFix } from "../tracking/gpsQuality";
import { useRoadRoute } from "../tracking/useRoadRoute";
import type { RoadRoute } from "../services/roadRouting";
import { DeliveryJourneySummary } from "./DeliveryJourneySummary";
import { locationMarkerIcons } from "./ResidentEditorMap";

type Point = { latitude: number; longitude: number };

export function validCoordinates(latitude: unknown, longitude: unknown): latitude is number {
  return typeof latitude === "number" && Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && typeof longitude === "number" && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}

function point(latitude: unknown, longitude: unknown): Point | null {
  if (!validCoordinates(latitude, longitude) || typeof longitude !== "number") return null;
  return { latitude, longitude };
}

type Props = { location: LocationResponse; checkpoints: CheckpointResponse[] | undefined; currentFix: FixRecord | null; trackingStatus?: TrackingStatus; children?: (route: RoadRoute | null, routeUpdatedAt: number | null, routeFailed: boolean) => ReactNode };

export function DeliveryMap({ location, checkpoints, currentFix, trackingStatus = "stopped", children }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const mapInteracted = useRef(false);
  const routeAutoFitDone = useRef(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const building = useMemo(() => point(location.latitude, location.longitude), [location.latitude, location.longitude]);
  const entrance = useMemo(() => point(location.entrance_latitude, location.entrance_longitude), [location.entrance_latitude, location.entrance_longitude]);
  const destination = entrance ?? building;
  const { route, routeUpdatedAt, routeFailed, message: routeMessage, approximateOrigin } = useRoadRoute(currentFix, trackingStatus, destination);
  const gpsQuality = assessGpsFix(currentFix, now);
  const current = useMemo(() => gpsQuality.fresh && currentFix ? point(currentFix.latitude, currentFix.longitude) : null, [gpsQuality.fresh, currentFix]);

  useEffect(() => {
    if (!containerRef.current) return;
    const map = L.map(containerRef.current, { scrollWheelZoom: false }).setView([20.5937, 78.9629], 4);
    map.createPane("roadRoute").style.zIndex = "350";
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "© OpenStreetMap contributors", maxZoom: 19,
    }).addTo(map);
    mapRef.current = map;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => map.invalidateSize());
    observer?.observe(containerRef.current);
    return () => { observer?.disconnect(); map.remove(); mapRef.current = null; };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const layer = L.layerGroup().addTo(map);
    const bounds: L.LatLngExpression[] = [];
    function marker(position: Point, label: string, kind: keyof typeof locationMarkerIcons, color: string, onSelect?: () => void) {
      const coordinates: L.LatLngExpression = [position.latitude, position.longitude];
      bounds.push(coordinates);
      const icon = L.divIcon({
        className: "editor-marker-wrapper",
        html: `<span class="editor-marker" style="background:${color}"><svg viewBox="0 0 24 24" aria-hidden="true">${locationMarkerIcons[kind]}</svg></span>`,
        iconSize: [34, 34], iconAnchor: [17, 17],
      });
      const item = L.marker(coordinates, { icon, title: label, keyboard: true }).addTo(layer);
      const tooltip = document.createElement("span");
      tooltip.textContent = label;
      item.bindTooltip(tooltip);
      if (onSelect) item.on("click", onSelect);
    }
    if (building) marker(building, "Building", "building", "#0f766e");
    if (entrance) marker(entrance, "Entrance", "entrance", "#7c3aed");
    checkpoints?.forEach((checkpoint) => {
      const position = point(checkpoint.latitude, checkpoint.longitude);
      if (position) marker(position, checkpoint.name, "checkpoint", "#b45309", () => setSelectedId(checkpoint.id));
    });
    if (bounds.length) map.fitBounds(L.latLngBounds(bounds), { padding: [35, 35], maxZoom: 18 });
    return () => { layer.remove(); };
  }, [building, entrance, checkpoints]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !current || !currentFix) return;
    const coordinates: L.LatLngExpression = [current.latitude, current.longitude];
    const layer = L.layerGroup().addTo(map);
    L.circleMarker(coordinates, { color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1, radius: 9 })
      .bindTooltip("Current GPS position").addTo(layer);
    if (gpsQuality.accuracy !== null) {
      L.circle(coordinates, { radius: gpsQuality.accuracy, color: "#2563eb", fillColor: "#60a5fa", fillOpacity: 0.15 })
        .bindTooltip(`GPS reported accuracy: ±${Math.round(gpsQuality.accuracy)} m`).addTo(layer);
    }
    return () => { layer.remove(); };
  }, [current, currentFix, gpsQuality.accuracy]);

  useEffect(() => {
    if (!mapRef.current || !route) return;
    const casing = L.polyline(route.coordinates, { pane: "roadRoute", color: "#fff", weight: 9, opacity: 0.95, interactive: false }).addTo(mapRef.current);
    const line = L.polyline(route.coordinates, { pane: "roadRoute", color: "#1d4ed8", weight: 5, opacity: 1, interactive: false }).addTo(mapRef.current);
    return () => { line.remove(); casing.remove(); };
  }, [route]);

  useEffect(() => {
    if (!mapRef.current || !route || routeAutoFitDone.current) return;
    routeAutoFitDone.current = true;
    if (mapInteracted.current) return;
    const bounds = L.latLngBounds(route.coordinates);
    if (destination) bounds.extend([destination.latitude, destination.longitude]);
    if (current) bounds.extend([current.latitude, current.longitude]);
    mapRef.current.fitBounds(bounds, { padding: [35, 35], maxZoom: 18 });
  }, [route, destination, current]);

  return <section className="map-section" aria-labelledby="delivery-map-title">
    <h2 id="delivery-map-title">Delivery map</h2>
    <p>Building, entrance and optional landmarks are shown. Tap a checkpoint for details.</p>
    <div ref={containerRef} className="location-map" role="application" aria-label="Delivery destination map"
      onPointerDown={() => { mapInteracted.current = true; }}
      onWheel={() => { mapInteracted.current = true; }}
      onKeyDown={() => { mapInteracted.current = true; }} />
    {children?.(route, routeUpdatedAt, routeFailed)}
    <p className="delivery-map-legend">⌂ Building · ▣ Entrance · ◆ Checkpoint · ● Blue: your GPS position</p>
    <section aria-label="Road route" aria-live="polite">
      <h3>Driving navigation to {location.name}</h3>
      <p>{routeMessage}</p>
      {route && approximateOrigin && <p>Approximate starting position: this route used low-confidence or unknown GPS accuracy. Do not rely on it for precise arrival.</p>}
      {route && <p>Driving distance (last route response): {(route.distance / 1000).toFixed(1)} km · {Math.ceil(route.duration / 60)} min estimated driving time</p>}
      {destination && <p className="manual-note">Destination: {entrance ? "Entrance" : "Building (no entrance provided)"}. Route estimates are from the routing service and are not continuously updated.</p>}
      <p className="manual-note">Driving route: OSRM road geometry · map data © OpenStreetMap contributors. No pedestrian route is provided.</p>
      {route && <button type="button" className="secondary-button" onClick={() => {
        const bounds = L.latLngBounds(route.coordinates);
        if (destination) bounds.extend([destination.latitude, destination.longitude]);
        if (current) bounds.extend([current.latitude, current.longitude]);
        mapRef.current?.fitBounds(bounds, { padding: [35, 35], maxZoom: 18 });
      }}>Show full route</button>}
    </section>
    <button type="button" className="secondary-button" disabled={!current} onClick={() => {
      mapInteracted.current = true;
      if (current) mapRef.current?.setView([current.latitude, current.longitude], Math.max(mapRef.current.getZoom(), 16));
    }}>Recenter on current location</button>
    <section className={`gps-quality gps-quality-${gpsQuality.confidence}`} aria-label="GPS quality" aria-live="polite">
      <h3>GPS quality: {gpsQuality.label}</h3>
      {!currentFix && <p>Start tracking to receive a GPS fix.</p>}
      {currentFix && <p>{gpsQuality.accuracy === null ? "Accuracy unavailable." : `Reported accuracy: ±${Math.round(gpsQuality.accuracy)} m.`} {gpsQuality.ageSeconds === null ? "" : `Last fix: ${gpsQuality.ageSeconds} seconds ago.`}</p>}
      {gpsQuality.accuracy !== null && <p>Confidence bands are guidance only: 0–15 m high, above 15–30 m moderate, above 30–50 m low, above 50 m poor. The map circle shows the full reported accuracy radius.</p>}
      {gpsQuality.accuracy === null && gpsQuality.fresh && <p>Avoid relying on a precise position; the device did not report accuracy.</p>}
      {!gpsQuality.fresh && currentFix && <p>This fix is not shown as a current position. Wait for a fresh fix before relying on GPS position.</p>}
    </section>
    {!building && <p className="message error" role="status">Building coordinates are unavailable or invalid.</p>}
    {checkpoints?.some((checkpoint) => !point(checkpoint.latitude, checkpoint.longitude)) && <p className="message error" role="status">Some checkpoints have no valid map coordinates; their details remain available below.</p>}
    <DeliveryJourneySummary location={location} checkpoints={checkpoints} currentFix={currentFix} gpsQuality={gpsQuality} selectedId={selectedId} onSelectCheckpoint={setSelectedId} />
  </section>;
}
