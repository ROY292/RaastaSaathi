export type RoutePoint = { latitude: number; longitude: number };
export type RoadRoute = { coordinates: [number, number][]; distance: number; duration: number };

const ROUTING_BASE_URL = (import.meta.env.VITE_ROUTING_BASE_URL || "https://router.project-osrm.org").replace(/\/+$/, "");

export async function fetchRoadRoute(origin: RoutePoint, destination: RoutePoint, signal: AbortSignal): Promise<RoadRoute> {
  const coordinates = `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}`;
  const response = await fetch(`${ROUTING_BASE_URL}/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=false`, { signal });
  if (!response.ok) throw new Error(response.status === 429 ? "Routing service rate limit reached. Retrying later." : `Routing service unavailable (HTTP ${response.status}).`);
  const data: unknown = await response.json();
  if (typeof data !== "object" || data === null || !("code" in data) || data.code !== "Ok" || !("routes" in data) || !Array.isArray(data.routes)) throw new Error("Routing service returned an invalid route.");
  const route: unknown = data.routes[0];
  if (typeof route !== "object" || route === null || !("distance" in route) || typeof route.distance !== "number" || !Number.isFinite(route.distance) || route.distance < 0
    || !("duration" in route) || typeof route.duration !== "number" || !Number.isFinite(route.duration) || route.duration < 0
    || !("geometry" in route) || typeof route.geometry !== "object" || route.geometry === null || !("type" in route.geometry) || route.geometry.type !== "LineString"
    || !("coordinates" in route.geometry) || !Array.isArray(route.geometry.coordinates) || route.geometry.coordinates.length < 2) throw new Error("Routing service returned an invalid route.");
  const points: [number, number][] = [];
  for (const coordinate of route.geometry.coordinates) {
    if (!Array.isArray(coordinate) || coordinate.length < 2 || typeof coordinate[0] !== "number" || !Number.isFinite(coordinate[0]) || Math.abs(coordinate[0]) > 180
      || typeof coordinate[1] !== "number" || !Number.isFinite(coordinate[1]) || Math.abs(coordinate[1]) > 90) throw new Error("Routing service returned invalid route coordinates.");
    points.push([coordinate[1], coordinate[0]]);
  }
  return { coordinates: points, distance: route.distance, duration: route.duration };
}

export function distanceMetres(a: RoutePoint, b: RoutePoint): number {
  const radians = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * radians;
  const dLon = (b.longitude - a.longitude) * radians;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

export function distanceFromRouteMetres(point: RoutePoint, coordinates: [number, number][]): number {
  if (coordinates.length === 0) return Number.POSITIVE_INFINITY;
  if (coordinates.length === 1) return distanceMetres(point, { latitude: coordinates[0][0], longitude: coordinates[0][1] });
  const metresPerDegree = 111_320;
  const latitudeScale = metresPerDegree;
  const longitudeScale = metresPerDegree * Math.cos(point.latitude * Math.PI / 180);
  let minimum = Number.POSITIVE_INFINITY;
  for (let index = 1; index < coordinates.length; index += 1) {
    const [startLat, startLon] = coordinates[index - 1];
    const [endLat, endLon] = coordinates[index];
    const startX = (startLon - point.longitude) * longitudeScale;
    const startY = (startLat - point.latitude) * latitudeScale;
    const endX = (endLon - point.longitude) * longitudeScale;
    const endY = (endLat - point.latitude) * latitudeScale;
    const dx = endX - startX;
    const dy = endY - startY;
    const lengthSquared = dx * dx + dy * dy;
    const projection = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, -(startX * dx + startY * dy) / lengthSquared));
    minimum = Math.min(minimum, Math.hypot(startX + projection * dx, startY + projection * dy));
  }
  return minimum;
}
