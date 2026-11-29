import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadLocationPhoto } from "./locationApi";

afterEach(() => vi.unstubAllGlobals());

describe("location photo upload", () => {
  it("sends the selected photo as multipart data for the requested location and kind", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: "location" }) });
    vi.stubGlobal("fetch", fetchMock);
    const file = new File(["gate"], "gate.png", { type: "image/png" });
    await uploadLocationPhoto("location", "entrance", file);
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:8000/api/locations/location/photos/entrance");
    const request = fetchMock.mock.calls[0][1] as RequestInit;
    expect(request.method).toBe("PATCH");
    expect((request.body as FormData).get("photo")).toBe(file);
  });

  it("reports invalid uploads without treating them as successful", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 413, json: async () => ({ detail: "Photo is too large." }) }));
    await expect(uploadLocationPhoto("location", "building", new File(["x"], "x.png"))).rejects.toThrow("Photo is too large.");
  });
});
