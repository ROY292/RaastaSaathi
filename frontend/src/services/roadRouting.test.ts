import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchRoadRoute } from "./roadRouting";

afterEach(() => vi.unstubAllGlobals());

describe("OSRM road routing", () => {
  it("requests longitude,latitude coordinates and converts real GeoJSON into map coordinates", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      code: "Ok", routes: [{ distance: 1250, duration: 300, geometry: { type: "LineString", coordinates: [[77.5, 12.9], [77.51, 12.91]] } }],
    }) });
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchRoadRoute({ latitude: 12.9, longitude: 77.5 }, { latitude: 12.91, longitude: 77.51 }, new AbortController().signal);
    expect(fetchMock.mock.calls[0][0]).toContain("/route/v1/driving/77.5,12.9;77.51,12.91?");
    expect(result).toEqual({ coordinates: [[12.9, 77.5], [12.91, 77.51]], distance: 1250, duration: 300 });
  });

  it("rejects invalid provider geometry and HTTP failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({
      code: "Ok", routes: [{ distance: 2, duration: 3, geometry: { type: "LineString", coordinates: [[999, 12], [77, 12]] } }],
    }) }).mockResolvedValueOnce({ ok: false, status: 429 }));
    await expect(fetchRoadRoute({ latitude: 12, longitude: 77 }, { latitude: 13, longitude: 78 }, new AbortController().signal)).rejects.toThrow(/invalid route coordinates/i);
    await expect(fetchRoadRoute({ latitude: 12, longitude: 77 }, { latitude: 13, longitude: 78 }, new AbortController().signal)).rejects.toThrow(/rate limit/i);
  });
});
