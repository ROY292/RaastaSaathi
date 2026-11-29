import { describe, expect, it } from "vitest";
import { answerDeliveryQuestion } from "./deliveryConversation";
import type { CheckpointResponse } from "../types/checkpoint";
import type { LocationResponse } from "../types/location";
import type { FixRecord } from "../tracking/trackerTypes";

const now = 1_800_000_000_000;
const location: LocationResponse = { id: "building", name: "Asha Home", landmark_description: "Opposite a school",
  notes: null, latitude: 28.61, longitude: 77.2, entrance_latitude: null, entrance_longitude: null, created_at: "" };
const checkpoint: CheckpointResponse = { id: "one", building_id: "building", name: "Medical shop", description: "Blue sign",
  latitude: 28.61, longitude: 77.2, relationship: "near_entrance", relationship_note: null, photo_path: null, photo_url: null, created_at: "", updated_at: "" };
const fix: FixRecord = { type: "fix", seq: 1, latitude: 28.61, longitude: 77.2, accuracy: 10, timestamp: now };
const context = { location, checkpoints: [checkpoint], fix, trackingStatus: "tracking" as const, route: null, previousResponse: null, now };

describe("delivery conversation answers", () => {
  it("answers destination and building questions from resident data", () => {
    expect(answerDeliveryQuestion("Where is the building?", context, "en-IN")).toContain("Asha Home");
    expect(answerDeliveryQuestion("Can you describe the building?", context, "en-IN")).toContain("Opposite a school");
    expect(answerDeliveryQuestion("मेरा गंतव्य कहाँ है?", context, "hi-IN")).toContain("गंतव्य: Asha Home");
    expect(answerDeliveryQuestion("What is my destination?", { ...context, location: { ...location, landmark_description: "" } }, "en-IN")).toContain("No description was provided");
    expect(answerDeliveryQuestion("Show the building photo", { ...context, location: { ...location, building_photo_url: "/photo" } }, "en-IN")).toContain("building photo is shown");
  });

  it("distinguishes an entrance from the building and does not invent its location", () => {
    expect(answerDeliveryQuestion("Where is the entrance?", context, "en-IN")).toContain("did not provide a separate entrance location");
    const withEntrance = { ...location, entrance_latitude: 28.62, entrance_longitude: 77.21, entrance_photo_url: "/photo" };
    expect(answerDeliveryQuestion("गेट कहाँ है?", { ...context, location: withEntrance }, "hi-IN")).toContain("फोटो");
    expect(answerDeliveryQuestion("Where is the entrance?", { ...context, location: { ...withEntrance, entrance_photo_url: null } }, "en-IN")).toContain("No entrance description");
  });

  it("describes only stored optional landmarks, including missing details", () => {
    expect(answerDeliveryQuestion("What should I look for?", context, "en-IN")).toContain("Medical shop. Blue sign");
    expect(answerDeliveryQuestion("लैंडमार्क क्या है?", context, "hi-IN")).toContain("निवासी के अनुसार");
    expect(answerDeliveryQuestion("What landmark?", { ...context, checkpoints: [] }, "en-IN")).toContain("No landmark reference");
    expect(answerDeliveryQuestion("What landmark?", { ...context, checkpoints: undefined }, "en-IN")).toContain("unavailable");
    expect(answerDeliveryQuestion("What landmark?", { ...context, checkpoints: [{ ...checkpoint, description: null, relationship: "other", relationship_note: null }] }, "en-IN")).toBe("Landmark reference: Medical shop.");
    expect(answerDeliveryQuestion("Medical shop photo", context, "en-IN")).toContain("No checkpoint photo was provided");
  });

  it("reports actual GPS and route estimates without inventing direction or arrival", () => {
    expect(answerDeliveryQuestion("Is my GPS accurate?", context, "en-IN")).toContain("about 10 metres");
    expect(answerDeliveryQuestion("GPS सही है?", { ...context, fix: { ...fix, accuracy: 119 } }, "hi-IN")).toContain("119");
    expect(answerDeliveryQuestion("Is my GPS accurate?", { ...context, fix: { ...fix, timestamp: now - 61_000 } }, "en-IN")).toContain("not available");
    expect(answerDeliveryQuestion("How far is the route?", context, "en-IN")).toContain("No reliable road route estimate");
    const route = { coordinates: [[28.61, 77.2], [28.62, 77.21]] as [number, number][], distance: 1250, duration: 300 };
    const routed = { ...context, route, routeUpdatedAt: now, location: { ...location, latitude: 28.62, longitude: 77.21 } };
    expect(answerDeliveryQuestion("How far is the route?", routed, "en-IN")).toContain("1.3 kilometres and 5 minutes");
    expect(answerDeliveryQuestion("I see Medical shop. Am I going in the right direction?", context, "en-IN")).toContain("No road route is available");
    expect(answerDeliveryQuestion("क्या मैं सही जा रहा हूँ?", context, "hi-IN")).toContain("रास्ता उपलब्ध नहीं");
    expect(answerDeliveryQuestion("Am I going in the right direction?", context, "en-IN")).toContain("No road route is available");
  });

  it("answers spatial questions using only current evidence, without turning landmarks into stops", () => {
    const route = { coordinates: [[28.61, 77.2], [28.62, 77.21]] as [number, number][], distance: 1250, duration: 300 };
    const routed = { ...context, route, routeUpdatedAt: now, location: { ...location, latitude: 28.62, longitude: 77.21 } };
    const answer = answerDeliveryQuestion("I can see Medical shop. Where should I go?", routed, "en-IN");
    expect(answer).toContain("optional resident reference");
    expect(answer).toContain("GPS places you nearby");
    expect(answer).toContain("Blue sign");
    expect(answer).toContain("near the entrance");
    expect(answer).toContain("mapped route");
    expect(answer).not.toMatch(/turn (left|right)|visit.*shop/i);
    expect(answerDeliveryQuestion("Which direction should I take?", { ...routed, fix: { ...fix, accuracy: 80 } }, "en-IN")).toContain("accuracy is too low");
    expect(answerDeliveryQuestion("Which direction should I take?", { ...routed, routeUpdatedAt: now - 121_000 }, "en-IN")).toContain("stale");
    expect(answerDeliveryQuestion("Which direction should I take?", { ...routed, fix: { ...fix, latitude: 29 } }, "en-IN")).toContain("does not match");
    expect(answerDeliveryQuestion("How far am I from the destination?", routed, "en-IN")).toContain("straight line, not by road");
    expect(answerDeliveryQuestion("कितनी दूर है?", routed, "hi-IN")).toContain("सीधी दूरी");
    expect(answerDeliveryQuestion("What is the next landmark?", routed, "en-IN")).toContain("not a required stop");
    expect(answerDeliveryQuestion("I can see Medical shop. Where should I go?", { ...routed, fix: { ...fix, latitude: 29 } }, "en-IN")).toContain("cannot confirm that you are nearby");
  });

  it("does not describe which way the partner faces from GPS movement", () => {
    const route = { coordinates: [[28.61, 77.2], [28.62, 77.2]] as [number, number][], distance: 1100, duration: 300 };
    const previous = { ...fix, latitude: 28.6101, accuracy: 3, timestamp: now - 10_000 };
    const current = { ...fix, latitude: 28.6104, accuracy: 3, timestamp: now, speed: 3, bearing: 0 };
    const routed = { ...context, fix: current, recentFixes: [previous, current], route, routeUpdatedAt: now,
      location: { ...location, latitude: 28.62, longitude: 77.2, entrance_latitude: null, entrance_longitude: null } };
    const answer = answerDeliveryQuestion("Which direction should I take?", routed, "en-IN");
    expect(answer).toContain("north");
    expect(answer).not.toMatch(/left|right|straight ahead|behind you/i);
  });

  it("repeats the last answer and acknowledges unsupported questions", () => {
    expect(answerDeliveryQuestion("Repeat that", { ...context, previousResponse: "A previous answer." }, "en-IN")).toBe("A previous answer.");
    expect(answerDeliveryQuestion("फिर से बताओ", context, "hi-IN")).toContain("कोई जवाब नहीं");
    expect(answerDeliveryQuestion("What is the weather?", context, "en-IN")).toContain("Ask me about");
  });
});
