import { assessGpsFix } from "../tracking/gpsQuality";
import { detectNearbyLandmarks } from "../tracking/landmarkProximity";
import type { FixRecord, TrackingStatus } from "../tracking/trackerTypes";
import type { CheckpointResponse } from "../types/checkpoint";
import type { LocationResponse } from "../types/location";
import { distanceFromRouteMetres, distanceMetres, type RoadRoute, type RoutePoint } from "./roadRouting";

const MAX_FIX_AGE_MS = 15_000;
const MAX_ACCURACY_METRES = 30;
const MAX_ROUTE_AGE_MS = 120_000;
const MAX_MOVEMENT_AGE_MS = 30_000;

export type SpatialContext = {
  location: LocationResponse;
  checkpoints: CheckpointResponse[] | undefined;
  fix: FixRecord | null;
  trackingStatus: TrackingStatus;
  route: RoadRoute | null;
  routeUpdatedAt?: number | null;
  routeFailed?: boolean;
  recentFixes?: FixRecord[];
  now: number;
};

function validPoint(latitude: unknown, longitude: unknown): latitude is number {
  return typeof latitude === "number" && Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && typeof longitude === "number" && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
}

export function destinationPoint(location: LocationResponse): RoutePoint | null {
  if (validPoint(location.entrance_latitude, location.entrance_longitude) && typeof location.entrance_longitude === "number") {
    return { latitude: location.entrance_latitude, longitude: location.entrance_longitude };
  }
  if (validPoint(location.latitude, location.longitude)) return { latitude: location.latitude, longitude: location.longitude };
  return null;
}

export function bearingDegrees(from: RoutePoint, to: RoutePoint): number {
  const radians = Math.PI / 180;
  const lat1 = from.latitude * radians;
  const lat2 = to.latitude * radians;
  const dLon = (to.longitude - from.longitude) * radians;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (Math.atan2(y, x) / radians + 360) % 360;
}

function normalise(text: string): string {
  return ` ${text.toLocaleLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ")} `;
}

export function matchCheckpoint(question: string, checkpoints: CheckpointResponse[] | undefined): CheckpointResponse | null {
  const text = normalise(question);
  const matches = (checkpoints ?? []).filter((checkpoint) => {
    const name = normalise(checkpoint.name);
    return name.trim().length > 1 && text.includes(name);
  }).sort((a, b) => b.name.length - a.name.length);
  if (matches.length > 1 && normalise(matches[0].name) === normalise(matches[1].name)) return null;
  return matches[0] ?? null;
}

export function isReliablyNearby(context: SpatialContext, checkpoint: CheckpointResponse): boolean {
  return detectNearbyLandmarks(context.fix, context.trackingStatus, [checkpoint], context.now).nearby.length === 1;
}

export function gpsProblem(context: SpatialContext): "unavailable" | "accuracy" | null {
  const quality = assessGpsFix(context.fix, context.now);
  if (context.trackingStatus !== "tracking" || !context.fix || !quality.fresh || context.now - context.fix.timestamp > MAX_FIX_AGE_MS) return "unavailable";
  if (quality.accuracy === null || quality.accuracy > MAX_ACCURACY_METRES) return "accuracy";
  return null;
}

type RouteSegment = { index: number; distance: number; bearing: number; remaining: number };

function routeSegment(point: RoutePoint, route: RoadRoute): RouteSegment | null {
  const scale = 111_320;
  const longitudeScale = scale * Math.cos(point.latitude * Math.PI / 180);
  if (Math.abs(longitudeScale) < 1000 || route.coordinates.length < 2) return null;
  const segments: RouteSegment[] = [];
  for (let index = 1; index < route.coordinates.length; index += 1) {
    const [startLat, startLon] = route.coordinates[index - 1];
    const [endLat, endLon] = route.coordinates[index];
    if (!validPoint(startLat, startLon) || !validPoint(endLat, endLon)) return null;
    const x1 = (((startLon - point.longitude + 540) % 360) - 180) * longitudeScale;
    const y1 = (startLat - point.latitude) * scale;
    const x2 = (((endLon - point.longitude + 540) % 360) - 180) * longitudeScale;
    const y2 = (endLat - point.latitude) * scale;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared < 1) continue;
    const t = Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / lengthSquared));
    segments.push({ index, distance: Math.hypot(x1 + t * dx, y1 + t * dy), remaining: (1 - t) * Math.sqrt(lengthSquared),
      bearing: bearingDegrees({ latitude: startLat, longitude: startLon }, { latitude: endLat, longitude: endLon }) });
  }
  segments.sort((a, b) => a.distance - b.distance);
  const nearest = segments[0];
  if (!nearest) return null;
  // Overlapping route sections can make the direction of travel ambiguous.
  if (segments.some((other) => Math.abs(other.index - nearest.index) > 1
    && other.distance <= nearest.distance + 10 && angularDifference(other.bearing, nearest.bearing) > 45)) return null;
  if (nearest.remaining < 8) {
    const next = segments.filter((segment) => segment.index > nearest.index).sort((a, b) => a.index - b.index)[0];
    return next ? { ...next, distance: nearest.distance } : null;
  }
  return nearest;
}

function angularDifference(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

export type RouteGuidance =
  | { problem: "gps-unavailable" | "gps-accuracy" | "route-unavailable" | "route-stale" | "off-route" | "ambiguous" }
  | { problem: null; bearing: number; movement: "towards" | "opposite" | "uncertain"; relative: "left" | "right" | "straight" | "behind" | null };

export function routeGuidance(context: SpatialContext): RouteGuidance {
  const gps = gpsProblem(context);
  if (gps) return { problem: gps === "accuracy" ? "gps-accuracy" : "gps-unavailable" };
  if (!context.route || !destinationPoint(context.location)) return { problem: "route-unavailable" };
  if (context.routeFailed || context.routeUpdatedAt == null || !Number.isFinite(context.routeUpdatedAt)
    || context.now - context.routeUpdatedAt < -10_000 || context.now - context.routeUpdatedAt > MAX_ROUTE_AGE_MS) return { problem: "route-stale" };
  const fix = context.fix!;
  const destination = destinationPoint(context.location)!;
  const last = context.route.coordinates[context.route.coordinates.length - 1];
  if (!last || !validPoint(last[0], last[1]) || distanceMetres(destination, { latitude: last[0], longitude: last[1] }) > 100) return { problem: "route-stale" };
  if (distanceFromRouteMetres(fix, context.route.coordinates) + fix.accuracy! > 40) return { problem: "off-route" };
  const segment = routeSegment(fix, context.route);
  if (!segment) return { problem: "ambiguous" };

  let movement: "towards" | "opposite" | "uncertain" = "uncertain";
  let relative: "left" | "right" | "straight" | "behind" | null = null;
  const previous = (context.recentFixes ?? []).find((item) => {
    const elapsed = fix.timestamp - item.timestamp;
    const quality = assessGpsFix(item, context.now);
    if (elapsed < 1000 || elapsed > MAX_MOVEMENT_AGE_MS || !quality.fresh || quality.accuracy === null || quality.accuracy > MAX_ACCURACY_METRES) return false;
    const distance = distanceMetres(item, fix);
    const previousSegment = routeSegment(item, context.route!);
    return distance > Math.max(10, 2 * (quality.accuracy + fix.accuracy!))
      && distance / (elapsed / 1000) <= 45
      && !!previousSegment && previousSegment.distance + quality.accuracy <= 40
      && angularDifference(previousSegment.bearing, segment.bearing) <= 45;
  });
  if (previous) {
    const movementBearing = bearingDegrees(previous, fix);
    const difference = angularDifference(movementBearing, segment.bearing);
    movement = difference <= 45 ? "towards" : difference >= 135 ? "opposite" : "uncertain";
    if (typeof fix.bearing === "number" && Number.isFinite(fix.bearing) && fix.bearing >= 0 && fix.bearing < 360
      && typeof fix.speed === "number" && Number.isFinite(fix.speed) && fix.speed >= 2 && fix.speed <= 45
      && angularDifference(fix.bearing, movementBearing) <= 30) {
      const angle = ((segment.bearing - fix.bearing + 540) % 360) - 180;
      relative = Math.abs(angle) <= 30 ? "straight" : Math.abs(angle) >= 150 ? "behind" : angle > 0 ? "right" : "left";
    }
  }
  return { problem: null, bearing: segment.bearing, movement, relative };
}

export function compassDirection(bearing: number): number {
  return Math.round(bearing / 45) % 8;
}

export function straightLineDistance(context: SpatialContext): number | null {
  const destination = destinationPoint(context.location);
  if (gpsProblem(context) || !context.fix || !destination) return null;
  const distance = distanceMetres(context.fix, destination);
  return distance > Math.max(10, 2 * context.fix.accuracy!) ? Math.round(distance / 10) * 10 : null;
}
