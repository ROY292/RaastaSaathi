import { afterEach, describe, expect, it, vi } from "vitest";
import { LocationTracker } from "./locationTracker";

afterEach(() => vi.unstubAllGlobals());

describe("browser tracker initialization", () => {
  it("shares the listener and GPS service when they initialize concurrently", async () => {
    let deliver!: PositionCallback;
    vi.stubGlobal("navigator", {
      permissions: { query: vi.fn().mockResolvedValue({ state: "granted" }) },
      geolocation: {
        watchPosition: vi.fn((success: PositionCallback) => { deliver = success; return 42; }),
        clearWatch: vi.fn(),
      },
    });
    const records: string[] = [];
    const [listener] = await Promise.all([
      LocationTracker.addListener("record", (record) => records.push(record.type)),
      LocationTracker.getStatus(),
    ]);
    await LocationTracker.start({});
    deliver({ coords: { latitude: 12.9, longitude: 77.5, accuracy: 10, speed: null, heading: null, altitude: null, altitudeAccuracy: null, toJSON: () => ({}) }, timestamp: Date.now(), toJSON: () => ({}) });
    expect(records).toEqual(["event", "fix"]);
    await LocationTracker.stop();
    await listener.remove();
  });
});
