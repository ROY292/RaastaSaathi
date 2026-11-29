import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { useSpeechPlayback, type VoiceLanguage } from "../hooks/useSpeechPlayback";
import { useNearbyLandmarks } from "../tracking/useNearbyLandmarks";
import type { FixRecord } from "../tracking/trackerTypes";
import type { CheckpointResponse } from "../types/checkpoint";
import { NearbyLandmarkGuidance } from "./NearbyLandmarkGuidance";

const checkpoint: CheckpointResponse = {
  id: "one", building_id: "building", name: "Chai Venue", description: "Blue sign",
  latitude: 28.6139, longitude: 77.209, relationship: "near_entrance", relationship_note: null,
  photo_path: null, photo_url: null, created_at: "", updated_at: "",
};
const second = { ...checkpoint, id: "two", name: "Temple", description: null, relationship: "other" as const };
const defaultCheckpoints = [checkpoint];
const makeFix = (): FixRecord => ({ seq: 1, type: "fix", latitude: checkpoint.latitude, longitude: checkpoint.longitude, accuracy: 5, timestamp: Date.now() });

class MockUtterance {
  lang = "";
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}
const speak = vi.fn<(utterance: MockUtterance) => void>();
const cancel = vi.fn();

function Harness({ fix, deliveryId = "delivery-one", checkpoints = defaultCheckpoints }: {
  fix: FixRecord | null; deliveryId?: string; checkpoints?: CheckpointResponse[];
}) {
  const [language, setLanguage] = useState<VoiceLanguage>("en-IN");
  const playback = useSpeechPlayback();
  const guidance = useNearbyLandmarks(deliveryId, true, fix, "tracking", checkpoints, language, playback.speak);
  return <>
    <select aria-label="Test language" value={language} onChange={(event) => setLanguage(event.target.value === "hi-IN" ? "hi-IN" : "en-IN")}>
      <option value="en-IN">English</option><option value="hi-IN">Hindi</option>
    </select>
    <NearbyLandmarkGuidance guidance={guidance} language={language} muted={playback.muted}
      onToggleMute={playback.toggleMute} onSpeak={playback.speak} speechError={playback.error} />
  </>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01"));
  sessionStorage.clear();
  speak.mockReset();
  cancel.mockReset();
  vi.stubGlobal("SpeechSynthesisUtterance", MockUtterance);
  vi.stubGlobal("speechSynthesis", { speak, cancel });
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("nearby landmark guidance", () => {
  it("announces independently, serializes speech, and does not repeat after GPS jitter", () => {
    const fix = makeFix();
    const references = [checkpoint, second];
    const { rerender } = render(<Harness fix={fix} checkpoints={references} />);
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak.mock.calls[0][0]).toMatchObject({ lang: "en-IN", text: expect.stringContaining("Chai Venue") });
    expect(screen.getByText(/Latest announcement:.*Temple/)).toBeInTheDocument();
    act(() => { speak.mock.calls[0][0].onend?.(); });
    expect(speak).toHaveBeenCalledTimes(2);
    expect(speak.mock.calls[1][0].text).toBe("Landmark reference: Temple.");
    rerender(<Harness fix={{ ...fix, latitude: fix.latitude + 0.001, timestamp: fix.timestamp + 1000 }} checkpoints={references} />);
    rerender(<Harness fix={{ ...fix, timestamp: fix.timestamp + 2000 }} checkpoints={references} />);
    expect(speak).toHaveBeenCalledTimes(2);
  });

  it("continues text detection while muted and repeats in the selected language after unmuting", () => {
    const { rerender } = render(<Harness fix={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Mute guidance" }));
    fireEvent.change(screen.getByLabelText("Test language"), { target: { value: "hi-IN" } });
    rerender(<Harness fix={makeFix()} />);
    expect(speak).not.toHaveBeenCalled();
    expect(screen.getByText(/लैंडमार्क संदर्भ: Chai Venue/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Repeat latest announcement" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Unmute guidance" }));
    expect(speak).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Repeat latest announcement" }));
    expect(speak).toHaveBeenCalledOnce();
    expect(speak.mock.calls[0][0]).toMatchObject({ lang: "hi-IN", text: expect.stringContaining("प्रवेश द्वार के पास") });
  });

  it("drops queued speech when a newer fix moves away", () => {
    const fix = makeFix();
    const references = [checkpoint, second];
    const { rerender } = render(<Harness fix={fix} checkpoints={references} />);
    expect(speak).toHaveBeenCalledOnce();
    rerender(<Harness fix={{ ...fix, latitude: fix.latitude + 0.01, timestamp: fix.timestamp + 1000 }} checkpoints={references} />);
    act(() => { speak.mock.calls[0][0].onend?.(); });
    expect(speak).toHaveBeenCalledOnce();
    expect(screen.getByText(/Latest announcement:.*Temple/)).toBeInTheDocument();
  });

  it("uses the current language when queued speech begins", () => {
    render(<Harness fix={makeFix()} checkpoints={[checkpoint, second]} />);
    fireEvent.change(screen.getByLabelText("Test language"), { target: { value: "hi-IN" } });
    act(() => { speak.mock.calls[0][0].onend?.(); });
    expect(speak.mock.calls[1][0]).toMatchObject({ lang: "hi-IN", text: expect.stringContaining("लैंडमार्क संदर्भ: Temple") });
  });

  it("stops active speech and drops queued speech when muted", () => {
    render(<Harness fix={makeFix()} checkpoints={[checkpoint, second]} />);
    fireEvent.click(screen.getByRole("button", { name: "Mute guidance" }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(speak.mock.calls[0][0].onend).toBeNull();
    expect(speak).toHaveBeenCalledOnce();
  });

  it("keeps session deduplication through remount and resets for a different delivery", () => {
    const fix = makeFix();
    const { unmount } = render(<Harness fix={fix} />);
    expect(speak).toHaveBeenCalledOnce();
    unmount();
    const { rerender } = render(<Harness fix={fix} />);
    expect(speak).toHaveBeenCalledOnce();
    rerender(<Harness fix={fix} deliveryId="delivery-two" />);
    expect(speak).toHaveBeenCalledTimes(2);
  });

  it("warns when saved session state cannot be restored", () => {
    sessionStorage.setItem("raastasaathi.nearby-landmarks.v1", "invalid");
    render(<Harness fix={makeFix()} />);
    expect(screen.getByText(/session state could not be restored or saved/i)).toBeInTheDocument();
    expect(screen.getByText(/Latest announcement:.*Chai Venue/)).toBeInTheDocument();
  });

  it("shows stale and unavailable GPS without speaking", () => {
    const fix = makeFix();
    const { rerender } = render(<Harness fix={null} />);
    expect(screen.getByText(/Proximity: waiting/)).toBeInTheDocument();
    rerender(<Harness fix={{ ...fix, accuracy: 119 }} />);
    expect(screen.getByText(/accuracy is insufficient/)).toBeInTheDocument();
    rerender(<Harness fix={{ ...fix, timestamp: Date.now() - 15_001 }} />);
    expect(screen.getByText(/too old/)).toBeInTheDocument();
    expect(speak).not.toHaveBeenCalled();
    rerender(<Harness fix={fix} checkpoints={[]} />);
    expect(screen.getByText(/No optional checkpoints/)).toBeInTheDocument();
  });

  it("expires a fix even when no new GPS update arrives", async () => {
    render(<Harness fix={makeFix()} />);
    expect(screen.getByText(/Proximity: announced/)).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(screen.getByText(/too old/)).toBeInTheDocument();
    expect(speak).toHaveBeenCalledOnce();
  });

  it("ignores an older but still fresh fix after a newer position", () => {
    const fix = makeFix();
    const { rerender } = render(<Harness fix={{ ...fix, latitude: fix.latitude + 0.01 }} />);
    rerender(<Harness fix={{ ...fix, timestamp: fix.timestamp - 1000 }} />);
    expect(screen.getByText(/older GPS fix was ignored/)).toBeInTheDocument();
    expect(speak).not.toHaveBeenCalled();
  });

  it("reports a speech error and continues with another eligible announcement", () => {
    render(<Harness fix={makeFix()} checkpoints={[checkpoint, second]} />);
    act(() => { speak.mock.calls[0][0].onerror?.(); });
    expect(screen.getByText(/Voice playback failed/)).toBeInTheDocument();
    expect(speak).toHaveBeenCalledTimes(2);
  });

  it("recovers when speech playback never finishes", async () => {
    render(<Harness fix={makeFix()} checkpoints={[checkpoint, second]} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.getByText(/Voice playback timed out/)).toBeInTheDocument();
    expect(cancel).toHaveBeenCalledOnce();
    expect(speak).toHaveBeenCalledOnce();
  });

  it("deduplicates duplicate checkpoint IDs in a response", () => {
    render(<Harness fix={makeFix()} checkpoints={[checkpoint, checkpoint]} />);
    expect(speak).toHaveBeenCalledOnce();
    act(() => { speak.mock.calls[0][0].onend?.(); });
    expect(speak).toHaveBeenCalledOnce();
  });

  it("retains announcement text when speech is unavailable or fails", () => {
    vi.stubGlobal("speechSynthesis", undefined);
    const { unmount } = render(<Harness fix={makeFix()} />);
    const region = screen.getByRole("region", { name: "Nearby landmark guidance" });
    expect(within(region).getByText(/Latest announcement:.*Chai Venue/)).toBeInTheDocument();
    expect(within(region).getByText(/Voice playback is unavailable/)).toBeInTheDocument();
    unmount();
    sessionStorage.clear();
    vi.stubGlobal("speechSynthesis", { speak: () => { throw new Error("failed"); }, cancel });
    render(<Harness fix={makeFix()} />);
    expect(screen.getByText(/Voice playback failed/)).toBeInTheDocument();
    expect(screen.getByText(/Latest announcement:.*Chai Venue/)).toBeInTheDocument();
  });
});
