import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { BackgroundTracker } from "../tracking/useBackgroundTracker";
import { emptyStats } from "../tracking/trackingRecords";
import { TrackingDiagnostics } from "./TrackingDiagnostics";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("shows entries from different tracking sessions even when sequence numbers repeat", () => {
  const tracker: BackgroundTracker = {
    isNative: false, status: "stopped", isStarting: false, lastFix: null,
    stats: emptyStats, device: null, error: null, interrupted: false, wakeLock: false,
    entries: [
      { id: "n-1", time: 1000, kind: "event", text: "First session" },
      { id: "n-1", time: 2000, kind: "event", text: "Second session" },
    ],
    setWakeLock: vi.fn(), start: vi.fn(), stop: vi.fn(), refresh: vi.fn(),
    openSettings: vi.fn(), clearLog: vi.fn(), logText: vi.fn(),
  };
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  render(<TrackingDiagnostics tracker={tracker} />);

  const log = screen.getByRole("list", { name: "GPS log, newest first" });
  expect(within(log).getAllByRole("listitem")).toHaveLength(2);
  expect(log).toHaveTextContent("First session");
  expect(log).toHaveTextContent("Second session");
  expect(consoleError).not.toHaveBeenCalled();
});
