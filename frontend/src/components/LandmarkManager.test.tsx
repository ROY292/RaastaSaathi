import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LandmarkList, LandmarkManager } from "./LandmarkManager";

const landmark = {
  id: "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c", location_id: "0f9cd0de-4ddf-49ba-882f-7c6afdd9860c",
  name: "Ram Medical", description: "Blue signboard", relationship_to_building: "Opposite Tower B",
  storage_key: "safe-photo.png", content_type: "image/png", file_size: 120, created_at: "2026-11-28T00:00:00Z", updated_at: "2026-11-28T00:00:00Z",
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Landmark photos", () => {
  it("displays saved landmark photos", () => {
    render(<LandmarkList landmarks={[landmark]} />);
    expect(screen.getByText("Ram Medical")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Photo of Ram Medical" })).toHaveAttribute("src", expect.stringContaining("safe-photo.png"));
  });

  it("uploads a selected photo and displays the newly saved landmark", async () => {
    vi.stubGlobal("URL", { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, json: async () => landmark });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<LandmarkManager locationId={landmark.location_id} />);
    await screen.findByText(/No landmark photos added yet/i);
    await user.type(screen.getByLabelText("Landmark name"), "Ram Medical");
    await user.type(screen.getByLabelText(/^Description/), "Blue signboard");
    await user.upload(screen.getByLabelText(/^Photograph/), new File(["photo"], "ram.png", { type: "image/png" }));
    expect(screen.getByRole("img", { name: "Selected landmark preview" })).toBeInTheDocument();
    fireEvent.submit(screen.getByRole("button", { name: "Save landmark photo" }).closest("form")!);
    expect(await screen.findByText("Landmark photograph saved.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].method).toBe("POST");
    expect(fetchMock.mock.calls[1][1].body).toBeInstanceOf(FormData);
    expect(screen.getByText("Ram Medical")).toBeInTheDocument();
  });
});
