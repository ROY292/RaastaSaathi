import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useState } from "react";
import type { DeliveryOrder } from "../types/order";
import { useSpeechPlayback, type VoiceLanguage } from "../hooks/useSpeechPlayback";
import { useSpeechRecognition } from "../hooks/useSpeechRecognition";
import { DeliveryConversation } from "./DeliveryConversation";

const native = vi.hoisted(() => ({
  available: vi.fn(), listen: vi.fn(), finish: vi.fn(), cancel: vi.fn(),
  speak: vi.fn(), stop: vi.fn(), addListener: vi.fn(),
}));
vi.mock("../services/nativeVoice", () => ({
  isNativeVoice: () => true,
  NativeVoice: {
    isRecognitionAvailable: native.available, listen: native.listen,
    finishRecognition: native.finish, cancelRecognition: native.cancel,
    speak: native.speak, stopSpeaking: native.stop, addListener: native.addListener,
  },
}));

const order: DeliveryOrder = {
  id: "delivery", code: "CODE", status: "in_progress", created_at: "", updated_at: "",
  location: { id: "building", name: "Home", landmark_description: "Blue gate", notes: null,
    latitude: 28.61, longitude: 77.2, entrance_latitude: null, entrance_longitude: null, created_at: "" },
  checkpoints: [],
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function Harness() {
  const [language, setLanguage] = useState<VoiceLanguage>("en-IN");
  const playback = useSpeechPlayback();
  return <DeliveryConversation order={order} fix={null} trackingStatus="stopped" route={null}
    language={language} onLanguageChange={setLanguage} playback={playback} />;
}

beforeEach(() => {
  vi.resetAllMocks();
  native.available.mockResolvedValue({ available: true });
  native.addListener.mockResolvedValue({ remove: vi.fn().mockResolvedValue(undefined) });
  native.finish.mockResolvedValue(undefined);
  native.cancel.mockResolvedValue(undefined);
  native.stop.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("uses native recognition and speaks the real Hindi response without browser speech", async () => {
  const recognition = deferred<{ transcript: string }>();
  const speech = deferred<void>();
  native.listen.mockReturnValue(recognition.promise);
  native.speak.mockReturnValue(speech.promise);
  vi.stubGlobal("speechSynthesis", undefined);
  vi.stubGlobal("SpeechRecognition", undefined);
  render(<Harness />);
  fireEvent.change(screen.getByLabelText("Voice language"), { target: { value: "hi-IN" } });
  fireEvent.click(screen.getByRole("button", { name: "Tap to speak" }));
  expect(native.listen).toHaveBeenCalledWith({ language: "hi-IN", sessionId: 1 });
  fireEvent.click(screen.getByRole("button", { name: "Listening — tap to finish" }));
  expect(native.finish).toHaveBeenCalledOnce();
  expect(native.listen).toHaveBeenCalledOnce();
  await act(async () => recognition.resolve({ transcript: "मंजिल कहाँ है?" }));
  expect(screen.getByText(/गंतव्य: Home/)).toBeInTheDocument();
  expect(native.speak).toHaveBeenCalledWith({ language: "hi-IN", text: expect.stringContaining("गंतव्य: Home") });
  expect(screen.getByRole("button", { name: "Speaking…" })).toBeDisabled();
  await act(async () => speech.resolve());
  expect(screen.getByRole("button", { name: "Tap to speak" })).toBeEnabled();
});

it("reports native recognition errors, permits retry and cancels on unmount", async () => {
  const first = deferred<{ transcript: string }>();
  const second = deferred<{ transcript: string }>();
  native.listen.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const { unmount } = render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Tap to speak" }));
  await act(async () => first.reject(new Error("Microphone permission was denied. Type your question.")));
  expect(screen.getByText(/Microphone permission was denied/)).toBeInTheDocument();
  expect(native.speak).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Tap to retry" }));
  expect(native.listen).toHaveBeenCalledTimes(2);
  unmount();
  expect(native.cancel).toHaveBeenCalledOnce();
  await act(async () => second.resolve({ transcript: "late result" }));
  expect(native.speak).not.toHaveBeenCalled();
});

it("cancels a listening turn without displaying a late transcript", async () => {
  const recognition = deferred<{ transcript: string }>();
  native.listen.mockReturnValue(recognition.promise);
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Tap to speak" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel listening" }));
  expect(native.cancel).toHaveBeenCalledOnce();
  await act(async () => recognition.resolve({ transcript: "late transcript" }));
  expect(screen.queryByText(/late transcript/)).not.toBeInTheDocument();
  expect(native.speak).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Tap to speak" })).toBeEnabled();
});

it("prevents duplicate native sessions and handles the processing event", async () => {
  let processing: ((event: { sessionId: number }) => void) | undefined;
  native.addListener.mockImplementation((_event, callback) => {
    processing = callback;
    return Promise.resolve({ remove: vi.fn().mockResolvedValue(undefined) });
  });
  native.listen.mockReturnValue(deferred<{ transcript: string }>().promise);
  const { result } = renderHook(() => useSpeechRecognition({ native: true, onTranscript: vi.fn() }));
  await waitFor(() => expect(processing).toBeDefined());
  act(() => { result.current.startRecognition("en-IN"); result.current.startRecognition("en-IN"); });
  expect(native.listen).toHaveBeenCalledOnce();
  act(() => processing?.({ sessionId: 1 }));
  expect(result.current.state).toBe("processing");
});

it("offers typed input when native recognition is unavailable", async () => {
  native.available.mockResolvedValue({ available: false });
  native.speak.mockResolvedValue(undefined);
  render(<Harness />);
  expect(await screen.findByRole("button", { name: "Microphone unavailable" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Question"), { target: { value: "What is my destination?" } });
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  expect(screen.getByText(/Destination: Home/)).toBeInTheDocument();
  expect(native.listen).not.toHaveBeenCalled();
});

it("surfaces native TTS initialization or language failures without losing the text", async () => {
  native.speak.mockRejectedValue(new Error("The selected language voice is unavailable."));
  render(<Harness />);
  fireEvent.click(screen.getByText("Type a question instead"));
  fireEvent.change(screen.getByLabelText("Question"), { target: { value: "What is my destination?" } });
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  expect(await screen.findByText(/selected language voice is unavailable/)).toBeInTheDocument();
  expect(screen.getByText(/Destination: Home/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Tap to speak" })).toBeEnabled();
});

it("cancels old native playback before speaking the newest response", async () => {
  const oldSpeech = deferred<void>();
  const newSpeech = deferred<void>();
  const stop = deferred<void>();
  native.speak.mockReturnValueOnce(oldSpeech.promise).mockReturnValueOnce(newSpeech.promise);
  native.stop.mockReturnValue(stop.promise);
  render(<Harness />);
  fireEvent.click(screen.getByText("Type a question instead"));
  fireEvent.change(screen.getByLabelText("Question"), { target: { value: "What is my destination?" } });
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Where is the entrance?" } });
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  expect(native.stop).toHaveBeenCalledOnce();
  expect(native.speak).toHaveBeenCalledOnce();
  await act(async () => stop.resolve());
  expect(native.speak).toHaveBeenCalledTimes(2);
  expect(native.speak.mock.calls[1][0].text).toContain("separate entrance");
  await act(async () => oldSpeech.resolve());
  expect(screen.getByRole("button", { name: "Speaking…" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Stop speaking" }));
  expect(native.stop).toHaveBeenCalledTimes(2);
  await act(async () => newSpeech.resolve());
});
