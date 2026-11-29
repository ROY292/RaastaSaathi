import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ position: null as { latitude: number; longitude: number; accuracy: number; timestamp: number } | null }));
vi.mock("../hooks/useGeolocation", () => ({
  useGeolocation: () => ({ status: state.position ? "located" : "idle", position: state.position, error: null, requestCurrentPosition: vi.fn() }),
}));
import { LocationForm } from "./LocationForm";

afterEach(() => { cleanup(); state.position = null; });

it("uses granted GPS only as a map starting position", async () => {
  state.position = { latitude: 12.9716, longitude: 77.5946, accuracy: 15, timestamp: Date.now() };
  const onOpenMap = vi.fn();
  const user = userEvent.setup();
  render(<LocationForm onOpenMap={onOpenMap} onCancel={vi.fn()} />);
  expect(screen.getByText(/Confirm the building on the map/)).toBeInTheDocument();
  await user.type(screen.getByLabelText("Location name"), "Home");
  await user.click(screen.getByText("Open map editor"));
  expect(onOpenMap).toHaveBeenCalledWith(expect.objectContaining({ initialPosition: { latitude: 12.9716, longitude: 77.5946 } }));
});

it("allows opening the map without GPS", async () => {
  const onOpenMap = vi.fn();
  const user = userEvent.setup();
  render(<LocationForm onOpenMap={onOpenMap} onCancel={vi.fn()} />);
  await user.type(screen.getByLabelText("Location name"), "Home");
  await user.click(screen.getByText("Open map editor"));
  expect(onOpenMap).toHaveBeenCalledWith(expect.objectContaining({ initialPosition: null }));
});
