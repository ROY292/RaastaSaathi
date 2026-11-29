import { afterEach, describe, expect, it, vi } from "vitest";

import { getOrder } from "./orderApi";

afterEach(() => vi.unstubAllGlobals());

describe("delivery order API", () => {
  it("returns a valid delivery response from a successful request", async () => {
    const response = { id: "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c", code: "A1B2C3D4", status: "created", location: { id: "0f9cd0de-4ddf-49ba-882f-7c6afdd9860c", name: "Asha's Home" } };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => response });
    vi.stubGlobal("fetch", fetchMock);

    await expect(getOrder("a1b2c3d4")).resolves.toEqual(response);
    expect(fetchMock).toHaveBeenCalledWith("http://localhost:8000/api/orders/A1B2C3D4", undefined);
  });

  it("explains a browser-level failed request without hiding the likely configuration cause", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(getOrder("A1B2C3D4")).rejects.toThrow(/browser blocked.*API address.*allowed frontend origin/i);
  });
});
