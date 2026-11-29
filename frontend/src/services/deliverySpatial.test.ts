import { describe, expect, it } from "vitest";
import type { CheckpointResponse } from "../types/checkpoint";
import type { LocationResponse } from "../types/location";
import type { FixRecord } from "../tracking/trackerTypes";
import { distanceMetres } from "./roadRouting";
import { bearingDegrees, destinationPoint, isReliablyNearby, matchCheckpoint, routeGuidance, straightLineDistance, type SpatialContext } from "./deliverySpatial";

const now = 1_800_000_000_000;
const location: LocationResponse = { id: "building", name: "Home", landmark_description: "", notes: null,
  latitude: 0, longitude: 0.002, entrance_latitude: 0, entrance_longitude: 0.0015, created_at: "" };
const checkpoint: CheckpointResponse = { id: "shop", building_id: "building", name: "Chai Venue", description: null,
  latitude: 0, longitude: 0.0004, relationship: "other", relationship_note: null, photo_path: null, photo_url: null, created_at: "", updated_at: "" };
const fix: FixRecord = { type: "fix", seq: 2, latitude: 0, longitude: 0.0004, accuracy: 3, timestamp: now, speed: 3, bearing: 90 };
const previous: FixRecord = { ...fix, seq: 1, longitude: 0.0001, timestamp: now - 10_000 };
const context: SpatialContext = { location, checkpoints: [checkpoint], fix, trackingStatus: "tracking",
  route: { coordinates: [[0, 0], [0, 0.0015]], distance: 167, duration: 30 },
  routeUpdatedAt: now, recentFixes: [previous, fix], now };

describe("delivery spatial reasoning", () => {
  it("calculates geographic distances and bearings", () => {
    expect(distanceMetres({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 0.001 })).toBeCloseTo(111.2, 0);
    expect(bearingDegrees({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 })).toBeCloseTo(90);
    expect(bearingDegrees({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 })).toBeCloseTo(0);
  });

  it("matches actual names at word boundaries and uses GPS evidence for proximity", () => {
    expect(matchCheckpoint("I can see CHAI VENUE. What next?", [checkpoint])).toEqual(checkpoint);
    expect(matchCheckpoint("Chai Venues", [checkpoint])).toBeNull();
    expect(matchCheckpoint("Chai Venue", [checkpoint, { ...checkpoint, id: "two" }])).toBeNull();
    expect(isReliablyNearby(context, checkpoint)).toBe(true);
    expect(isReliablyNearby({ ...context, fix: { ...fix, latitude: 0.01 } }, checkpoint)).toBe(false);
    expect(isReliablyNearby({ ...context, fix: { ...fix, timestamp: now - 16_000 } }, checkpoint)).toBe(false);
  });

  it("prefers the entrance and falls back to the building", () => {
    expect(destinationPoint(location)).toEqual({ latitude: 0, longitude: 0.0015 });
    const noEntrance = { ...location, entrance_latitude: null, entrance_longitude: null };
    expect(destinationPoint(noEntrance)).toEqual({ latitude: 0, longitude: 0.002 });
    expect(straightLineDistance(context)).toBe(120);
    expect(straightLineDistance({ ...context, location: noEntrance })).toBe(180);
    expect(straightLineDistance({ ...context, fix: { ...fix, longitude: 0.00149 } })).toBeNull();
  });

  it("compares recent movement with road geometry and heading", () => {
    expect(routeGuidance(context)).toMatchObject({ problem: null, movement: "towards", relative: "straight", bearing: 90 });
    const backward = { ...previous, longitude: 0.0007 };
    expect(routeGuidance({ ...context, recentFixes: [backward], fix: { ...fix, bearing: 270 } }))
      .toMatchObject({ problem: null, movement: "opposite", relative: "behind" });
    const fromSouth = { ...previous, longitude: fix.longitude, latitude: -0.0003 };
    expect(routeGuidance({ ...context, fix: { ...fix, latitude: -0.00005, bearing: 0 }, recentFixes: [fromSouth] }))
      .toMatchObject({ problem: null, movement: "uncertain", relative: "right" });
    const fromNorth = { ...previous, longitude: fix.longitude, latitude: 0.0003 };
    expect(routeGuidance({ ...context, fix: { ...fix, latitude: 0.00005, bearing: 180 }, recentFixes: [fromNorth] }))
      .toMatchObject({ problem: null, relative: "left" });
  });

  it("never uses left or right without supported heading and meaningful movement", () => {
    expect(routeGuidance({ ...context, fix: { ...fix, bearing: null } })).toMatchObject({ relative: null, movement: "towards" });
    expect(routeGuidance({ ...context, fix: { ...fix, speed: 0.2 } })).toMatchObject({ relative: null });
    expect(routeGuidance({ ...context, fix: { ...fix, bearing: 0 } })).toMatchObject({ relative: null });
    expect(routeGuidance({ ...context, recentFixes: [{ ...previous, longitude: 0.00039 }] })).toMatchObject({ relative: null, movement: "uncertain" });
    expect(routeGuidance({ ...context, recentFixes: [] })).toMatchObject({ relative: null, movement: "uncertain" });
  });

  it("uses the next road segment near a geometry vertex without inventing a turn", () => {
    const bent = { ...context, fix: { ...fix, longitude: 0.00048 }, recentFixes: [],
      location: { ...location, entrance_latitude: 0.001, entrance_longitude: 0.0005 },
      route: { ...context.route!, coordinates: [[0, 0], [0, 0.0005], [0.001, 0.0005]] as [number, number][] } };
    expect(routeGuidance(bent)).toMatchObject({ problem: null, bearing: 0, relative: null });
  });

  it("refuses stale, inaccurate, missing, off-route and ambiguous evidence", () => {
    expect(routeGuidance({ ...context, fix: null })).toEqual({ problem: "gps-unavailable" });
    expect(routeGuidance({ ...context, fix: { ...fix, timestamp: now - 16_000 } })).toEqual({ problem: "gps-unavailable" });
    expect(routeGuidance({ ...context, fix: { ...fix, accuracy: 31 } })).toEqual({ problem: "gps-accuracy" });
    expect(routeGuidance({ ...context, route: null })).toEqual({ problem: "route-unavailable" });
    expect(routeGuidance({ ...context, routeUpdatedAt: now - 120_001 })).toEqual({ problem: "route-stale" });
    expect(routeGuidance({ ...context, routeFailed: true })).toEqual({ problem: "route-stale" });
    expect(routeGuidance({ ...context, fix: { ...fix, latitude: 0.001 } })).toEqual({ problem: "off-route" });
    const loop = { ...context.route!, coordinates: [[0, 0], [0, 0.001], [0.001, 0.001], [0, 0.001], [0, 0], [0, 0.0015]] as [number, number][] };
    expect(routeGuidance({ ...context, route: loop })).toEqual({ problem: "ambiguous" });
  });
});
