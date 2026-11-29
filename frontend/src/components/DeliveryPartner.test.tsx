import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DeliveryPartner } from "./DeliveryPartner";

vi.mock("./DeliveryMap", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./DeliveryMap")>();
  return { ...actual, DeliveryMap: (props: Parameters<typeof actual.DeliveryMap>[0]) => <div data-testid="delivery-map">{props.children?.(null, null, false)}</div> };
});

const order = {
  id: "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c",
  code: "A1B2C3D4",
  status: "created" as const,
  created_at: "2026-11-28T00:00:00Z",
  updated_at: "2026-11-28T00:00:00Z",
  location: {
    id: "0f9cd0de-4ddf-49ba-882f-7c6afdd9860c",
    name: "Asha's Home",
    landmark_description: "Opposite Sharma Medical",
    notes: "Blue gate",
    latitude: 28.6139,
    longitude: 77.209,
    entrance_latitude: null,
    entrance_longitude: null,
    created_at: "2026-11-28T00:00:00Z",
  },
  checkpoints: [],
};

const checkpoints = [
  { id: "cp1", building_id: order.location.id, name: "Medical shop", description: "Blue sign", latitude: 28.61, longitude: 77.2, relationship: "near_entrance", relationship_note: null, photo_path: "shop.png", photo_url: "/api/landmark-images/shop.png", created_at: "", updated_at: "" },
  { id: "cp2", building_id: order.location.id, name: "Temple", description: null, latitude: 28.62, longitude: 77.21, relationship: "other", relationship_note: "Across the lane", photo_path: null, photo_url: null, created_at: "", updated_at: "" },
];

const landmark = {
  id: "5f9cd0de-4ddf-49ba-882f-7c6afdd9860c", location_id: order.location.id,
  name: "Ram Medical", description: "Blue signboard", relationship_to_building: null,
  storage_key: "ram-medical.png", content_type: "image/png", file_size: 120,
  created_at: "2026-11-28T00:00:00Z", updated_at: "2026-11-28T00:00:00Z",
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("DeliveryPartner", () => {
  it("displays distinct building and entrance photos from the delivery response", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...order, location: { ...order.location, building_photo_url: "/api/landmark-images/building", entrance_photo_url: "/api/landmark-images/gate" } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => [] }));
    const user = userEvent.setup();
    render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), "a1b2c3d4");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    expect(await screen.findByRole("img", { name: "Building photograph" })).toHaveAttribute("src", "http://localhost:8000/api/landmark-images/building");
    expect(screen.getByRole("img", { name: "Entrance photograph" })).toHaveAttribute("src", "http://localhost:8000/api/landmark-images/gate");
    expect(within(screen.getByRole("region", { name: "Final approach" })).getByRole("img", { name: "Entrance photograph" })).toBeVisible();
  });

  it("shows an error for an invalid code", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({ detail: "Delivery code not found." }) }));
    const user = userEvent.setup();
    render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), "missing");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    expect(await screen.findByText("Delivery code not found.")).toBeInTheDocument();
  });

  it("opens a delivery and advances its state", async () => {
    const acceptedOrder = { ...order, status: "accepted" as const };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => order })
      .mockResolvedValueOnce({ ok: true, json: async () => [landmark] })
      .mockResolvedValueOnce({ ok: true, json: async () => acceptedOrder })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...order, status: "in_progress" }) });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), "a1b2c3d4");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    expect(await screen.findByText("Asha's Home")).toBeInTheDocument();
    expect(screen.getByText("Opposite Sharma Medical")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Photo of Ram Medical" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Start delivery" }));
    expect(await screen.findByText("In progress")).toBeInTheDocument();
    expect(fetchMock.mock.calls.slice(2).map(([, options]) => JSON.parse(options.body))).toEqual([{ status: "accepted" }, { status: "in_progress" }]);
    expect(screen.getByRole("button", { name: "Complete delivery" })).toBeInTheDocument();
  });

  it("updates Start delivery once and shows the confirmed status", async () => {
    const acceptedOrder = { ...order, status: "accepted" as const };
    const inProgressOrder = { ...order, status: "in_progress" as const };
    let resolveUpdate: ((value: { ok: boolean; json: () => Promise<typeof inProgressOrder> }) => void) | undefined;
    const updateResponse = new Promise<{ ok: boolean; json: () => Promise<typeof inProgressOrder> }>((resolve) => { resolveUpdate = resolve; });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => acceptedOrder })
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockReturnValueOnce(updateResponse);
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), "a1b2c3d4");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    await screen.findByRole("button", { name: "Start delivery" });
    await user.click(screen.getByRole("button", { name: "Start delivery" }));
    expect(screen.getByRole("button", { name: "Starting delivery…" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Starting delivery…" }));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][0]).toContain("/orders/A1B2C3D4/status");
    expect(JSON.parse(fetchMock.mock.calls[2][1].body as string)).toEqual({ status: "in_progress" });
    resolveUpdate?.({ ok: true, json: async () => inProgressOrder });
    expect(await screen.findByText("In progress")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Complete delivery" })).toBeInTheDocument();
  });

  it("keeps the order visible and shows an API failure", async () => {
    const acceptedOrder = { ...order, status: "accepted" as const };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => acceptedOrder })
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ detail: "Cannot change this order right now." }) }));
    const user = userEvent.setup();
    render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), "a1b2c3d4");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    await user.click(await screen.findByRole("button", { name: "Start delivery" }));
    expect(await screen.findByText("Cannot change this order right now.")).toBeInTheDocument();
    expect(screen.getByText("Asha's Home")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start delivery" })).toBeInTheDocument();
  });

  it("shows destination and expandable checkpoints from the delivery response", async () => {
    const delivery = { ...order, location: { ...order.location, entrance_latitude: 28.614, entrance_longitude: 77.21 }, checkpoints };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => delivery })
      .mockResolvedValueOnce({ ok: true, json: async () => [] });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), "a1b2c3d4");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    expect(await screen.findByText("Asha's Home")).toBeInTheDocument();
    expect(screen.getByText("Note: Blue gate")).toBeInTheDocument();
    expect(screen.getByText("Building: 28.613900, 77.209000")).toBeInTheDocument();
    expect(screen.getByText("Entrance: 28.614000, 77.210000")).toBeInTheDocument();
    expect(screen.getByText("Checkpoints: 2")).toBeInTheDocument();
    expect(screen.getAllByTestId("delivery-map")).toHaveLength(1);
    const cards = screen.getByRole("heading", { name: "Nearby checkpoints" }).parentElement!;
    await user.click(within(cards).getByText("Medical shop"));
    expect(within(cards).getByText("Blue sign")).toBeVisible();
    expect(within(cards).getByText("Relationship: Near the entrance")).toBeVisible();
    expect(within(cards).getByRole("img", { name: "Photo of Medical shop" })).toHaveAttribute("src", "http://localhost:8000/api/landmark-images/shop.png");
    await user.click(within(cards).getByText("Temple"));
    expect(within(cards).getByText("Relationship: Other: Across the lane")).toBeVisible();
    expect(within(cards).getByText("No description provided.")).toBeVisible();
    expect(screen.getByText("Medical shop. Blue sign. Near the entrance")).toBeVisible();
    expect(screen.queryByText(/No additional checkpoints were provided/)).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "http://localhost:8000/api/orders/A1B2C3D4",
      "http://localhost:8000/api/orders/A1B2C3D4/landmarks",
    ]);
  });

  it("handles absent entrance and zero checkpoints and returns to code entry", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => order })
      .mockResolvedValueOnce({ ok: true, json: async () => [] }));
    const user = userEvent.setup();
    render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), "a1b2c3d4");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    expect(await screen.findByText("Entrance coordinates: Not provided")).toBeInTheDocument();
    expect(screen.getByText("No building photograph provided.")).toBeInTheDocument();
    expect(screen.getByText("No entrance photograph provided.")).toBeInTheDocument();
    expect(screen.getByText("Checkpoints: 0")).toBeInTheDocument();
    expect(screen.getByText("No checkpoints provided.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "GPS tracking" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to code entry" }));
    expect(screen.getByLabelText("Delivery code")).toHaveValue("A1B2C3D4");
    expect(screen.getByRole("heading", { name: "GPS tracking" })).toBeInTheDocument();
    await user.click(screen.getByText("GPS test and diagnostics"));
    expect(screen.getByRole("region", { name: "GPS diagnostics" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Start GPS test" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Return to current delivery" }));
    expect(screen.getByText("Asha's Home")).toBeInTheDocument();
  });

  it("shows loading and handles network failure without clearing a current delivery", async () => {
    let rejectLookup: (error: Error) => void = () => undefined;
    const pending = new Promise((_resolve, reject) => { rejectLookup = reject; });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => order })
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockReturnValueOnce(pending));
    const user = userEvent.setup();
    render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), "a1b2c3d4");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    await screen.findByText("Asha's Home");
    await user.click(screen.getByRole("button", { name: "Back to code entry" }));
    await user.clear(screen.getByLabelText("Delivery code"));
    await user.type(screen.getByLabelText("Delivery code"), "unknown");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled();
    rejectLookup(new TypeError("Failed to fetch"));
    expect(await screen.findByRole("alert")).toHaveTextContent("delivery service could not be reached");
    await user.click(screen.getByRole("button", { name: "Return to current delivery" }));
    expect(screen.getByText("Asha's Home")).toBeInTheDocument();
  });

  it("retains delivery completion", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...order, status: "in_progress" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...order, status: "completed" }) });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), "a1b2c3d4");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    await user.click(await screen.findByRole("button", { name: "Complete delivery" }));
    expect(screen.getByText("Complete this delivery and stop tracking?")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "Keep delivery active" }));
    expect(screen.getByText("In progress")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "Complete delivery" }));
    await user.click(screen.getByRole("button", { name: "Confirm completion" }));
    expect(await screen.findByText("This delivery is complete.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("reports missing checkpoint data rather than presenting it as an empty list", async () => {
    const { checkpoints: _checkpoints, ...legacyOrder } = order;
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => legacyOrder })
      .mockResolvedValueOnce({ ok: true, json: async () => [] }));
    const user = userEvent.setup();
    render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), "a1b2c3d4");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    expect((await screen.findAllByText("Checkpoint information is unavailable.")).length).toBeGreaterThan(0);
    expect(screen.queryByText("No checkpoints provided.")).not.toBeInTheDocument();
  });

  it("keeps checkpoint details visible when the separate legacy landmark request fails", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...order, checkpoints }) })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ detail: "Landmarks unavailable." }) }));
    const user = userEvent.setup();
    render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), "a1b2c3d4");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Landmarks unavailable.");
    expect(screen.getByText("Checkpoints: 2")).toBeInTheDocument();
    const cards = screen.getByRole("heading", { name: "Nearby checkpoints" }).parentElement!;
    await user.click(within(cards).getByText("Medical shop"));
    expect(within(cards).getByText("Blue sign")).toBeVisible();
    expect(screen.getByText("Medical shop. Blue sign. Near the entrance")).toBeVisible();
  });
});
