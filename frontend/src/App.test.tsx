import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "./App";

vi.mock("./components/BuildingLocationMap", () => ({
  BuildingLocationMap: () => <div data-testid="building-location-map" />,
}));
vi.mock("./components/ResidentEditorMap", () => ({
  ResidentEditorMap: ({ onPlace }: { onPlace: (point: { latitude: number; longitude: number }) => void }) => <button data-testid="resident-editor-map" onClick={() => onPlace({ latitude: 28.6139, longitude: 77.209 })}>Tap map</button>,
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
      entrance_latitude: null, entrance_longitude: null, checkpoint_count: 0, created_at: "2026-11-28T00:00:00Z",
    };
    let created = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/landmarks")) return { ok: true, json: async () => [] };
      if (url.endsWith("/locations") && init?.method === "POST") { created = true; return { ok: true, json: async () => location }; }
      return { ok: true, json: async () => created ? [location] : [] };
    }));
    const user = userEvent.setup();
    render(<App />);

    await screen.findByText(/No locations saved yet/i);
    await user.click(screen.getByText("Add a location"));
    await user.type(screen.getByLabelText("Location name"), "Asha's Home");
    await user.type(screen.getByLabelText("Description to save"), "Opposite Sharma Medical");
    await user.click(screen.getByText("Open map editor"));
    await user.click(screen.getByText("Tap map"));
    await user.click(screen.getByText("Review location"));
    await user.click(screen.getByRole("button", { name: "Save location" }));

    expect(await screen.findByText("Asha's Home")).toBeInTheDocument();
    expect(screen.getByText(/saved. Create or retrieve a delivery code/i)).toBeInTheDocument();
  });

  it("keeps the existing delivery code when a resident opens and closes the map editor", async () => {
    const location = {
      id: "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c", name: "Home", landmark_description: "Shop",
      notes: null, latitude: 12, longitude: 77, entrance_latitude: null, entrance_longitude: null, created_at: "2026-01-01",
    };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/checkpoints") || url.endsWith("/landmarks")) return { ok: true, status: 200, json: async () => [] };
      if (url.endsWith("/orders") && init?.method === "POST") return { ok: true, json: async () => ({ code: "ABC12345", location }) };
      if (url.endsWith("/orders")) return { ok: true, json: async () => [{ code: "ABC12345", location }] };
      return { ok: true, json: async () => [location] };
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("Home");
    await user.click(screen.getByText("Create demo delivery"));
    expect(await screen.findByText("ABC12345")).toBeInTheDocument();
    await user.click(screen.getByText("Edit map"));
    await screen.findByTestId("resident-editor-map");
    await user.click(screen.getByText("Back to dashboard"));
    expect(await screen.findByText("ABC12345")).toBeInTheDocument();
    await user.click(screen.getByText("Show existing delivery code"));
    expect(await screen.findByText("ABC12345")).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url, init]) => url.endsWith("/orders") && init?.method === "POST")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /delete location|remove building/i })).not.toBeInTheDocument();
  });
});
