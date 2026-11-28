import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const testState = vi.hoisted(() => ({
  mapProps: null as { buildingPosition: { latitude: number; longitude: number } | null; currentPosition: unknown; onBuildingPositionChange: (position: { latitude: number; longitude: number }) => void } | null,
  gpsProps: null as { onUseAsBuilding: () => void } | null,
  position: null as { latitude: number; longitude: number; accuracy: number; timestamp: number } | null,
}));

vi.mock("./BuildingLocationMap", () => ({
  BuildingLocationMap: (props: typeof testState.mapProps extends infer T ? NonNullable<T> : never) => {
    testState.mapProps = props;
    return <button type="button" onClick={() => props.onBuildingPositionChange({ latitude: 12.9716, longitude: 77.5946 })}>Select point on map</button>;
  },
}));

vi.mock("./GpsLocationPanel", () => ({
  GpsLocationPanel: (props: typeof testState.gpsProps extends infer T ? NonNullable<T> : never) => {
    testState.gpsProps = props;
    return <button type="button" onClick={props.onUseAsBuilding}>Use GPS as building</button>;
  },
}));

vi.mock("../hooks/useGeolocation", () => ({
  useGeolocation: () => ({
    status: testState.position ? "located" : "idle",
    position: testState.position,
    error: null,
    isWatching: false,
    requestCurrentPosition: vi.fn(),
    startWatching: vi.fn(),
    stopWatching: vi.fn(),
  }),
}));

import { LocationForm } from "./LocationForm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  testState.mapProps = null;
  testState.gpsProps = null;
  testState.position = null;
});

describe("building location selection", () => {
  it("starts with no building marker and no fabricated coordinates", () => {
    render(<LocationForm />);

    expect(testState.mapProps?.buildingPosition).toBeNull();
    expect(screen.getByLabelText("Building latitude")).toHaveValue("");
    expect(screen.getByLabelText("Building longitude")).toHaveValue("");
    expect(screen.getByText(/No building location selected/i)).toBeInTheDocument();
  });

  it("keeps detected GPS separate until the resident confirms it", () => {
    testState.position = { latitude: 12.9716, longitude: 77.5946, accuracy: 15, timestamp: Date.now() };
    render(<LocationForm />);

    expect(testState.mapProps?.currentPosition).toEqual(testState.position);
    expect(testState.mapProps?.buildingPosition).toBeNull();
  });

  it("confirms GPS as the selected building location", async () => {
    testState.position = { latitude: 12.9716, longitude: 77.5946, accuracy: 15, timestamp: Date.now() };
    const user = userEvent.setup();
    render(<LocationForm />);
    await user.click(screen.getByRole("button", { name: "Use GPS as building" }));

    expect(screen.getByLabelText("Building latitude")).toHaveValue("12.971600");
    expect(screen.getByLabelText("Building longitude")).toHaveValue("77.594600");
    expect(testState.mapProps?.buildingPosition).toEqual({ latitude: 12.9716, longitude: 77.5946 });
  });

  it("selects the building point from a map click", async () => {
    const user = userEvent.setup();
    render(<LocationForm />);
    await user.click(screen.getByRole("button", { name: "Select point on map" }));

    expect(testState.mapProps?.buildingPosition).toEqual({ latitude: 12.9716, longitude: 77.5946 });
  });

  it("prevents submission until a building location is selected", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<LocationForm />);
    await user.type(screen.getByLabelText("Location name"), "Asha's Home");
    await user.type(screen.getByLabelText("Description to save"), "Opposite Sharma Medical");
    await user.click(screen.getByRole("button", { name: "Save location" }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText(/Select or confirm a valid building location/i)).toBeInTheDocument();
  });
});
