import { describe, expect, it } from "vitest";
import type { CheckpointResponse } from "../types/checkpoint";
import type { FixRecord } from "./trackerTypes";
import { detectNearbyLandmarks } from "./landmarkProximity";
import { landmarkAnnouncement } from "./landmarkAnnouncement";

const now = 1_800_000_000_000;
const fix: FixRecord = { seq: 1, type: "fix", latitude: 28.6139, longitude: 77.209, accuracy: 10, timestamp: now };
const checkpoint: CheckpointResponse = {
  id: "one", building_id: "building", name: "Chai Venue", description: "Blue sign",
  latitude: 28.6139, longitude: 77.209, relationship: "near_entrance", relationship_note: null,
  photo_path: null, photo_url: null, created_at: "", updated_at: "",
};

describe("landmark proximity", () => {
  it("uses distance and reported accuracy within the configured radius", () => {
    expect(detectNearbyLandmarks(fix, "tracking", [checkpoint], now).nearby).toEqual([checkpoint]);
    expect(detectNearbyLandmarks({ ...fix, latitude: fix.latitude + 0.0004 }, "tracking", [checkpoint], now).nearby).toEqual([]);
    expect(detectNearbyLandmarks(fix, "tracking", [checkpoint], now, 5).nearby).toEqual([]);
    expect(detectNearbyLandmarks(fix, "tracking", [checkpoint], now, 10).nearby).toEqual([checkpoint]);
    expect(detectNearbyLandmarks(fix, "tracking", [{ ...checkpoint, longitude: 181 }], now).state).toBe("unavailable");
  });

  it("rejects stale, poor, missing and invalid GPS without making proximity claims", () => {
    expect(detectNearbyLandmarks(null, "tracking", [checkpoint], now).state).toBe("waiting");
    expect(detectNearbyLandmarks(fix, "stopped", [checkpoint], now).state).toBe("waiting");
    expect(detectNearbyLandmarks({ ...fix, timestamp: now - 15_001 }, "tracking", [checkpoint], now).state).toBe("unavailable");
    expect(detectNearbyLandmarks({ ...fix, accuracy: 31 }, "tracking", [checkpoint], now).state).toBe("unavailable");
    expect(detectNearbyLandmarks({ ...fix, accuracy: null }, "tracking", [checkpoint], now).state).toBe("unavailable");
    expect(detectNearbyLandmarks({ ...fix, latitude: NaN }, "tracking", [checkpoint], now).nearby).toEqual([]);
    expect(detectNearbyLandmarks(fix, "tracking", [], now).state).toBe("unavailable");
    expect(detectNearbyLandmarks(fix, "tracking", undefined, now).message).toMatch(/unavailable/i);
  });

  it("formats only resident-provided details in English and Hindi", () => {
    expect(landmarkAnnouncement(checkpoint, "en-IN")).toBe("Landmark reference: Chai Venue. Blue sign. Resident's note: near the entrance.");
    expect(landmarkAnnouncement(checkpoint, "hi-IN")).toBe("लैंडमार्क संदर्भ: Chai Venue. Blue sign. निवासी के अनुसार: प्रवेश द्वार के पास.");
    expect(landmarkAnnouncement({ ...checkpoint, description: null, relationship: "other", relationship_note: null }, "en-IN"))
      .toBe("Landmark reference: Chai Venue.");
    expect(landmarkAnnouncement({ ...checkpoint, relationship: "other", relationship_note: "Across the lane" }, "hi-IN"))
      .toContain("निवासी के अनुसार: Across the lane");
  });
});
