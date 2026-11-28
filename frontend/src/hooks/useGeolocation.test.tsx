import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useGeolocation } from "./useGeolocation";

function position(latitude = 12.9716, longitude = 77.5946, accuracy = 18): GeolocationPosition {
  return {
    coords: { latitude, longitude, accuracy } as GeolocationCoordinates,
    timestamp: 1_732_780_800_000,
    toJSON: () => ({}),
  };
}

function error(code: number): GeolocationPositionError {
  return {
    code,
    message: "test error",
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  } as GeolocationPositionError;
}

function Harness() {
  const gps = useGeolocation();
  return (
    <div>
      <p data-testid="status">{gps.status}</p>
      <p data-testid="accuracy">{gps.position?.accuracy ?? "none"}</p>
      <button onClick={gps.requestCurrentPosition}>Request</button>
      <button onClick={gps.startWatching}>Watch</button>
      <button onClick={gps.stopWatching}>Stop</button>
    </div>
  );
}

function installGeolocation() {
  const mock = {
    getCurrentPosition: vi.fn(),
    watchPosition: vi.fn().mockReturnValue(42),
    clearWatch: vi.fn(),
  };
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: mock });
  return mock;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: undefined });
});

describe("useGeolocation", () => {
  it("stores coordinates and the browser-reported accuracy", async () => {
    const geolocation = installGeolocation();
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Request" }));
    const success = geolocation.getCurrentPosition.mock.calls[0][0] as PositionCallback;
    act(() => success(position()));

    expect(screen.getByTestId("status")).toHaveTextContent("located");
    expect(screen.getByTestId("accuracy")).toHaveTextContent("18");
  });

  it.each([
    [1, "permission-denied"],
    [2, "position-unavailable"],
    [3, "timeout"],
  ])("maps browser error %s to %s", async (code, expectedStatus) => {
    const geolocation = installGeolocation();
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Request" }));
    const failure = geolocation.getCurrentPosition.mock.calls[0][1] as PositionErrorCallback;
    act(() => failure(error(code)));

    expect(screen.getByTestId("status")).toHaveTextContent(expectedStatus);
  });

  it("does not create duplicate watchers and clears an active watcher", async () => {
    const geolocation = installGeolocation();
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Watch" }));
    await user.click(screen.getByRole("button", { name: "Watch" }));
    await user.click(screen.getByRole("button", { name: "Stop" }));

    expect(geolocation.watchPosition).toHaveBeenCalledTimes(1);
    expect(geolocation.clearWatch).toHaveBeenCalledWith(42);
  });

  it("reports unsupported when the browser lacks geolocation", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Request" }));

    expect(screen.getByTestId("status")).toHaveTextContent("unsupported");
  });
});
