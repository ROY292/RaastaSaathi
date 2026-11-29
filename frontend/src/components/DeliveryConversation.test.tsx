import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { useSpeechPlayback, type VoiceLanguage } from "../hooks/useSpeechPlayback";
import { useNearbyLandmarks } from "../tracking/useNearbyLandmarks";
import type { FixRecord } from "../tracking/trackerTypes";
import type { DeliveryOrder } from "../types/order";
import type { RoadRoute } from "../services/roadRouting";
import { DeliveryConversation } from "./DeliveryConversation";

const checkpoint = { id: "one", building_id: "building", name: "Shop", description: "Blue sign",
  latitude: 28.61, longitude: 77.2, relationship: "near_building" as const, relationship_note: null,
  photo_path: null, photo_url: null, created_at: "", updated_at: "" };
const order: DeliveryOrder = { id: "delivery", code: "CODE", status: "in_progress", created_at: "", updated_at: "",
  location: { id: "building", name: "Home", landmark_description: "Opposite a school", notes: null,
    latitude: 28.61, longitude: 77.2, entrance_latitude: null, entrance_longitude: null, created_at: "" },
  checkpoints: [checkpoint] };

class MockRecognition {
  static instances: MockRecognition[] = [];
  lang = ""; continuous = false; interimResults = false; maxAlternatives = 0;
  onstart: ((event: Event) => void) | null = null;
  onend: ((event: Event) => void) | null = null;
  onresult: ((event: SpeechRecognitionEvent) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null = null;
  onspeechend: ((event: Event) => void) | null = null;
  stop = vi.fn();
  constructor() { MockRecognition.instances.push(this); }
  start() { this.onstart?.(new Event("start")); }
  abort = vi.fn();
}
class MockUtterance {
  lang = ""; onend: (() => void) | null = null; onerror: (() => void) | null = null;
  constructor(public text: string) {}
}
const speak = vi.fn<(utterance: MockUtterance) => void>();
function Harness({ fix = null, delivery = order, route = null, routeUpdatedAt = null }: { fix?: FixRecord | null; delivery?: DeliveryOrder; route?: RoadRoute | null; routeUpdatedAt?: number | null }) {
  const [language, setLanguage] = useState<VoiceLanguage>("en-IN");
  const playback = useSpeechPlayback();
  useNearbyLandmarks(delivery.id, delivery.status === "in_progress", fix, "tracking", delivery.checkpoints, language, playback.speak);
  return <DeliveryConversation order={delivery} fix={fix} trackingStatus="tracking" route={route} routeUpdatedAt={routeUpdatedAt}
    language={language} onLanguageChange={setLanguage} playback={playback} />;
}
function result(instance: MockRecognition, transcript: string) {
  instance.onresult?.({ resultIndex: 0, results: [[{ transcript, confidence: 1 }]] } as unknown as SpeechRecognitionEvent);
}

beforeEach(() => {
  sessionStorage.clear();
  speak.mockReset();
  MockRecognition.instances = [];
  vi.stubGlobal("SpeechRecognition", MockRecognition);
  vi.stubGlobal("webkitSpeechRecognition", undefined);
  vi.stubGlobal("SpeechSynthesisUtterance", MockUtterance);
  vi.stubGlobal("speechSynthesis", { speak, cancel: vi.fn() });
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("push-to-talk conversation", () => {
  it("starts one microphone session, finishes it on tap and speaks the recognized answer", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Tap to speak" }));
    const instance = MockRecognition.instances[0];
    expect(instance.lang).toBe("en-IN");
    fireEvent.click(screen.getByRole("button", { name: "Listening — tap to finish" }));
    expect(instance.stop).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Processing…" })).toBeDisabled();
    expect(MockRecognition.instances).toHaveLength(1);
    act(() => result(instance, "What is my destination?"));
    const history = screen.getByRole("region", { name: "Conversation history" });
    expect(within(history).getAllByRole("listitem")[0]).toHaveTextContent("You: What is my destination?");
    expect(within(history).getAllByRole("listitem")[1]).toHaveTextContent("RaastaSaathi: Destination: Home");
    expect(speak).not.toHaveBeenCalled();
    act(() => { instance.onend?.(new Event("end")); });
    expect(speak.mock.calls[0][0]).toMatchObject({ lang: "en-IN", text: expect.stringContaining("Destination: Home") });
    expect(screen.getByRole("button", { name: "Speaking…" })).toBeDisabled();
    act(() => { speak.mock.calls[0][0].onend?.(); });
    fireEvent.click(screen.getByRole("button", { name: "Tap to speak" }));
    expect(MockRecognition.instances).toHaveLength(2);
  });

  it("reports permission errors and supports retry without fabricating a transcript", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Tap to speak" }));
    act(() => MockRecognition.instances[0].onerror?.({ error: "not-allowed", message: "" } as SpeechRecognitionErrorEvent));
    expect(screen.getByText(/Microphone permission was denied/)).toBeInTheDocument();
    expect(speak).not.toHaveBeenCalled();
    act(() => { MockRecognition.instances[0].onend?.(new Event("end")); });
    fireEvent.click(screen.getByRole("button", { name: "Tap to retry" }));
    expect(MockRecognition.instances).toHaveLength(2);
  });

  it("uses Hindi recognition and repeats the spoken response", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("Voice language"), { target: { value: "hi-IN" } });
    fireEvent.click(screen.getByRole("button", { name: "Tap to speak" }));
    expect(MockRecognition.instances[0].lang).toBe("hi-IN");
    act(() => result(MockRecognition.instances[0], "मंजिल कहाँ है"));
    act(() => { MockRecognition.instances[0].onend?.(new Event("end")); });
    expect(speak.mock.calls[0][0]).toMatchObject({ lang: "hi-IN", text: expect.stringContaining("गंतव्य: Home") });
    act(() => { speak.mock.calls[0][0].onend?.(); });
    fireEvent.click(screen.getByRole("button", { name: "Repeat response" }));
    expect(speak.mock.calls[1][0].text).toBe(speak.mock.calls[0][0].text);
  });

  it("provides typed questions and text answers when recognition and speech are unavailable", () => {
    vi.stubGlobal("SpeechRecognition", undefined);
    vi.stubGlobal("speechSynthesis", undefined);
    render(<Harness />);
    expect(screen.getByRole("button", { name: "Microphone unavailable" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Where is the entrance?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(screen.getByText(/did not provide a separate entrance location/)).toBeInTheDocument();
    expect(screen.getByText(/Voice playback is unavailable/)).toBeInTheDocument();
  });

  it("queues nearby announcements while listening and prioritizes the answer", () => {
    const { rerender } = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Tap to speak" }));
    const fix: FixRecord = { seq: 1, type: "fix", latitude: 28.61, longitude: 77.2, accuracy: 5, timestamp: Date.now() };
    rerender(<Harness fix={fix} />);
    expect(speak).not.toHaveBeenCalled();
    act(() => result(MockRecognition.instances[0], "What is my destination?"));
    expect(speak).not.toHaveBeenCalled();
    act(() => { MockRecognition.instances[0].onend?.(new Event("end")); });
    expect(speak).toHaveBeenCalledOnce();
    expect(speak.mock.calls[0][0].text).toContain("Destination: Home");
    act(() => { speak.mock.calls[0][0].onend?.(); });
    expect(speak.mock.calls[1][0].text).toContain("Landmark reference: Shop");
    expect(screen.getByRole("button", { name: "Speaking…" })).toBeDisabled();
  });

  it("does not start listening during an automatic announcement", () => {
    const fix: FixRecord = { seq: 1, type: "fix", latitude: 28.61, longitude: 77.2, accuracy: 5, timestamp: Date.now() };
    render(<Harness fix={fix} />);
    expect(speak).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Speaking…" })).toBeDisabled();
    expect(MockRecognition.instances).toHaveLength(0);
  });

  it("uses successive real fixes and route geometry for a conversational response", () => {
    const now = Date.now();
    const first: FixRecord = { seq: 1, type: "fix", latitude: 28.6101, longitude: 77.2, accuracy: 3, timestamp: now - 10_000 };
    const second: FixRecord = { ...first, seq: 2, latitude: 28.6104, timestamp: now, speed: 3, bearing: 0 };
    const delivery = { ...order, checkpoints: [], location: { ...order.location, latitude: 28.62 } };
    const route: RoadRoute = { coordinates: [[28.61, 77.2], [28.62, 77.2]], distance: 1100, duration: 300 };
    const { rerender } = render(<Harness fix={first} delivery={delivery} route={route} routeUpdatedAt={now} />);
    rerender(<Harness fix={second} delivery={delivery} route={route} routeUpdatedAt={now} />);
    fireEvent.click(screen.getByText("Type a question instead"));
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Am I moving towards the building?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(screen.getByText(/recent GPS movement appears to follow the mapped route/)).toBeInTheDocument();
    expect(speak.mock.calls[0][0].text).toContain("recent GPS movement");
  });

  it("prioritizes a typed response over an already queued landmark", () => {
    const fix: FixRecord = { seq: 1, type: "fix", latitude: 28.61, longitude: 77.2, accuracy: 5, timestamp: Date.now() };
    const extraOrder = { ...order, checkpoints: [checkpoint, { ...checkpoint, id: "two", name: "Temple" }] };
    function TwoLandmarks() {
      const playback = useSpeechPlayback();
      useNearbyLandmarks(extraOrder.id, true, fix, "tracking", extraOrder.checkpoints, "en-IN", playback.speak);
      return <DeliveryConversation order={extraOrder} fix={fix} trackingStatus="tracking" route={null}
        language="en-IN" onLanguageChange={() => undefined} playback={playback} />;
    }
    render(<TwoLandmarks />);
    expect(speak.mock.calls[0][0].text).toContain("Shop");
    fireEvent.click(screen.getByText("Type a question instead"));
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "What is my destination?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    act(() => { speak.mock.calls[0][0].onend?.(); });
    expect(speak.mock.calls[1][0].text).toContain("Destination: Home");
    act(() => { speak.mock.calls[1][0].onend?.(); });
    expect(speak.mock.calls[2][0].text).toContain("Temple");
  });

  it("limits a stalled recording and lets the partner retry", async () => {
    vi.useFakeTimers();
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Tap to speak" }));
    const instance = MockRecognition.instances[0];
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(instance.stop).toHaveBeenCalledOnce();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(instance.abort).toHaveBeenCalledOnce();
    expect(screen.getByText(/recognition timed out/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tap to retry" })).toBeEnabled();
    expect(speak).not.toHaveBeenCalled();
  });

  it("stops an active microphone when the delivery completes", () => {
    const { rerender } = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Tap to speak" }));
    const instance = MockRecognition.instances[0];
    rerender(<Harness delivery={{ ...order, status: "completed" }} />);
    expect(instance.stop).toHaveBeenCalledOnce();
    expect(speak).not.toHaveBeenCalled();
  });
});
