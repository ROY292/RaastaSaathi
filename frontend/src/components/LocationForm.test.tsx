import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LocationForm } from "./LocationForm";

class FormMockSpeechRecognition {
  static latestInstance: FormMockSpeechRecognition | null = null;
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 0;
  onstart: ((event: Event) => void) | null = null;
  onend: ((event: Event) => void) | null = null;
  onresult: ((event: SpeechRecognitionEvent) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null = null;
  onspeechend: ((event: Event) => void) | null = null;
  stop = vi.fn();

  constructor() { FormMockSpeechRecognition.latestInstance = this; }
  start() { this.onstart?.(new Event("start")); }
  abort() {}
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  FormMockSpeechRecognition.latestInstance = null;
});

describe("LocationForm", () => {
  const createdLocation = {
    id: "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c", name: "Asha's Home", landmark_description: "Opposite Sharma Medical",
    notes: null, latitude: 28.6139, longitude: 77.209, entrance_latitude: null, entrance_longitude: null, created_at: "2026-11-28T00:00:00Z",
  };

  it("submits a manually entered landmark description through the existing API", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c",
        name: "Asha's Home",
        landmark_description: "Opposite Sharma Medical",
        notes: null,
        latitude: 28.6139,
        longitude: 77.209,
        created_at: "2026-11-28T00:00:00Z",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<LocationForm />);

    await user.type(screen.getByLabelText("Location name"), "Asha's Home");
    await user.type(screen.getByLabelText("Description to save"), "Opposite Sharma Medical");
    await user.type(screen.getByLabelText("Building latitude"), "28.6139");
    await user.type(screen.getByLabelText("Building longitude"), "77.209");
    await user.click(screen.getByRole("button", { name: "Save location" }));

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8000/api/locations",
      expect.objectContaining({ method: "POST" }),
    );
    expect(await screen.findByText(/Location saved successfully/i)).toBeInTheDocument();
  });

  it("stops an active recorder before a successful submission completes", async () => {
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: FormMockSpeechRecognition });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c", name: "Asha's Home", landmark_description: "Typed description",
        notes: null, latitude: 28.6139, longitude: 77.209, created_at: "2026-11-28T00:00:00Z",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<LocationForm />);

    await user.type(screen.getByLabelText("Location name"), "Asha's Home");
    await user.type(screen.getByLabelText("Description to save"), "Typed description");
    await user.type(screen.getByLabelText("Building latitude"), "28.6139");
    await user.type(screen.getByLabelText("Building longitude"), "77.209");
    await user.click(screen.getByRole("button", { name: /start voice recording/i }));
    await user.click(screen.getByRole("button", { name: "Save location" }));

    expect(FormMockSpeechRecognition.latestInstance?.stop).toHaveBeenCalled();
    expect(await screen.findByText(/Location saved successfully/i)).toBeInTheDocument();
    expect(screen.getByText(/Tap the microphone/i)).toBeInTheDocument();
  });

  it("creates a location and multiple optional-photo landmarks in one save", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => createdLocation })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "1", location_id: createdLocation.id, name: "Ram Medical" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "2", location_id: createdLocation.id, name: "Blue gate" }) });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<LocationForm />);
    await user.type(screen.getByLabelText("Location name"), "Asha's Home");
    await user.type(screen.getByLabelText("Description to save"), "Opposite Sharma Medical");
    await user.type(screen.getByLabelText("Building latitude"), "28.6139");
    await user.type(screen.getByLabelText("Building longitude"), "77.209");
    await user.type(screen.getByLabelText("Landmark name"), "Ram Medical");
    await user.click(screen.getByRole("button", { name: "Add landmark" }));
    await user.type(screen.getByLabelText("Landmark name"), "Blue gate");
    await user.click(screen.getByRole("button", { name: "Add landmark" }));
    expect(screen.getByText("Ram Medical")).toBeInTheDocument();
    expect(screen.getByText("Blue gate")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save location" }));
    expect(await screen.findByText("Location and 2 landmarks saved.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toContain(`/locations/${createdLocation.id}/landmarks`);
    expect((fetchMock.mock.calls[1][1].body as FormData).has("photo")).toBe(false);
  });

  it("keeps failed landmark drafts and retries without creating a second location", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => createdLocation })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ detail: "Photo service unavailable." }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "2", location_id: createdLocation.id, name: "Blue gate" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "1", location_id: createdLocation.id, name: "Ram Medical" }) });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<LocationForm />);
    await user.type(screen.getByLabelText("Location name"), "Asha's Home");
    await user.type(screen.getByLabelText("Description to save"), "Opposite Sharma Medical");
    await user.type(screen.getByLabelText("Building latitude"), "28.6139");
    await user.type(screen.getByLabelText("Building longitude"), "77.209");
    await user.type(screen.getByLabelText("Landmark name"), "Ram Medical");
    await user.click(screen.getByRole("button", { name: "Add landmark" }));
    await user.type(screen.getByLabelText("Landmark name"), "Blue gate");
    await user.click(screen.getByRole("button", { name: "Add landmark" }));
    await user.click(screen.getByRole("button", { name: "Save location" }));
    expect(await screen.findByText(/Location saved, but 1 landmark upload failed/i)).toBeInTheDocument();
    expect(screen.getByText("Ram Medical")).toBeInTheDocument();
    expect(screen.queryByText("Blue gate")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry failed landmark uploads" }));
    expect(await screen.findByText("Location and 1 landmark saved.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/locations")).length).toBe(1);
  });
});
