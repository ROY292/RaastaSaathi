import { afterEach, describe, expect, it, vi } from "vitest";
import { WebLocationTracker } from "./webTracker";

afterEach(() => vi.unstubAllGlobals());

describe("browser location permission", () => {
  it("reports unavailable GPS instead of treating it as permission granted", async () => {
    vi.stubGlobal("navigator", {
      geolocation: {
        getCurrentPosition: (_success: PositionCallback, failure: PositionErrorCallback) => failure({ code: 2, message: "Location unavailable", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }),
      },
    });
    await expect(new WebLocationTracker().requestPermissions()).rejects.toMatchObject({ code: "LOCATION_DISABLED", message: "Location unavailable" });
  });

  it("returns denied when the user rejects the permission request", async () => {
    vi.stubGlobal("navigator", {
      geolocation: {
        getCurrentPosition: (_success: PositionCallback, failure: PositionErrorCallback) => failure({ code: 1, message: "Denied", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }),
      },
    });
    await expect(new WebLocationTracker().requestPermissions()).resolves.toMatchObject({ location: "denied" });
  });
});
