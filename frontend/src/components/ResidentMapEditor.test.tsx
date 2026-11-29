import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckpointResponse } from "../types/checkpoint";
import type { LocationResponse } from "../types/location";
import type { EditorMarker, Point } from "./ResidentEditorMap";

const api = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn(), move: vi.fn(), remove: vi.fn(), coordinates: vi.fn(), create: vi.fn(), photo: vi.fn() }));
vi.mock("../services/checkpointApi", () => ({
  listCheckpoints: api.list, saveCheckpoint: api.save, moveCheckpoint: api.move, deleteCheckpoint: api.remove,
  checkpointPhotoUrl: (path: string) => `http://localhost:8000${path}`,
}));
vi.mock("../services/locationApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/locationApi")>();
  return { ...actual, updateLocationCoordinates: api.coordinates, createLocation: api.create, uploadLocationPhoto: api.photo };
});
vi.mock("./ResidentEditorMap", () => ({
  ResidentEditorMap: ({ markers, onPlace, onMove, onSelect }: {
    markers: EditorMarker[]; onPlace: (point: Point) => void; onMove: (key: string, point: Point) => void; onSelect: (key: string) => void;
  }) => <div data-testid="map">
    <button onClick={() => onPlace({ latitude: 13, longitude: 78 })}>Tap map</button>
    {markers.map((marker) => <div key={marker.key}>
      <button onClick={() => onSelect(marker.key)}>{marker.label} marker{marker.unsaved ? " unsaved" : ""}</button>
      <button onClick={() => onMove(marker.key, { latitude: 14, longitude: 79 })}>Drag {marker.label}</button>
    </div>)}
  </div>,
}));

import { ResidentMapEditor } from "./ResidentMapEditor";
import { LocationApiError } from "../services/locationApi";

const location: LocationResponse = { id: "building", name: "Home", landmark_description: "Shop", notes: null, latitude: 12, longitude: 77, entrance_latitude: null, entrance_longitude: null, created_at: "2026-01-01" };
const checkpoint: CheckpointResponse = { id: "one", building_id: "building", name: "Shop", description: "Blue", latitude: 12.1, longitude: 77.1, relationship: "near_building", relationship_note: null, photo_path: null, photo_url: null, created_at: "", updated_at: "" };

beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue([]);
  api.save.mockResolvedValue(checkpoint);
  api.move.mockResolvedValue(checkpoint);
  api.remove.mockResolvedValue(undefined);
  api.coordinates.mockImplementation(async (_id: string, values: object) => ({ ...location, ...values }));
  api.create.mockImplementation(async (values: object) => ({ ...location, ...values, entrance_latitude: null, entrance_longitude: null }));
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("resident map editor", () => {
  it("previews and replaces separate building and entrance photos before creating a location", async () => {
    let previewNumber = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:photo-${++previewNumber}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    let saved: LocationResponse = { ...location };
    api.photo.mockImplementation(async (id: string, kind: "building" | "entrance") => {
      saved = { ...saved, id, [`${kind}_photo_url`]: `/api/landmark-images/${kind}` };
      return saved;
    });
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<ResidentMapEditor newLocation={{ name: "Home", landmark_description: "", notes: "", initialPosition: { latitude: 12, longitude: 77 } }} onClose={vi.fn()} onSaved={onSaved} />);
    const first = new File(["first"], "first.png", { type: "image/png" });
    const replacement = new File(["second"], "second.png", { type: "image/png" });
    const entrance = new File(["gate"], "gate.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Building photograph (optional)"), first);
    expect(screen.getByAltText("Building photograph preview")).toHaveAttribute("src", "blob:photo-1");
    await user.upload(screen.getByLabelText("Building photograph (optional)"), replacement);
    await user.upload(screen.getByLabelText("Entrance photograph (optional)"), entrance);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo-1");
    await user.click(screen.getByText("Review location"));
    expect(screen.getByAltText("building photograph for review")).toHaveAttribute("src", "blob:photo-2");
    expect(screen.getByAltText("entrance photograph for review")).toHaveAttribute("src", "blob:photo-3");
    expect(api.photo).not.toHaveBeenCalled();
    await user.click(screen.getByText("Save location"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    const savedId = api.create.mock.calls[0][0].id;
    expect(api.photo).toHaveBeenNthCalledWith(1, savedId, "building", replacement);
    expect(api.photo).toHaveBeenNthCalledWith(2, savedId, "entrance", entrance);
    expect(onSaved.mock.calls[0][0]).toMatchObject({ building_photo_url: "/api/landmark-images/building", entrance_photo_url: "/api/landmark-images/entrance" });
  });

  it("shows saved location photos and retains a replacement when uploading fails", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:replacement");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const existing = { ...location, building_photo_url: "/api/landmark-images/old-building", entrance_photo_url: "/api/landmark-images/old-gate" };
    api.photo.mockRejectedValueOnce(new Error("Upload failed")).mockResolvedValueOnce({ ...existing, entrance_photo_url: "/api/landmark-images/new-gate" });
    const user = userEvent.setup();
    render(<ResidentMapEditor location={existing} onClose={vi.fn()} />);
    await screen.findByTestId("map");
    expect(screen.getByAltText("Building photograph preview")).toHaveAttribute("src", "http://localhost:8000/api/landmark-images/old-building");
    expect(screen.getByAltText("Entrance photograph preview")).toHaveAttribute("src", "http://localhost:8000/api/landmark-images/old-gate");
    const file = new File(["new"], "gate.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Entrance photograph (optional)"), file);
    await user.click(screen.getByText("Review location"));
    await user.click(screen.getByText("Save changes"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Upload failed");
    expect(screen.getByAltText("entrance photograph for review")).toHaveAttribute("src", "blob:replacement");
    await user.click(screen.getByText("Save changes"));
    await screen.findByText("Changes saved.");
    expect(api.photo).toHaveBeenCalledTimes(2);
    expect(screen.getByAltText("Entrance photograph preview")).toHaveAttribute("src", "http://localhost:8000/api/landmark-images/new-gate");
  });

  it("places and drags building and entrance, then saves only after review", async () => {
    const user = userEvent.setup();
    render(<ResidentMapEditor location={location} onClose={vi.fn()} />);
    await screen.findByTestId("map");
    await user.click(screen.getByText("Tap map"));
    expect(screen.getByText(/Building:|Move the marker to your building:/)).toHaveTextContent("13.000000, 78.000000");
    await user.click(screen.getByRole("button", { name: "Select entrance" }));
    await user.click(screen.getByText("Tap map"));
    await user.click(screen.getByText("Drag Entrance"));
    expect(screen.getByText(/Mark where delivery partners should enter:/)).toHaveTextContent("14.000000, 79.000000");
    expect(api.coordinates).not.toHaveBeenCalled();
    await user.click(screen.getByText("Review location"));
    expect(screen.getByText("Nearby landmarks: 0")).toBeInTheDocument();
    await user.click(screen.getByText("Save changes"));
    await waitFor(() => expect(api.coordinates).toHaveBeenCalledWith("building", { latitude: 13, longitude: 78, entrance_latitude: 14, entrance_longitude: 79 }));
  });

  it("creates a checkpoint with preview and retains it after failure", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:photo"), revokeObjectURL: vi.fn() }));
    api.save.mockRejectedValueOnce(new Error("network"));
    render(<ResidentMapEditor location={location} onClose={vi.fn()} />);
    await screen.findByTestId("map");
    await user.click(screen.getByText("Add checkpoint"));
    await user.click(screen.getByText("Tap map"));
    await user.type(screen.getByLabelText("Checkpoint name"), "Shop");
    await user.upload(screen.getByLabelText("Checkpoint photograph"), new File(["photo"], "shop.png", { type: "image/png" }));
    expect(screen.getByAltText("Checkpoint photograph preview")).toHaveAttribute("src", "blob:photo");
    await user.click(screen.getByText("Save checkpoint"));
    expect(await screen.findByRole("alert")).toHaveTextContent("network");
    expect(screen.getByLabelText("Checkpoint name")).toHaveValue("Shop");
    await user.click(screen.getByText("Save checkpoint"));
    await screen.findByText("Landmark saved.");
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save.mock.calls[1][2]).toMatchObject({ name: "Shop", latitude: 13, longitude: 78 });
  });

  it("loads multiple markers, edits and moves a checkpoint, and deletes another", async () => {
    api.list.mockResolvedValue([checkpoint, { ...checkpoint, id: "two", name: "Gate", photo_url: "/api/landmark-images/photo" }]);
    const user = userEvent.setup();
    render(<ResidentMapEditor location={location} onClose={vi.fn()} />);
    const map = await screen.findByTestId("map");
    expect(within(map).getByText("Shop marker")).toBeInTheDocument();
    expect(within(map).getByText("Gate marker")).toBeInTheDocument();
    await user.click(within(map).getByText("Shop marker"));
    await user.click(screen.getByText("Drag Shop"));
    await waitFor(() => expect(api.move).toHaveBeenCalledWith("one", 14, 79));
    await user.clear(screen.getByLabelText("Description"));
    await user.type(screen.getByLabelText("Description"), "Updated");
    await user.click(screen.getByText("Save checkpoint"));
    await waitFor(() => expect(api.save).toHaveBeenCalledWith("building", "one", expect.objectContaining({ description: "Updated", latitude: 14, longitude: 79 })));
    await user.click(within(map).getByText("Gate marker"));
    await user.click(screen.getByText("Delete checkpoint"));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("two"));
    expect(within(map).queryByText("Gate marker")).not.toBeInTheDocument();
  });

  it("blocks editing on load failure and retries, then reviews reloaded data", async () => {
    api.list.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce([checkpoint]);
    const user = userEvent.setup();
    render(<ResidentMapEditor location={location} onClose={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
    expect(screen.queryByTestId("map")).not.toBeInTheDocument();
    await user.click(screen.getByText("Retry loading landmarks"));
    await screen.findByTestId("map");
    await user.click(screen.getByText("Review location"));
    expect(screen.getByText("Nearby landmarks: 1")).toBeInTheDocument();
    expect(screen.getByText("Blue")).toBeInTheDocument();
  });

  it("prevents repeated creates while a request is pending", async () => {
    let resolveSave!: (value: CheckpointResponse) => void;
    api.save.mockReturnValue(new Promise<CheckpointResponse>((resolve) => { resolveSave = resolve; }));
    const user = userEvent.setup();
    render(<ResidentMapEditor location={location} onClose={vi.fn()} />);
    await screen.findByTestId("map");
    await user.click(screen.getByText("Add checkpoint"));
    await user.click(screen.getByText("Tap map"));
    await user.type(screen.getByLabelText("Checkpoint name"), "Shop");
    await user.dblClick(screen.getByText("Save checkpoint"));
    expect(api.save).toHaveBeenCalledTimes(1);
    resolveSave(checkpoint);
    await screen.findByText("Landmark saved.");
  });

  it("keeps coordinates after a failed save and allows retry", async () => {
    api.coordinates.mockRejectedValueOnce(new Error("offline"));
    const user = userEvent.setup();
    render(<ResidentMapEditor location={location} onClose={vi.fn()} />);
    await screen.findByTestId("map");
    await user.click(screen.getByText("Tap map"));
    await user.click(screen.getByText("Review location"));
    await user.click(screen.getByText("Save changes"));
    expect(await screen.findByRole("alert")).toHaveTextContent("offline");
    expect(screen.getByText("Building: 13.000000, 78.000000")).toBeInTheDocument();
    await user.click(screen.getByText("Save changes"));
    await screen.findByText("Changes saved.");
    expect(api.coordinates).toHaveBeenCalledTimes(2);
  });

  it("reviews the saved photo and custom relationship and returns to editing", async () => {
    api.list.mockResolvedValue([{ ...checkpoint, relationship: "other", relationship_note: "Across the lane", photo_url: "/api/landmark-images/photo" }]);
    const user = userEvent.setup();
    render(<ResidentMapEditor location={location} onClose={vi.fn()} />);
    await screen.findByTestId("map");
    await user.click(screen.getByText("Review location"));
    expect(screen.getByText("Other: Across the lane")).toBeInTheDocument();
    expect(screen.getByAltText("Shop photograph")).toHaveAttribute("src", "http://localhost:8000/api/landmark-images/photo");
    await user.click(screen.getByText("Return to editing"));
    expect(screen.getByText("Add checkpoint")).toBeInTheDocument();
  });

  it("creates checkpoint drafts only on a map click, supports cancellation and saves a new location", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    api.save.mockImplementation(async (_building: string, _id: string | null, values: { name: string; latitude: number; longitude: number }, id: string) => ({
      ...checkpoint, ...values, id,
    }));
    render(<ResidentMapEditor newLocation={{ name: "Home", landmark_description: "", notes: "Blue gate", initialPosition: null }} onClose={vi.fn()} onSaved={onSaved} />);
    const map = screen.getByTestId("map");
    await user.click(screen.getByText("Review location"));
    expect(screen.getByRole("alert")).toHaveTextContent("Place the building marker");
    await user.click(screen.getByText("Tap map"));
    await user.click(screen.getByText("Add checkpoint"));
    expect(screen.getByText("Tap the map to place this landmark.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Checkpoint name")).not.toBeInTheDocument();
    await user.click(within(map).getByText("Tap map"));
    expect(screen.getByLabelText("Checkpoint name")).toBeInTheDocument();
    await user.click(screen.getByText("Cancel draft"));
    expect(screen.queryByLabelText("Checkpoint name")).not.toBeInTheDocument();
    for (const name of ["Shop", "Temple"]) {
      await user.click(screen.getByText("Add checkpoint"));
      await user.click(within(map).getByText("Tap map"));
      await user.type(screen.getByLabelText("Checkpoint name"), name);
      await user.click(screen.getByText("Save checkpoint"));
    }
    expect(api.save).not.toHaveBeenCalled();
    expect(api.create).not.toHaveBeenCalled();
    expect(within(map).getByText("Shop marker unsaved")).toBeInTheDocument();
    expect(within(map).getByText("Temple marker unsaved")).toBeInTheDocument();
    await user.click(screen.getByText("Review location"));
    expect(screen.getByText("Nearby landmarks: 2")).toBeInTheDocument();
    await user.click(screen.getByText("Save location"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.create.mock.calls[0][0]).toMatchObject({ name: "Home", latitude: 13, longitude: 78, entrance_latitude: null });
  });

  it("retries a lost create response with the same location and checkpoint IDs", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    api.create.mockRejectedValueOnce(new LocationApiError("offline", true));
    api.save.mockRejectedValueOnce(new LocationApiError("offline", true));
    render(<ResidentMapEditor newLocation={{ name: "Home", landmark_description: "", notes: "", initialPosition: { latitude: 12, longitude: 77 } }} onClose={vi.fn()} onSaved={onSaved} />);
    await user.click(screen.getByText("Add checkpoint"));
    await user.click(screen.getByText("Tap map"));
    await user.type(screen.getByLabelText("Checkpoint name"), "Shop");
    await user.click(screen.getByText("Save checkpoint"));
    await user.click(screen.getByText("Review location"));
    await user.click(screen.getByText("Save location"));
    expect(await screen.findByRole("alert")).toHaveTextContent("offline");
    expect(api.create).toHaveBeenCalledTimes(1);
    await user.click(screen.getByText("Save location"));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("alert")).toHaveTextContent("offline");
    await user.click(screen.getByText("Save location"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(api.create).toHaveBeenCalledTimes(2);
    expect(api.create.mock.calls[0][0]).toEqual(api.create.mock.calls[1][0]);
    expect(api.save.mock.calls[0][3]).toBe(api.save.mock.calls[1][3]);
  });

  it("prevents repeated location submissions while the first is pending", async () => {
    let resolve!: (value: LocationResponse) => void;
    api.create.mockReturnValue(new Promise<LocationResponse>((done) => { resolve = done; }));
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<ResidentMapEditor newLocation={{ name: "Home", landmark_description: "", notes: "", initialPosition: { latitude: 12, longitude: 77 } }} onClose={vi.fn()} onSaved={onSaved} />);
    await user.click(screen.getByText("Review location"));
    await user.dblClick(screen.getByText("Save location"));
    expect(api.create).toHaveBeenCalledTimes(1);
    resolve(location);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });
});
