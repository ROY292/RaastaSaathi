import { useCallback, useEffect, useRef, useState } from "react";

export type RecognitionState = "unsupported" | "idle" | "listening" | "processing" | "success" | "error";

type UseSpeechRecognitionOptions = { onTranscript: (transcript: string) => void };

type UseSpeechRecognitionResult = {
  state: RecognitionState;
  errorMessage: string | null;
  isSupported: boolean;
  startRecognition: (language: string) => void;
  stopRecognition: () => void;
  resetRecognition: () => void;
};

function getRecognitionConstructor(): SpeechRecognitionConstructor | undefined {
  if (typeof window === "undefined") return undefined;
  return window.SpeechRecognition ?? window.webkitSpeechRecognition;
}

function messageForRecognitionError(error: string): string {
  const messages: Record<string, string> = {
    "not-allowed": "Microphone permission was denied. You can type the description instead.",
    "service-not-allowed": "Microphone permission was denied. You can type the description instead.",
    "audio-capture": "No microphone was found or it is unavailable. You can type the description instead.",
    "no-speech": "We did not hear any speech. Please try again or type the description.",
    network: "Speech recognition could not reach its service. Please try again or type the description.",
    aborted: "Recording was stopped before speech was recognized. You can try again or type the description.",
  };
  return messages[error] ?? "Speech recognition had a problem. Please try again or type the description.";
}

function detachListeners(recognition: SpeechRecognition): void {
  recognition.onstart = null;
  recognition.onspeechend = null;
  recognition.onresult = null;
  recognition.onerror = null;
  recognition.onend = null;
}

/** Browser recognition wrapper with one cancellable session at a time. */
export function useSpeechRecognition({ onTranscript }: UseSpeechRecognitionOptions): UseSpeechRecognitionResult {
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const activeSessionRef = useRef<number | null>(null);
  const nextSessionRef = useRef(0);
  const isMountedRef = useRef(true);
  const onTranscriptRef = useRef(onTranscript);
  const [state, setState] = useState<RecognitionState>(() => getRecognitionConstructor() ? "idle" : "unsupported");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => { onTranscriptRef.current = onTranscript; }, [onTranscript]);
  const updateState = useCallback((nextState: RecognitionState) => {
    if (isMountedRef.current) setState(nextState);
  }, []);

  const stopActiveRecognition = useCallback(() => {
    const recognition = recognitionRef.current;
    activeSessionRef.current = null;
    recognitionRef.current = null;
    if (recognition) {
      detachListeners(recognition);
      try { recognition.stop(); } catch { /* Browser may have stopped the one-shot session already. */ }
    }
  }, []);

  const stopRecognition = useCallback(() => {
    stopActiveRecognition();
    setErrorMessage(null);
    updateState(getRecognitionConstructor() ? "idle" : "unsupported");
  }, [stopActiveRecognition, updateState]);

  const startRecognition = useCallback((language: string) => {
    if (recognitionRef.current) return;
    const RecognitionConstructor = getRecognitionConstructor();
    if (!RecognitionConstructor) {
      setErrorMessage("Speech recognition is not supported in this browser. Please type the description.");
      updateState("unsupported");
      return;
    }

    const recognition = new RecognitionConstructor();
    const sessionId = ++nextSessionRef.current;
    const isCurrent = () => activeSessionRef.current === sessionId;
    const complete = (nextState: RecognitionState, message: string | null = null) => {
      if (!isCurrent()) return;
      activeSessionRef.current = null;
      recognitionRef.current = null;
      detachListeners(recognition);
      try { recognition.stop(); } catch { /* Recognition may already be stopped. */ }
      setErrorMessage(message);
      updateState(nextState);
    };

    recognition.lang = language;
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognitionRef.current = recognition;
    activeSessionRef.current = sessionId;
    setErrorMessage(null);
    recognition.onstart = () => { if (isCurrent()) updateState("listening"); };
    recognition.onspeechend = () => { if (isCurrent()) updateState("processing"); };
    recognition.onresult = (event) => {
      if (!isCurrent()) return;
      const transcript = event.results[event.resultIndex]?.[0]?.transcript.trim();
      if (!transcript) {
        complete("error", "Speech recognition returned no text. Please try again or type the description.");
        return;
      }
      onTranscriptRef.current(transcript);
      complete("success");
    };
    recognition.onerror = (event) => complete("error", messageForRecognitionError(event.error));
    recognition.onend = () => {
      if (isCurrent()) complete("error", "Recording ended unexpectedly. Please try again or type the description.");
    };

    try {
      updateState("listening");
      recognition.start();
    } catch {
      complete("error", "Microphone recording could not start. Please try again or type the description.");
    }
  }, [updateState]);

  useEffect(() => () => {
    isMountedRef.current = false;
    stopActiveRecognition();
  }, [stopActiveRecognition]);

  return { state, errorMessage, isSupported: state !== "unsupported", startRecognition, stopRecognition, resetRecognition: stopRecognition };
}
