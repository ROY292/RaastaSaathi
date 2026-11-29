import { ChangeEvent, forwardRef, useImperativeHandle, useRef, useState } from "react";

import {
  type RecognitionState,
  useSpeechRecognition,
} from "../hooks/useSpeechRecognition";

type VoiceRecorderProps = {
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
};

export type VoiceRecorderHandle = {
  stopRecording: () => void;
  reset: () => void;
};

const languageOptions = [
  { value: "en-IN", label: "English (India)" },
  { value: "hi-IN", label: "Hindi (India)" },
  { value: "kn-IN", label: "Kannada (India)" },
];

const statusText: Record<RecognitionState, string> = {
  unsupported: "Voice input is unavailable in this browser. You can type your description below.",
  idle: "Tap the microphone and describe the location, then review the text before saving.",
  listening: "Listening… describe the building, landmarks, and entrance.",
  processing: "Processing your speech…",
  success: "Speech recognized. Please review and edit the description before saving.",
  error: "Voice input needs your attention. You can retry or type the description below.",
};

export const VoiceRecorder = forwardRef<VoiceRecorderHandle, VoiceRecorderProps>(function VoiceRecorder(
  { value, onChange, required = true },
  ref,
) {
  const [language, setLanguage] = useState("en-IN");
  const [preservedEditMessage, setPreservedEditMessage] = useState<string | null>(null);
  const editedDuringRecordingRef = useRef(false);
  const {
    state,
    errorMessage,
    isSupported,
    startRecognition,
    stopRecognition,
    resetRecognition,
  } = useSpeechRecognition({
    onTranscript: (transcript) => {
      if (editedDuringRecordingRef.current) {
        setPreservedEditMessage("Speech was recognized, but your typed edits were kept.");
        return;
      }
      onChange(transcript);
    },
  });

  const isRecording = state === "listening" || state === "processing";

  useImperativeHandle(
    ref,
    () => ({ stopRecording: stopRecognition, reset: resetRecognition }),
    [resetRecognition, stopRecognition],
  );

  function beginRecording() {
    if (isRecording) {
      return;
    }

    editedDuringRecordingRef.current = false;
    setPreservedEditMessage(null);
    startRecognition(language);
  }

  function handleTextChange(event: ChangeEvent<HTMLTextAreaElement>) {
    if (isRecording) {
      editedDuringRecordingRef.current = true;
    }
    onChange(event.target.value);
  }

  return (
    <fieldset className="voice-recorder">
      <legend>Landmark description{!required && " (optional)"}</legend>

      <label>
        Recognition language
        <select
          value={language}
          onChange={(event) => setLanguage(event.target.value)}
          disabled={isRecording}
        >
          {languageOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <div className="voice-controls">
        <button
          className={`microphone-button ${state === "listening" ? "is-listening" : ""}`}
          type="button"
          onClick={beginRecording}
          disabled={!isSupported || isRecording}
          aria-label="Start voice recording for landmark description"
        >
          <span aria-hidden="true">🎙</span>
          {state === "listening" ? "Listening…" : "Record description"}
        </button>
        {isRecording && (
          <button
            className="secondary-button"
            type="button"
            onClick={stopRecognition}
            aria-label="Stop voice recording"
          >
            Stop recording
          </button>
        )}
      </div>

      <p className={`voice-status voice-status-${state}`} role="status" aria-live="polite">
        {errorMessage ?? preservedEditMessage ?? statusText[state]}
      </p>

      <label>
        Description to save
        <textarea
          value={value}
          onChange={handleTextChange}
          maxLength={1000}
          placeholder="e.g. Opposite Sharma Medical, behind the temple"
          rows={4}
          required={required}
          aria-describedby="voice-manual-note"
        />
      </label>
      <p id="voice-manual-note" className="manual-note">
        Voice recognition can vary by browser and device. You can always type or correct this description manually.
      </p>
    </fieldset>
  );
});
