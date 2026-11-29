import { describe, expect, it } from "vitest";
import type { FixRecord } from "./trackerTypes";
import { assessGpsFix } from "./gpsQuality";

const now = 1_800_000_000_000;
function fix(accuracy: number | null, timestamp = now): FixRecord {
  return { seq: 1, type: "fix", latitude: 12, longitude: 77, accuracy, timestamp };
}

describe("GPS confidence guidance", () => {
  it.each([
    [0, "high", "High confidence"],
    [15, "high", "High confidence"],
    [15.1, "moderate", "Moderate confidence"],
    [30, "moderate", "Moderate confidence"],
    [30.1, "low", "Low confidence"],
    [50, "low", "Low confidence"],
    [50.1, "poor", "Poor confidence"],
  ] as const)("classifies reported accuracy of %s metres", (accuracy, confidence, label) => {
    expect(assessGpsFix(fix(accuracy), now)).toMatchObject({ fresh: true, accuracy, confidence, label });
  });

  it("reports missing accuracy without inventing a confidence and marks stale fixes", () => {
    expect(assessGpsFix(fix(null), now)).toMatchObject({ fresh: true, confidence: "unavailable", label: "GPS accuracy unavailable" });
    expect(assessGpsFix(fix(5, now - 60_001), now)).toMatchObject({ fresh: false, ageSeconds: 60, confidence: "unavailable", label: "GPS fix is stale" });
    expect(assessGpsFix(null, now)).toMatchObject({ fresh: false, confidence: "unavailable", label: "GPS position unavailable" });
  });
});
