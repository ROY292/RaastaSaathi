import type { FixRecord } from "./trackerTypes";

export const MAX_CURRENT_FIX_AGE_MS = 60_000;

export type GpsQuality = {
  fresh: boolean;
  ageSeconds: number | null;
  accuracy: number | null;
  confidence: "high" | "moderate" | "low" | "poor" | "unavailable";
  label: string;
};

export function assessGpsFix(fix: FixRecord | null, now: number): GpsQuality {
  if (!fix || !Number.isFinite(fix.timestamp)
    || !Number.isFinite(fix.latitude) || Math.abs(fix.latitude) > 90
    || !Number.isFinite(fix.longitude) || Math.abs(fix.longitude) > 180) {
    return { fresh: false, ageSeconds: null, accuracy: null, confidence: "unavailable", label: "GPS position unavailable" };
  }
  const ageMs = now - fix.timestamp;
  const fresh = ageMs >= -10_000 && ageMs <= MAX_CURRENT_FIX_AGE_MS;
  const ageSeconds = Math.max(0, Math.round(ageMs / 1000));
  const accuracy = typeof fix.accuracy === "number" && Number.isFinite(fix.accuracy) && fix.accuracy >= 0 ? fix.accuracy : null;
  if (!fresh) return { fresh: false, ageSeconds, accuracy, confidence: "unavailable", label: "GPS fix is stale" };
  if (accuracy === null) return { fresh: true, ageSeconds, accuracy: null, confidence: "unavailable", label: "GPS accuracy unavailable" };
  if (accuracy <= 15) return { fresh: true, ageSeconds, accuracy, confidence: "high", label: "High confidence" };
  if (accuracy <= 30) return { fresh: true, ageSeconds, accuracy, confidence: "moderate", label: "Moderate confidence" };
  if (accuracy <= 50) return { fresh: true, ageSeconds, accuracy, confidence: "low", label: "Low confidence" };
  return { fresh: true, ageSeconds, accuracy, confidence: "poor", label: "Poor confidence" };
}
