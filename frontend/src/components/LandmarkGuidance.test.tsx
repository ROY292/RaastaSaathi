import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckpointResponse } from "../types/checkpoint";
import { LandmarkGuidance } from "./LandmarkGuidance";
import { useSpeechPlayback } from "../hooks/useSpeechPlayback";

const location = {
  id: "building", name: "Asha's Home", landmark_description: "Behind the temple",
  notes: "Blue gate", latitude: 28.6139, longitude: 77.209, entrance_latitude: null, entrance_longitude: null, created_at: "",
};
const checkpoints: CheckpointResponse[] = [
  { id: "one", building_id: "building", name: "Ram Medical", description: "Blue signboard", latitude: 28.61, longitude: 77.2, relationship: "opposite_building", relationship_note: null, photo_path: null, photo_url: null, created_at: "", updated_at: "" },
  { id: "two", building_id: "building", name: "Temple", description: "Red entrance", latitude: 28.62, longitude: 77.21, relationship: "other", relationship_note: "Across the lane", photo_path: null, photo_url: null, created_at: "", updated_at: "" },
];

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Guidance({ checkpoints: references }: { checkpoints: CheckpointResponse[] | undefined }) {
  const playback = useSpeechPlayback();
  return <LandmarkGuidance location={location} checkpoints={references} language="en-IN"
    speak={playback.speak} muted={playback.muted}
    voiceBusy={playback.isSpeaking || playback.isListening} tryBeginListening={playback.tryBeginListening} endListening={playback.endListening} />;
}

describe("LandmarkGuidance", () => {
  it("uses the actual checkpoints and lets the partner select them without an enforced order", async () => {
    const user = userEvent.setup();
    render(<Guidance checkpoints={checkpoints} />);
    expect(screen.getByText("Ram Medical. Blue signboard. Opposite the building")).toBeInTheDocument();
    expect(screen.queryByText(/No additional checkpoints/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Choose a landmark"), "two");
    expect(screen.getByText("Temple. Red entrance. Other: Across the lane")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm landmark" }));
    expect(screen.getByText(/Confirmation is optional/)).toBeInTheDocument();
    expect(screen.getByLabelText("Choose a landmark")).toHaveValue("two");
  });

  it("uses the destination when there are no checkpoints or voice APIs", async () => {
    const user = userEvent.setup();
    render(<Guidance checkpoints={[]} />);
    expect(screen.getByText("No additional checkpoints were provided.")).toBeInTheDocument();
    expect(screen.getByText(/Asha's Home.*Behind the temple/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm landmark" })).not.toBeInTheDocument();
    expect(screen.getByText(/Voice input is unavailable/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Repeat instruction" }));
    expect(await screen.findByText(/Voice playback is unavailable/i)).toBeInTheDocument();
  });

  it("does not claim zero checkpoints when data is unavailable", () => {
    render(<Guidance checkpoints={undefined} />);
    expect(screen.getByText("Checkpoint information is unavailable.")).toBeInTheDocument();
  });
});
