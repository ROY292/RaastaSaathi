import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DeliveryPartner } from "./DeliveryPartner";

vi.mock("./BuildingLocationMap", () => ({
  BuildingLocationMap: () => <div data-testid="building-map" />,
}));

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
};

const landmark = {
  id: "5f9cd0de-4ddf-49ba-882f-7c6afdd9860c", location_id: order.location.id,
  name: "Ram Medical", description: "Blue signboard", relationship_to_building: null,
  storage_key: "ram-medical.png", content_type: "image/png", file_size: 120,
  created_at: "2026-11-28T00:00:00Z", updated_at: "2026-11-28T00:00:00Z",
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("DeliveryPartner", () => {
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
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => order })
      .mockResolvedValueOnce({ ok: true, json: async () => [landmark] })
      .mockResolvedValueOnce({ ok: true, json: async () => acceptedOrder }));
    const user = userEvent.setup();
    render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), "a1b2c3d4");
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    expect(await screen.findByText("Asha's Home")).toBeInTheDocument();
    expect(screen.getByText("Opposite Sharma Medical")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Photo of Ram Medical" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept delivery" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Accept delivery" }));
    expect(await screen.findByText("Accepted")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start delivery" })).toBeInTheDocument();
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
    expect(screen.getByRole("button", { name: "Updating status…" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Updating status…" }));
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
});
