import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SavedLocations } from "./SavedLocations";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SavedLocations", () => {
  it("shows saved locations after loading", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{
        id: "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c",
        name: "Asha's Home",
        landmark_description: "Opposite Sharma Medical",
        notes: "Blue gate",
        latitude: 28.6139,
        longitude: 77.209,
        created_at: "2026-11-28T00:00:00Z",
      }],
    }));

    render(<SavedLocations refreshToken={0} />);

    expect(await screen.findByText("Asha's Home")).toBeInTheDocument();
    expect(screen.getByText("Opposite Sharma Medical")).toBeInTheDocument();
    expect(screen.getByText("Note: Blue gate")).toBeInTheDocument();
  });

  it("shows a helpful empty state", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));

    render(<SavedLocations refreshToken={0} />);

    expect(await screen.findByText(/No locations saved yet/i)).toBeInTheDocument();
  });

  it("shows an error and retries loading", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ok: true, json: async () => [] });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<SavedLocations refreshToken={0} />);

    expect(await screen.findByText(/could not load saved locations/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText(/No locations saved yet/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("can request a delivery code for a saved location", async () => {
    const onCreateDelivery = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [{
      id: "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c", name: "Asha's Home", landmark_description: "Opposite Sharma Medical", notes: null,
      latitude: 28.6139, longitude: 77.209, entrance_latitude: null, entrance_longitude: null, created_at: "2026-11-28T00:00:00Z",
    }] }));
    const user = userEvent.setup();
    render(<SavedLocations refreshToken={0} onCreateDelivery={onCreateDelivery} />);
    await screen.findByText("Asha's Home");
    await user.click(screen.getByRole("button", { name: "Create demo delivery" }));
    expect(onCreateDelivery).toHaveBeenCalledWith(expect.objectContaining({ id: "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c" }));
  });
});
