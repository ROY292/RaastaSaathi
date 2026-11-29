import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocationForm } from "./LocationForm";

class FormMockSpeechRecognition {
  static latestInstance: FormMockSpeechRecognition | null = null;
  lang = ""; continuous = false; interimResults = false; maxAlternatives = 0;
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
  delete window.SpeechRecognition;
  FormMockSpeechRecognition.latestInstance = null;
});

describe("location details", () => {
  it("passes typed details to the map without creating a location", async () => {
    const onOpenMap = vi.fn();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<LocationForm onOpenMap={onOpenMap} onCancel={vi.fn()} />);
    await user.type(screen.getByLabelText("Location name"), "Asha's home");
    await user.type(screen.getByLabelText("Address or additional notes (optional)"), "Blue gate");
    await user.type(screen.getByLabelText("Description to save"), "Near the shop");
    await user.click(screen.getByText("Open map editor"));
    expect(onOpenMap).toHaveBeenCalledWith({ name: "Asha's home", notes: "Blue gate", landmark_description: "Near the shop", initialPosition: null });
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("keeps English, Hindi and Kannada voice input and stops recording on continue", async () => {
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: FormMockSpeechRecognition });
    const onOpenMap = vi.fn();
    const user = userEvent.setup();
    render(<LocationForm onOpenMap={onOpenMap} onCancel={vi.fn()} />);
    expect(screen.getByRole("option", { name: "English (India)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Hindi (India)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Kannada (India)" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Location name"), "Home");
    await user.click(screen.getByRole("button", { name: /start voice recording/i }));
    await user.click(screen.getByText("Open map editor"));
    expect(FormMockSpeechRecognition.latestInstance?.stop).toHaveBeenCalled();
    expect(onOpenMap).toHaveBeenCalled();
  });
});
