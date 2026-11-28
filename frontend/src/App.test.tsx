import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "./App";

vi.mock("./components/BuildingLocationMap", () => ({
  BuildingLocationMap: () => <div data-testid="building-location-map" />,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Resident dashboard", () => {
  it("refreshes Saved Locations after creating a location", async () => {
    const location = {
      id: "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c",
      name: "Asha's Home",
      landmark_description: "Opposite Sharma Medical",
      notes: null,
      latitude: 28.6139,
      longitude: 77.209,
      created_at: "2026-11-28T00:00:00Z",
    };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, json: async () => location })
      .mockResolvedValueOnce({ ok: true, json: async () => [location] }));
    const user = userEvent.setup();
    render(<App />);

    await screen.findByText(/No locations saved yet/i);
    await user.type(screen.getByLabelText("Location name"), "Asha's Home");
    await user.type(screen.getByLabelText("Description to save"), "Opposite Sharma Medical");
    await user.type(screen.getByLabelText("Building latitude"), "28.6139");
    await user.type(screen.getByLabelText("Building longitude"), "77.209");
    await user.click(screen.getByRole("button", { name: "Save location" }));

    expect(await screen.findByText("Asha's Home")).toBeInTheDocument();
    expect(screen.getByText(/Location saved successfully/i)).toBeInTheDocument();
  });
});
