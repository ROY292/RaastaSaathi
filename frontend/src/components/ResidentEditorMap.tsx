import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export type Point = { latitude: number; longitude: number };
export type EditorMarker = { key: string; label: string; point: Point; color: string; kind: "building" | "entrance" | "checkpoint"; unsaved?: boolean };

type Props = {
  initialPoint: Point;
  markers: EditorMarker[];
  onPlace: (point: Point) => void;
  onMove: (key: string, point: Point) => void;
  onSelect: (key: string) => void;
  interactive: boolean;
  initialZoom?: number;
};

export const locationMarkerIcons = {
  building: '<path d="M3 11 12 3l9 8h-2v9h-5v-6h-4v6H5v-9z"/>',
  entrance: '<path d="M5 21h14v-2h-2V3H7v16H5zm4-16h6v14H9zm4 6h1v2h-1z"/>',
  checkpoint: '<path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 10a3 3 0 1 1 0-6 3 3 0 0 1 0 6z"/>',
};

export function ResidentEditorMap({ initialPoint, initialZoom = 17, markers, onPlace, onMove, onSelect, interactive }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const handlers = useRef({ onPlace, onMove, onSelect });
  handlers.current = { onPlace, onMove, onSelect };

  useEffect(() => {
    if (!container.current) return;
    const map = L.map(container.current).setView([initialPoint.latitude, initialPoint.longitude], initialZoom);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "© OpenStreetMap contributors", maxZoom: 19,
    }).addTo(map);
    map.on("click", (event: L.LeafletMouseEvent) => {
      const point = event.latlng.wrap();
      handlers.current.onPlace({ latitude: point.lat, longitude: point.lng });
    });
    mapRef.current = map;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => map.invalidateSize());
    observer?.observe(container.current);
    return () => { observer?.disconnect(); map.remove(); mapRef.current = null; };
  }, [initialPoint, initialZoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const layer = L.layerGroup().addTo(map);
    markers.forEach((item) => {
      const icon = L.divIcon({
        className: "editor-marker-wrapper",
        html: `<span class="editor-marker${item.unsaved ? " is-unsaved" : ""}" style="background:${item.color}"><svg viewBox="0 0 24 24" aria-hidden="true">${locationMarkerIcons[item.kind]}</svg></span>`,
        iconSize: [34, 34], iconAnchor: [17, 17],
      });
      const marker = L.marker([item.point.latitude, item.point.longitude], { icon, draggable: interactive, title: item.label, keyboard: true }).addTo(layer);
      const tooltip = document.createElement("span");
      tooltip.textContent = item.label;
      marker.bindTooltip(tooltip);
      marker.on("click", () => handlers.current.onSelect(item.key));
      marker.on("dragend", () => {
        const point = marker.getLatLng().wrap();
        handlers.current.onMove(item.key, { latitude: point.lat, longitude: point.lng });
      });
    });
    return () => { layer.remove(); };
  }, [markers, interactive]);

  return <div ref={container} className="resident-editor-map" role="application" aria-label="Resident location editor map" />;
}
