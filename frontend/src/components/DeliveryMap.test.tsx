import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import L from "leaflet";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckpointResponse } from "../types/checkpoint";
import type { FixRecord } from "../tracking/trackerTypes";
import { DeliveryMap } from "./DeliveryMap";

const location = {
  id: "building", name: "Home", landmark_description: "Blue gate", notes: null,
  latitude: 12.9, longitude: 77.5, entrance_latitude: 12.91, entrance_longitude: 77.51, created_at: "",
};
const checkpoints: CheckpointResponse[] = [
  { id: "one", building_id: "building", name: "Shop", description: "Blue sign", latitude: 12.92, longitude: 77.52, relationship: "near_entrance", relationship_note: null, photo_path: "shop.png", photo_url: "/api/landmark-images/shop.png", created_at: "", updated_at: "" },
  { id: "two", building_id: "building", name: "Temple", description: null, latitude: 12.93, longitude: 77.53, relationship: "other", relationship_note: "Across the lane", photo_path: null, photo_url: null, created_at: "", updated_at: "" },
];
const fix: FixRecord = { seq: 1, type: "fix", latitude: 12.94, longitude: 77.54, accuracy: 5, timestamp: Date.now() };

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("delivery map", () => {
  it("places the conversation slot immediately after the map and before GPS and journey details", () => {
    render(<DeliveryMap location={location} checkpoints={checkpoints} currentFix={null}>
      {() => <section aria-label="Conversation test slot">Conversation</section>}
    </DeliveryMap>);
    const map = screen.getByRole("application", { name: "Delivery destination map" });
    const conversation = screen.getByRole("region", { name: "Conversation test slot" });
    const quality = screen.getByRole("region", { name: "GPS quality" });
    expect(map.nextElementSibling).toBe(conversation);
    expect(conversation.compareDocumentPosition(quality) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("renders provider geometry and estimates while keeping checkpoint markers and choosing the entrance", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      code: "Ok", routes: [{ distance: 1250, duration: 300, geometry: { type: "LineString", coordinates: [[77.54, 12.94], [77.51, 12.91]] } }],
    }) });
    vi.stubGlobal("fetch", fetchMock);
    const line = vi.spyOn(L, "polyline");
    render(<DeliveryMap location={location} checkpoints={checkpoints} currentFix={{ ...fix, timestamp: Date.now() }} trackingStatus="tracking" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(fetchMock.mock.calls[0][0]).toContain("77.54,12.94;77.51,12.91");
    expect(line.mock.calls[1][0]).toEqual([[12.94, 77.54], [12.91, 77.51]]);
    expect(screen.getByText(/1.3 km · 5 min/)).toBeInTheDocument();
    expect(document.querySelector('[title="Shop"]')).not.toBeNull();
  });

  it("uses the building when no entrance exists", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      code: "Ok", routes: [{ distance: 10, duration: 20, geometry: { type: "LineString", coordinates: [[77.54, 12.94], [77.5, 12.9]] } }],
    }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<DeliveryMap location={{ ...location, entrance_latitude: null, entrance_longitude: null }} checkpoints={[]} currentFix={{ ...fix, timestamp: Date.now() }} trackingStatus="tracking" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(fetchMock.mock.calls[0][0]).toContain("77.54,12.94;77.5,12.9");
    expect(screen.getByText(/Building \(no entrance provided\)/)).toBeInTheDocument();
  });

  it("renders a poor-accuracy road route below markers and can fit the full route", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      code: "Ok", routes: [{ distance: 1250, duration: 300, geometry: { type: "LineString", coordinates: [[77.54, 12.94], [77.5, 12.9]] } }],
    }) });
    vi.stubGlobal("fetch", fetchMock);
    const line = vi.spyOn(L, "polyline");
    const circle = vi.spyOn(L, "circle");
    const fit = vi.spyOn(L.Map.prototype, "fitBounds");
    const { container } = render(<DeliveryMap location={{ ...location, entrance_latitude: null, entrance_longitude: null }} checkpoints={checkpoints} currentFix={{ ...fix, accuracy: 119, timestamp: Date.now() }} trackingStatus="tracking" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(fetchMock.mock.calls[0][0]).toContain("77.54,12.94;77.5,12.9");
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("77.52");
    expect(line.mock.calls[1][0]).toEqual([[12.94, 77.54], [12.9, 77.5]]);
    expect(line.mock.calls[1][1]).toMatchObject({ pane: "roadRoute" });
    expect(container.querySelector(".leaflet-roadRoute-pane")).toHaveStyle({ zIndex: "350" });
    expect(container.querySelector('[title="Shop"]')?.closest(".leaflet-marker-pane")).not.toBeNull();
    expect(circle.mock.calls[0][1]).toMatchObject({ radius: 119 });
    expect(screen.getByText(/Approximate starting position/)).toBeInTheDocument();
    expect(screen.getByText(/1.3 km · 5 min/)).toBeInTheDocument();
    expect(fit).toHaveBeenCalledTimes(2);
    const initialRouteBounds = fit.mock.calls[1][0] as L.LatLngBounds;
    expect(initialRouteBounds.contains([12.94, 77.54])).toBe(true);
    expect(initialRouteBounds.contains([12.9, 77.5])).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Show full route" }));
    expect(fit).toHaveBeenCalledTimes(3);
    const bounds = fit.mock.calls[2][0] as L.LatLngBounds;
    expect(bounds.contains([12.94, 77.54])).toBe(true);
    expect(bounds.contains([12.9, 77.5])).toBe(true);
  });

  it("does not automatically fit the first route after the user interacts with the map", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      code: "Ok", routes: [{ distance: 1250, duration: 300, geometry: { type: "LineString", coordinates: [[77.54, 12.94], [77.51, 12.91]] } }],
    }) }));
    const fit = vi.spyOn(L.Map.prototype, "fitBounds");
    render(<DeliveryMap location={location} checkpoints={checkpoints} currentFix={{ ...fix, timestamp: Date.now() }} trackingStatus="tracking" />);
    fireEvent.pointerDown(screen.getByRole("application", { name: "Delivery destination map" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(screen.getByText("Route available.")).toBeInTheDocument();
    expect(fit).toHaveBeenCalledOnce();
  });
  it("renders destination markers at their own coordinates and fits their bounds", () => {
    const marker = vi.spyOn(L, "marker");
    const gps = vi.spyOn(L, "circleMarker");
    const fit = vi.spyOn(L.Map.prototype, "fitBounds");
    render(<DeliveryMap location={location} checkpoints={checkpoints} currentFix={fix} />);
    expect(screen.getByRole("application", { name: "Delivery destination map" })).toHaveClass("leaflet-container");
    expect(marker.mock.calls.map(([coordinates]) => coordinates)).toEqual([[12.9, 77.5], [12.91, 77.51], [12.92, 77.52], [12.93, 77.53]]);
    expect(gps.mock.calls[0][0]).toEqual([12.94, 77.54]);
    expect(fit).toHaveBeenCalledOnce();
    const bounds = fit.mock.calls[0][0] as L.LatLngBounds;
    expect(bounds.contains([12.9, 77.5])).toBe(true);
    expect(bounds.contains([12.93, 77.53])).toBe(true);
  });

  it("updates GPS separately and recenters only when requested", async () => {
    const gps = vi.spyOn(L, "circleMarker");
    const fit = vi.spyOn(L.Map.prototype, "fitBounds");
    const setView = vi.spyOn(L.Map.prototype, "setView");
    const user = userEvent.setup();
    const { rerender } = render(<DeliveryMap location={location} checkpoints={checkpoints} currentFix={fix} />);
    const before = setView.mock.calls.length;
    rerender(<DeliveryMap location={location} checkpoints={checkpoints} currentFix={{ ...fix, latitude: 12.95, longitude: 77.55 }} />);
    expect(gps.mock.calls.at(-1)?.[0]).toEqual([12.95, 77.55]);
    expect(fit).toHaveBeenCalledOnce();
    expect(setView.mock.calls).toHaveLength(before);
    await user.click(screen.getByRole("button", { name: "Recenter on current location" }));
    expect(setView.mock.calls.at(-1)?.[0]).toEqual([12.95, 77.55]);
  });

  it("keeps a fresh GPS position but omits an accuracy circle when accuracy is unavailable", () => {
    const gps = vi.spyOn(L, "circleMarker");
    const circle = vi.spyOn(L, "circle");
    render(<DeliveryMap location={location} checkpoints={[]} currentFix={{ ...fix, accuracy: null, timestamp: Date.now() }} />);
    expect(gps).toHaveBeenCalledOnce();
    expect(circle).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Recenter on current location" })).toBeEnabled();
    expect(screen.getByRole("heading", { name: "GPS quality: GPS accuracy unavailable" })).toBeInTheDocument();
    expect(screen.getByText(/Avoid relying on a precise position/)).toBeInTheDocument();
  });

  it("shows checkpoint details and photo when a map marker or list entry is selected", async () => {
    const user = userEvent.setup();
    const { container } = render(<DeliveryMap location={location} checkpoints={checkpoints} currentFix={null} />);
    const shop = container.querySelector('[title="Shop"]');
    expect(shop).not.toBeNull();
    fireEvent.click(shop!);
    const details = screen.getByRole("region", { name: "Selected checkpoint details" });
    expect(within(details).getByText("Relationship: Near the entrance")).toBeInTheDocument();
    expect(within(details).getByRole("img", { name: "Map photo of Shop" })).toHaveAttribute("src", "http://localhost:8000/api/landmark-images/shop.png");
    await user.click(within(container.querySelector(".delivery-journey")!).getByRole("button", { name: "Temple" }));
    expect(within(screen.getByRole("region", { name: "Selected checkpoint details" })).getByText("Relationship: Other: Across the lane")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recenter on current location" })).toBeDisabled();
  });

  it("shows a non-ordered recognition summary, details and an optional selected photo without adding checkpoints to the route", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      code: "Ok", routes: [{ distance: 1250, duration: 300, geometry: { type: "LineString", coordinates: [[77.54, 12.94], [77.51, 12.91]] } }],
    }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<DeliveryMap location={location} checkpoints={checkpoints} currentFix={{ ...fix, timestamp: Date.now() }} trackingStatus="tracking" />);
    const journey = screen.getByRole("region", { name: "Journey recognition summary" });
    expect(within(journey).getByText(/optional, unordered recognition references—not route waypoints/)).toBeInTheDocument();
    expect(within(journey).getByText("START · Delivery partner")).toBeInTheDocument();
    expect(within(journey).getByText("DESTINATION · Building")).toBeInTheDocument();
    expect(within(journey).getByText("FINAL APPROACH · Entrance")).toBeInTheDocument();
    expect(within(journey).getByText("Blue sign")).toBeInTheDocument();
    fireEvent.click(within(journey).getByRole("button", { name: "Shop" }));
    expect(within(journey).getByRole("img", { name: "Map photo of Shop" })).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    const routeUrl = String(fetchMock.mock.calls[0][0]);
    expect(routeUrl).toContain("77.54,12.94;77.51,12.91");
    expect(routeUrl).not.toContain("77.52");
    expect(routeUrl).not.toContain("77.53");
  });

  it("hides stale fixes and preserves the exact reported accuracy radius", () => {
    const gps = vi.spyOn(L, "circleMarker");
    const circle = vi.spyOn(L, "circle");
    const stale = { ...fix, timestamp: Date.now() - 61_000 };
    const { rerender } = render(<DeliveryMap location={location} checkpoints={[]} currentFix={stale} />);
    expect(gps).not.toHaveBeenCalled();
    expect(circle).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "GPS quality: GPS fix is stale" })).toBeInTheDocument();
    rerender(<DeliveryMap location={location} checkpoints={[]} currentFix={{ ...fix, accuracy: 30, timestamp: Date.now() }} />);
    expect(gps).toHaveBeenCalledOnce();
    expect(circle.mock.calls[0][1]).toMatchObject({ radius: 30 });
    expect(screen.getByRole("heading", { name: "GPS quality: Moderate confidence" })).toBeInTheDocument();
  });

  it("omits missing coordinates without substituting building coordinates", () => {
    const marker = vi.spyOn(L, "marker");
    const malformed: CheckpointResponse = { ...checkpoints[0], latitude: Number.NaN };
    render(<DeliveryMap location={{ ...location, entrance_latitude: null, entrance_longitude: null }} checkpoints={[malformed, checkpoints[1]]} currentFix={null} />);
    expect(marker.mock.calls.map(([coordinates]) => coordinates)).toEqual([[12.9, 77.5], [12.93, 77.53]]);
    expect(screen.getByText(/Some checkpoints have no valid map coordinates/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Shop" })).toBeInTheDocument();
  });

  it("handles no checkpoints and an invalid building", () => {
    const marker = vi.spyOn(L, "marker");
    render(<DeliveryMap location={{ ...location, latitude: Number.NaN, entrance_latitude: null, entrance_longitude: null }} checkpoints={[]} currentFix={null} />);
    expect(marker).not.toHaveBeenCalled();
    expect(screen.getByText("Building coordinates are unavailable or invalid.")).toBeInTheDocument();
  });
});
