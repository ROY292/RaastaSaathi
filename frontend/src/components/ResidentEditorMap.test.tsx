import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ResidentEditorMap } from "./ResidentEditorMap";

afterEach(cleanup);

it("renders an actual Leaflet map with separate draggable markers", () => {
  const { container } = render(<ResidentEditorMap
    initialPoint={{ latitude: 12, longitude: 77 }}
    markers={[
      { key: "building", label: "Building", point: { latitude: 12, longitude: 77 }, color: "#0f766e", kind: "building" },
      { key: "entrance", label: "Entrance", point: { latitude: 12.1, longitude: 77.1 }, color: "#1d4ed8", kind: "entrance" },
      { key: "checkpoint", label: "<img src=x onerror=alert(1)>", point: { latitude: 12.2, longitude: 77.2 }, color: "#b45309", kind: "checkpoint", unsaved: true },
    ]}
    interactive
    onPlace={vi.fn()} onMove={vi.fn()} onSelect={vi.fn()}
  />);
  expect(screen.getByRole("application", { name: "Resident location editor map" })).toHaveClass("leaflet-container");
  expect(container.querySelectorAll(".leaflet-marker-icon")).toHaveLength(3);
  expect(container.querySelectorAll(".editor-marker.is-unsaved")).toHaveLength(1);
  expect(container.querySelector("img[src=x]")).toBeNull();
});
