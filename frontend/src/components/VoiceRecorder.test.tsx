import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { VoiceRecorder } from "./VoiceRecorder";

class MockSpeechRecognition {
  static latestInstance: MockSpeechRecognition | null = null;
  static instances: MockSpeechRecognition[] = [];
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 0;
  onstart: ((event: Event) => void) | null = null;
  onend: ((event: Event) => void) | null = null;
  onresult: ((event: SpeechRecognitionEvent) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null = null;
  onspeechend: ((event: Event) => void) | null = null;

  constructor() {
    MockSpeechRecognition.latestInstance = this;
    MockSpeechRecognition.instances.push(this);
  }

  start() {
    this.onstart?.(new Event("start"));
  }

  stop() {
    this.onend?.(new Event("end"));
  }

  abort() {}
}

function RecorderHarness() {
  const [value, setValue] = useState("");
  return <VoiceRecorder value={value} onChange={setValue} />;
}

function installMockRecognition() {
  Object.defineProperty(window, "SpeechRecognition", {
    configurable: true,
    value: MockSpeechRecognition,
  });
  Object.defineProperty(window, "webkitSpeechRecognition", {
    configurable: true,
    value: undefined,
  });
}

function emitTranscript(transcript: string) {
  const event = {
    resultIndex: 0,
    results: [[{ transcript, confidence: 1 }]],
  } as unknown as SpeechRecognitionEvent;
  MockSpeechRecognition.latestInstance?.onresult?.(event);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: undefined });
  Object.defineProperty(window, "webkitSpeechRecognition", { configurable: true, value: undefined });
  MockSpeechRecognition.instances = [];
  MockSpeechRecognition.latestInstance = null;
});

beforeEach(() => {
  cleanup();
});

describe("VoiceRecorder", () => {
  it("keeps manual entry usable when speech recognition is unsupported", () => {
    render(<RecorderHarness />);

    expect(screen.getByText(/Voice input is unavailable/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /start voice recording/i })).toBeDisabled();
    expect(screen.getByLabelText("Description to save")).toBeEnabled();
  });

  it("places a successful recognized transcript in the editable description", async () => {
    installMockRecognition();
    const user = userEvent.setup();
    render(<RecorderHarness />);

    await user.click(screen.getByRole("button", { name: /start voice recording/i }));
    act(() => emitTranscript("Behind Hanuman Mandir, blue gate."));

    expect(screen.getByLabelText("Description to save")).toHaveValue(
      "Behind Hanuman Mandir, blue gate.",
    );
    expect(screen.getByText(/Speech recognized/i)).toBeInTheDocument();
  });

  it("shows a clear microphone-permission error and preserves manual text", async () => {
    installMockRecognition();
    const user = userEvent.setup();
    render(<RecorderHarness />);

    const description = screen.getByLabelText("Description to save");
    await user.type(description, "Typed landmark");
    await user.click(screen.getByRole("button", { name: /start voice recording/i }));
    act(() => {
      MockSpeechRecognition.latestInstance?.onerror?.({
        error: "not-allowed",
        message: "",
      } as unknown as SpeechRecognitionErrorEvent);
    });

    expect(screen.getByText(/Microphone permission was denied/i)).toBeInTheDocument();
    expect(description).toHaveValue("Typed landmark");
  });

  it("allows the recognized transcript to be edited", async () => {
    installMockRecognition();
    const user = userEvent.setup();
    render(<RecorderHarness />);

    await user.click(screen.getByRole("button", { name: /start voice recording/i }));
    act(() => emitTranscript("Opposite Sharma Medical"));
    const description = screen.getByLabelText("Description to save");
    fireEvent.change(description, { target: { value: "Opposite Sharma Medical, blue gate" } });

    expect(description).toHaveValue("Opposite Sharma Medical, blue gate");
  });

  it("does not replace text typed while recognition is active", async () => {
    installMockRecognition();
    const user = userEvent.setup();
    render(<RecorderHarness />);

    await user.click(screen.getByRole("button", { name: /start voice recording/i }));
    await user.type(screen.getByLabelText("Description to save"), "Keep my typed description");
    act(() => emitTranscript("Late recognized transcript"));

    expect(screen.getByLabelText("Description to save")).toHaveValue("Keep my typed description");
    expect(screen.getByText(/your typed edits were kept/i)).toBeInTheDocument();
  });

  it("returns to idle immediately after Stop and ignores a late result", async () => {
    installMockRecognition();
    const user = userEvent.setup();
    render(<RecorderHarness />);

    await user.click(screen.getByRole("button", { name: /start voice recording/i }));
    const lateResultHandler = MockSpeechRecognition.latestInstance?.onresult;
    await user.click(screen.getByRole("button", { name: /stop voice recording/i }));
    act(() => {
      lateResultHandler?.({
        resultIndex: 0,
        results: [[{ transcript: "This must be ignored", confidence: 1 }]],
      } as unknown as SpeechRecognitionEvent);
    });

    expect(screen.getByText(/Tap the microphone/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Description to save")).toHaveValue("");
  });
});
