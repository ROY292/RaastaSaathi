import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FixRecord } from "../tracking/trackerTypes";
import { DeliveryPartner } from "./DeliveryPartner";

const mock = vi.hoisted(() => ({
  tracker: {
    status: "tracking", lastFix: null as FixRecord | null, isNative: false, isStarting: false,
    stats: { fixes: 0, gaps: 0, longestGapMs: 0, restarts: 0, bufferedDelivered: 0, outOfOrder: 0 },
    entries: [], device: null, error: null, interrupted: false, wakeLock: false,
    setWakeLock: vi.fn(), start: vi.fn(), stop: vi.fn(), refresh: vi.fn(),
    openSettings: vi.fn(), clearLog: vi.fn(), logText: vi.fn(),
  },
}));
vi.mock("../tracking/useBackgroundTracker", () => ({ useBackgroundTracker: () => mock.tracker }));
vi.mock("./DeliveryMap", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./DeliveryMap")>();
  return { ...actual, DeliveryMap: (props: Parameters<typeof actual.DeliveryMap>[0]) => <div data-testid="delivery-map">{props.children?.(null, null, false)}</div> };
});

const checkpoint = {
  id: "one", building_id: "building", name: "Chai Venue", description: "Blue sign",
  latitude: 28.6139, longitude: 77.209, relationship: "near_entrance",
  relationship_note: null, photo_path: null, photo_url: null, created_at: "", updated_at: "",
};
const order = {
  id: "delivery", code: "A1B2C3D4", status: "in_progress", created_at: "", updated_at: "",
  location: { id: "building", name: "Home", landmark_description: "Home", notes: null,
    latitude: 28.614, longitude: 77.209, entrance_latitude: null, entrance_longitude: null, created_at: "" },
  checkpoints: [checkpoint, { ...checkpoint, id: "far", name: "Distant reference", latitude: 29 }],
};

class MockUtterance {
  lang = "";
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  mock.tracker.lastFix = null;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("delivery partner automatic guidance", () => {
  it("uses the shared language, keeps session state when navigating back, and completes without checkpoint visits", async () => {
    const speak = vi.fn<(utterance: MockUtterance) => void>();
    vi.stubGlobal("SpeechSynthesisUtterance", MockUtterance);
    vi.stubGlobal("speechSynthesis", { speak, cancel: vi.fn() });
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => ({
      ok: true,
      json: async () => url.endsWith("/landmarks") ? []
        : options?.method === "PATCH" ? { ...order, status: "completed" } : order,
    }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    const { rerender } = render(<DeliveryPartner />);
    await user.type(screen.getByLabelText("Delivery code"), order.code);
    await user.click(screen.getByRole("button", { name: "Open delivery" }));
    await screen.findByRole("heading", { name: "Nearby landmark guidance" });
    await user.selectOptions(screen.getByLabelText("Voice language"), "hi-IN");
    mock.tracker.lastFix = { seq: 1, type: "fix", latitude: checkpoint.latitude, longitude: checkpoint.longitude, accuracy: 5, timestamp: Date.now() };
    rerender(<DeliveryPartner />);
    expect(speak).toHaveBeenCalledOnce();
    expect(speak.mock.calls[0][0]).toMatchObject({ lang: "hi-IN", text: expect.stringContaining("Chai Venue") });
    const nearby = screen.getByRole("region", { name: "Nearby landmark guidance" });
    expect(within(nearby).getByText(/लैंडमार्क संदर्भ: Chai Venue/)).toBeInTheDocument();
    expect(within(nearby).getByText(/not required stops/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to code entry" }));
    await user.click(screen.getByRole("button", { name: "Return to current delivery" }));
    expect(speak).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Complete delivery" }));
    await user.click(screen.getByRole("button", { name: "Confirm completion" }));
    expect(await screen.findByText("This delivery is complete.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === "PATCH")).toBe(true);
  });
});
