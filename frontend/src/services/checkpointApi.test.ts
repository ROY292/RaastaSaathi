import { afterEach, expect, it, vi } from "vitest";
import { saveCheckpoint } from "./checkpointApi";

afterEach(() => vi.unstubAllGlobals());

it("sends checkpoint fields and photograph as multipart to the existing create API", async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201, json: async () => ({ id: "one" }) });
  vi.stubGlobal("fetch", fetchMock);
  const photo = new File(["image"], "photo.png", { type: "image/png" });
  await saveCheckpoint("building", null, { name: "Shop", description: "", latitude: 12, longitude: 77, relationship: "other", relationship_note: "Across the road", photo });
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).toContain("/buildings/building/checkpoints");
  expect(options.method).toBe("POST");
  expect(options.body.get("relationship_note")).toBe("Across the road");
  expect(options.body.get("photo")).toBe(photo);
});

it("surfaces API validation errors for checkpoint updates", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({ detail: [{ loc: ["body", "latitude"], msg: "invalid" }] }) }));
  await expect(saveCheckpoint("building", "one", { name: "Shop", description: "", latitude: 91, longitude: 77, relationship: "near_building", relationship_note: "", photo: null })).rejects.toThrow("latitude: invalid");
});
