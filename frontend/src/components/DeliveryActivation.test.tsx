import { Capacitor } from "@capacitor/core";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderStatus } from "../types/order";

const plugin = vi.hoisted(() => ({
  checkPermissions: vi.fn(), requestPermissions: vi.fn(), start: vi.fn(), stop: vi.fn(),
  getStatus: vi.fn(), getBufferedFixes: vi.fn(), acknowledge: vi.fn(), openSettings: vi.fn(), addListener: vi.fn(),
}));
vi.mock("../tracking/locationTracker", () => ({ LocationTracker: plugin }));
vi.mock("./DeliveryMap", async (original) => {
  const actual = await original<typeof import("./DeliveryMap")>();
  return { ...actual, DeliveryMap: (props: Parameters<typeof actual.DeliveryMap>[0]) => <div data-testid="map">{props.children?.(null, null, false)}</div> };
});

import { DeliveryPartner } from "./DeliveryPartner";

const idle = { location: "granted", notifications: "granted", locationEnabled: true,
  serviceRunning: false, trackingRequested: false, lastSeq: 0, pendingCount: 0 };
const order = { id: "delivery", code: "CODE", created_at: "", updated_at: "",
  location: { id: "building", name: "Home", landmark_description: "Blue gate", notes: null,
    latitude: 28.61, longitude: 77.2, entrance_latitude: null, entrance_longitude: null, created_at: "" }, checkpoints: [] };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  Object.values(plugin).forEach((mock) => mock.mockReset());
  plugin.getStatus.mockResolvedValue(idle);
  plugin.getBufferedFixes.mockResolvedValue({ records: [], lastSeq: 0 });
  plugin.addListener.mockResolvedValue({ remove: vi.fn() });
  plugin.acknowledge.mockResolvedValue(undefined);
  plugin.checkPermissions.mockResolvedValue(idle);
  plugin.start.mockResolvedValue({ ...idle, serviceRunning: true, trackingRequested: true });
  plugin.stop.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function installOrders(initial: OrderStatus = "created") {
  let status = initial;
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith("/landmarks")) return { ok: true, json: async () => [] };
    if (options?.method === "PATCH") status = (JSON.parse(options.body as string) as { status: OrderStatus }).status;
    return { ok: true, json: async () => ({ ...order, status }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function openDelivery() {
  const user = userEvent.setup();
  render(<DeliveryPartner />);
  await user.type(screen.getByLabelText("Delivery code"), "CODE");
  await user.click(screen.getByRole("button", { name: "Open delivery" }));
  await screen.findByRole("button", { name: "Start delivery" });
  return user;
}

describe("delivery activation and tracking", () => {
  it.each([false, true])("starts the existing tracker after activation (native=%s)", async (native) => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const fetchMock = installOrders();
    const user = await openDelivery();
    expect(screen.getByText("Home")).toBeVisible();
    expect(screen.getByText("Blue gate")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Talk to RaastaSaathi" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Start delivery" }));
    await waitFor(() => expect(plugin.start).toHaveBeenCalledOnce());
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "PATCH")
      .map(([, options]) => JSON.parse(options!.body as string))).toEqual([{ status: "accepted" }, { status: "in_progress" }]);
    expect(screen.getByText("In progress")).toBeVisible();
    expect(screen.getByText("Waiting for GPS")).toBeVisible();
    expect(screen.getByTestId("map")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Talk to RaastaSaathi" })).toBeVisible();
  });

  it("shows permission denial and retries without restarting the delivery", async () => {
    const fetchMock = installOrders("accepted");
    plugin.checkPermissions.mockResolvedValueOnce({ ...idle, location: "prompt" }).mockResolvedValue(idle);
    plugin.requestPermissions.mockResolvedValue({ ...idle, location: "denied" });
    const user = await openDelivery();
    await user.click(screen.getByRole("button", { name: "Start delivery" }));
    expect(await screen.findByText("Permission required")).toBeVisible();
    expect(within(screen.getByRole("region", { name: "GPS tracking" })).getByText(/Location permission was denied/)).toBeVisible();
    expect(screen.getByTestId("map")).toBeVisible();
    expect(plugin.start).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Retry tracking" }));
    await waitFor(() => expect(plugin.start).toHaveBeenCalledOnce());
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "PATCH")).toHaveLength(1);
  });

  it("shows a tracker startup failure and lets the partner retry", async () => {
    installOrders("accepted");
    plugin.start.mockRejectedValueOnce(new Error("GPS failed"));
    const user = await openDelivery();
    await user.click(screen.getByRole("button", { name: "Start delivery" }));
    expect(await within(screen.getByRole("region", { name: "GPS tracking" })).findByText("GPS failed")).toBeVisible();
    expect(screen.getByText("In progress")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Retry tracking" }));
    await waitFor(() => expect(plugin.start).toHaveBeenCalledTimes(2));
  });

  it("offers a retry when location is unavailable and a requested service is not running", async () => {
    installOrders("accepted");
    plugin.getStatus.mockResolvedValue({ ...idle, trackingRequested: true, serviceRunning: false });
    plugin.start.mockRejectedValueOnce(Object.assign(new Error("Location services are off."), { code: "LOCATION_DISABLED" }));
    const user = await openDelivery();
    await user.click(screen.getByRole("button", { name: "Start delivery" }));
    expect(await screen.findByText("Location unavailable")).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry tracking" })).toBeEnabled();
    expect(screen.getByTestId("map")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Retry tracking" }));
    await waitFor(() => expect(plugin.start).toHaveBeenCalledTimes(2));
  });

  it("refreshes the saved accepted state after a failed second transition and retries", async () => {
    let status: OrderStatus = "created";
    let fail = true;
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url.endsWith("/landmarks")) return { ok: true, json: async () => [] };
      if (options?.method === "PATCH") {
        const requested = (JSON.parse(options.body as string) as { status: OrderStatus }).status;
        if (requested === "in_progress" && fail) {
          fail = false;
          return { ok: false, json: async () => ({ detail: "Please retry." }) };
        }
        status = requested;
      }
      return { ok: true, json: async () => ({ ...order, status }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = await openDelivery();
    await user.click(screen.getByRole("button", { name: "Start delivery" }));
    expect(await screen.findByText("Please retry.")).toBeVisible();
    expect(screen.getByText("Accepted")).toBeVisible();
    expect(plugin.start).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Start delivery" }));
    await waitFor(() => expect(plugin.start).toHaveBeenCalledOnce());
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "PATCH")
      .map(([, options]) => JSON.parse(options!.body as string))).toEqual([{ status: "accepted" }, { status: "in_progress" }, { status: "in_progress" }]);
  });

  it("recovers when activation succeeded on the server but its response was lost", async () => {
    let status: OrderStatus = "accepted";
    let loseResponse = true;
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url.endsWith("/landmarks")) return { ok: true, json: async () => [] };
      if (options?.method === "PATCH") {
        status = "in_progress";
        if (loseResponse) { loseResponse = false; throw new Error("offline"); }
      }
      return { ok: true, json: async () => ({ ...order, status }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = await openDelivery();
    await user.click(screen.getByRole("button", { name: "Start delivery" }));
    expect(await screen.findByText(/delivery service could not be reached/)).toBeVisible();
    expect(plugin.start).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Start delivery" }));
    await waitFor(() => expect(plugin.start).toHaveBeenCalledOnce());
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "PATCH")).toHaveLength(1);
    expect(screen.getByText("In progress")).toBeVisible();
  });

  it("reuses a running tracking service instead of starting another", async () => {
    installOrders("accepted");
    plugin.getStatus.mockResolvedValue({ ...idle, serviceRunning: true, trackingRequested: true });
    const user = await openDelivery();
    await user.click(screen.getByRole("button", { name: "Start delivery" }));
    expect(await screen.findByText("In progress")).toBeVisible();
    expect(plugin.start).not.toHaveBeenCalled();
  });
});
