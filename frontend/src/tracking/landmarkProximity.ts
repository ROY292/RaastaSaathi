import { distanceMetres } from "../services/roadRouting";
import type { CheckpointResponse } from "../types/checkpoint";
import { assessGpsFix } from "./gpsQuality";
import type { FixRecord, TrackingStatus } from "./trackerTypes";

export const DEFAULT_LANDMARK_RADIUS_METRES = 50;
export const MAX_LANDMARK_ACCURACY_METRES = 30;
export const MAX_LANDMARK_FIX_AGE_MS = 15_000;

export type ProximityResult = {
  state: "waiting" | "nearby" | "unavailable";
  message: string;
  nearby: CheckpointResponse[];
};

export function detectNearbyLandmarks(
  fix: FixRecord | null,
  status: TrackingStatus,
  checkpoints: CheckpointResponse[] | undefined,
  now: number,
  radiusMetres = DEFAULT_LANDMARK_RADIUS_METRES,
): ProximityResult {
  if (!checkpoints) return { state: "unavailable", message: "Checkpoint information is unavailable.", nearby: [] };
  if (checkpoints.length === 0) return { state: "unavailable", message: "No optional checkpoints were provided.", nearby: [] };
  if (status !== "tracking" || !fix) return { state: "waiting", message: "Waiting for active GPS tracking and a fix.", nearby: [] };
  const quality = assessGpsFix(fix, now);
  if (!quality.fresh || now - fix.timestamp > MAX_LANDMARK_FIX_AGE_MS) {
    return { state: "unavailable", message: "GPS fix is invalid or too old for landmark guidance.", nearby: [] };
  }
  if (quality.accuracy === null || quality.accuracy > MAX_LANDMARK_ACCURACY_METRES) {
    return { state: "unavailable", message: "GPS accuracy is insufficient for nearby landmark guidance.", nearby: [] };
  }
  if (!Number.isFinite(radiusMetres) || radiusMetres <= 0) {
    return { state: "unavailable", message: "Landmark proximity radius is invalid.", nearby: [] };
  }
  const valid = checkpoints.filter((checkpoint) =>
    Number.isFinite(checkpoint.latitude) && Math.abs(checkpoint.latitude) <= 90
    && Number.isFinite(checkpoint.longitude) && Math.abs(checkpoint.longitude) <= 180);
  if (valid.length === 0) return { state: "unavailable", message: "Checkpoint coordinates are unavailable.", nearby: [] };
  const accuracy = quality.accuracy;
  const nearby = valid.filter((checkpoint) => distanceMetres(fix, checkpoint) + accuracy <= radiusMetres);
  return nearby.length
    ? { state: "nearby", message: "A checkpoint reference is nearby.", nearby }
    : { state: "waiting", message: "No checkpoint reference is reliably nearby yet.", nearby: [] };
}
