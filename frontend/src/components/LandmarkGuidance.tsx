import { useState } from "react";

import { useSpeechRecognition } from "../hooks/useSpeechRecognition";
import type { VoiceLanguage } from "../hooks/useSpeechPlayback";
import type { LocationResponse } from "../types/location";
import type { CheckpointResponse } from "../types/checkpoint";
import { checkpointRelationship } from "./checkpointDetails";
import { isNativeVoice } from "../services/nativeVoice";

type Props = {
  location: LocationResponse;
  checkpoints: CheckpointResponse[] | undefined;
  language: VoiceLanguage;
  speak: (text: string, language: VoiceLanguage) => void;
  muted: boolean;
  voiceBusy: boolean;
  tryBeginListening: () => boolean;
  endListening: () => void;
};

function isConfirmation(transcript: string): boolean {
  const normalized = transcript.toLocaleLowerCase();
  return ["confirm", "confirmed", "yes", "haan", "ha", "हाँ", "पुष्टि"].some((term) => normalized.includes(term));
}

export function LandmarkGuidance({ location, checkpoints, language, speak, muted, voiceBusy, tryBeginListening, endListening }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [voiceMessage, setVoiceMessage] = useState<string | null>(null);
  const selected = checkpoints?.find((checkpoint) => checkpoint.id === selectedId) ?? checkpoints?.[0];
  const displayedInstruction = selected
    ? [selected.name, selected.description, checkpointRelationship(selected)].filter(Boolean).join(". ")
    : [location.name, location.landmark_description, location.notes].filter(Boolean).join(". ");

  const recognition = useSpeechRecognition({
    onTranscript: (transcript) => {
      if (selected && isConfirmation(transcript)) setVoiceMessage("Landmark confirmed. Confirmation is optional.");
      else setVoiceMessage(`Heard “${transcript}”.`);
    },
    onSessionEnd: endListening,
    native: true,
  });

  function repeatInstruction(): void {
    if (muted) {
      setVoiceMessage("Voice guidance is muted. Unmute it to play this instruction.");
      return;
    }
    if (!isNativeVoice() && (typeof window.speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance === "undefined")) {
      setVoiceMessage("Voice playback is unavailable in this browser. Read the instruction above instead.");
      return;
    }
    speak(displayedInstruction, language);
    setVoiceMessage("Resident-provided information queued for playback.");
  }

  return (
    <section className="landmark-guidance" aria-labelledby="guidance-title">
      <p className="eyebrow">Landmark guide</p>
      <h3 id="guidance-title">Resident-provided guidance</h3>
      {checkpoints === undefined ? <p className="manual-note">Checkpoint information is unavailable.</p> :
        checkpoints.length === 0 ? <p className="manual-note">No additional checkpoints were provided.</p> :
        <label>Choose a landmark
          <select value={selected?.id ?? ""} onChange={(event) => { setSelectedId(event.target.value); setVoiceMessage(null); }}>
            {checkpoints.map((checkpoint) => <option key={checkpoint.id} value={checkpoint.id}>{checkpoint.name}</option>)}
          </select>
        </label>}
      <p className="guidance-instruction">{displayedInstruction}</p>
      <p className="manual-note">These are optional hints, not required stops or GPS navigation.</p>
      <div className="guidance-actions">
        <button type="button" className="secondary-button" onClick={repeatInstruction}>Repeat instruction</button>
        {selected && <button type="button" onClick={() => setVoiceMessage("Landmark confirmed. Confirmation is optional.")}>Confirm landmark</button>}
        {selected && recognition.isSupported && (
          <button type="button" className="secondary-button" onClick={() => { if (tryBeginListening()) recognition.startRecognition(language); }} disabled={voiceBusy}>
            {recognition.state === "listening" ? "Listening…" : "Voice confirm"}
          </button>
        )}
        {(recognition.state === "listening" || recognition.state === "processing") && <button type="button" className="secondary-button" onClick={recognition.stopRecognition}>Stop voice input</button>}
      </div>
      {recognition.state === "unsupported" && <p className="manual-note" role="status">Voice input is unavailable. Use the text and confirmation button instead.</p>}
      {(voiceMessage || recognition.errorMessage) && <p className="message loading" role="status">{recognition.errorMessage ?? voiceMessage}</p>}
    </section>
  );
}
