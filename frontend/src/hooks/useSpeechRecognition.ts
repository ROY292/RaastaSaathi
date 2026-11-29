import { useCallback, useEffect, useRef, useState } from "react";
import { NativeVoice, isNativeVoice } from "../services/nativeVoice";

export type RecognitionState = "unsupported" | "idle" | "listening" | "processing" | "success" | "error";

type UseSpeechRecognitionOptions = { onTranscript: (transcript: string) => void; onSessionEnd?: () => void; native?: boolean };

type UseSpeechRecognitionResult = {
  state: RecognitionState;
  errorMessage: string | null;
  isSupported: boolean;
  startRecognition: (language: string) => void;
  finishRecognition: () => void;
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
export function useSpeechRecognition({ onTranscript, onSessionEnd, native = false }: UseSpeechRecognitionOptions): UseSpeechRecognitionResult {
  const nativeEnabled = native && isNativeVoice();
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const activeSessionRef = useRef<number | null>(null);
  const nextSessionRef = useRef(0);
  const isMountedRef = useRef(true);
  const onTranscriptRef = useRef(onTranscript);
  const onSessionEndRef = useRef(onSessionEnd);
  const finishRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<number | null>(null);
  const [state, setState] = useState<RecognitionState>(() => nativeEnabled || getRecognitionConstructor() ? "idle" : "unsupported");
  const availableRef = useRef(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => { onTranscriptRef.current = onTranscript; }, [onTranscript]);
  useEffect(() => { onSessionEndRef.current = onSessionEnd; }, [onSessionEnd]);
  const updateState = useCallback((nextState: RecognitionState) => {
    if (isMountedRef.current) setState(nextState);
  }, []);

  const stopActiveRecognition = useCallback(() => {
    const recognition = recognitionRef.current;
    const nativeActive = nativeEnabled && activeSessionRef.current !== null;
    activeSessionRef.current = null;
    recognitionRef.current = null;
    finishRef.current = null;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    if (recognition) {
      detachListeners(recognition);
      try { recognition.stop(); } catch { /* Browser may have stopped the one-shot session already. */ }
      onSessionEndRef.current?.();
    } else if (nativeActive) {
      void NativeVoice.cancelRecognition().catch((error: unknown) => console.error("Could not cancel microphone session:", error));
      onSessionEndRef.current?.();
    }
  }, [nativeEnabled]);

  const stopRecognition = useCallback(() => {
    stopActiveRecognition();
    setErrorMessage(null);
    updateState(nativeEnabled ? (availableRef.current ? "idle" : "unsupported") : getRecognitionConstructor() ? "idle" : "unsupported");
  }, [nativeEnabled, stopActiveRecognition, updateState]);

  const finishRecognition = useCallback(() => { finishRef.current?.(); }, []);

  const startRecognition = useCallback((language: string) => {
    if (activeSessionRef.current !== null) return;
    if (nativeEnabled) {
      if (language !== "en-IN" && language !== "hi-IN") {
        setErrorMessage("The selected voice language is unavailable. Please choose English or Hindi.");
        updateState("error");
        onSessionEndRef.current?.();
        return;
      }
      const sessionId = ++nextSessionRef.current;
      activeSessionRef.current = sessionId;
      const isCurrent = () => activeSessionRef.current === sessionId;
      const complete = (next: RecognitionState, message: string | null = null) => {
        if (!isCurrent()) return;
        activeSessionRef.current = null;
        finishRef.current = null;
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = null;
        setErrorMessage(message);
        updateState(next);
        onSessionEndRef.current?.();
      };
      finishRef.current = () => {
        if (!isCurrent()) return;
        updateState("processing");
        void NativeVoice.finishRecognition().catch((error: unknown) => {
          complete("error", error instanceof Error ? error.message : "Speech recognition could not finish. Please try again or type instead.");
        });
      };
      setErrorMessage(null);
      updateState("listening");
      timerRef.current = window.setTimeout(() => {
        void NativeVoice.cancelRecognition().catch((error: unknown) => console.error("Could not cancel microphone session:", error));
        complete("error", "Speech recognition timed out. Please try again or type instead.");
      }, 40_000);
      void NativeVoice.listen({ language, sessionId }).then(({ transcript }) => {
        if (!isCurrent()) return;
        if (!transcript.trim()) {
          complete("error", "No speech was recognized. Please try again or type instead.");
          return;
        }
        updateState("processing");
        try { onTranscriptRef.current(transcript.trim()); }
        finally { complete("success"); }
      }).catch((error: unknown) => {
        const message = error instanceof Error && error.message ? error.message : "Speech recognition failed. Please try again or type instead.";
        complete("error", message);
      });
      return;
    }
    const RecognitionConstructor = getRecognitionConstructor();
    if (!RecognitionConstructor) {
      setErrorMessage("Speech recognition is not supported in this browser. Please type the description.");
      updateState("unsupported");
      onSessionEndRef.current?.();
      return;
    }

    let recognition: SpeechRecognition;
    try {
      recognition = new RecognitionConstructor();
    } catch {
      setErrorMessage("Microphone recording could not start. Please try again or type instead.");
      updateState("error");
      onSessionEndRef.current?.();
      return;
    }
    const sessionId = ++nextSessionRef.current;
    const isCurrent = () => activeSessionRef.current === sessionId;
    const complete = (nextState: RecognitionState, message: string | null = null) => {
      if (!isCurrent()) return;
      activeSessionRef.current = null;
      recognitionRef.current = null;
      finishRef.current = null;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      detachListeners(recognition);
      setErrorMessage(message);
      updateState(nextState);
      onSessionEndRef.current?.();
    };
    let finishing = false;
    let recognized = false;
    let pendingError: string | null = null;
    const armTimeout = () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        pendingError = "Speech recognition timed out. Please try again or type instead.";
        try { recognition.abort(); } catch { /* Report the timeout below. */ }
        complete("error", pendingError);
      }, 10_000);
    };
    const finish = () => {
      if (!isCurrent() || finishing) return;
      finishing = true;
      updateState("processing");
      armTimeout();
      try { recognition.stop(); }
      catch {
        pendingError = "Speech recognition could not finish. Please try again or type instead.";
        setErrorMessage(pendingError);
        updateState("error");
        try { recognition.abort(); } catch { complete("error", pendingError); }
      }
    };

    recognition.lang = language;
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognitionRef.current = recognition;
    activeSessionRef.current = sessionId;
    finishRef.current = finish;
    setErrorMessage(null);
    recognition.onstart = () => { if (isCurrent() && !finishing) updateState("listening"); };
    recognition.onspeechend = finish;
    recognition.onresult = (event) => {
      if (!isCurrent() || recognized || pendingError) return;
      const transcript = event.results[event.resultIndex]?.[0]?.transcript.trim();
      if (!transcript) {
        pendingError = "Speech recognition returned no text. Please try again or type instead.";
        finish();
        return;
      }
      recognized = true;
      updateState("processing");
      try { onTranscriptRef.current(transcript); }
      finally { finish(); }
    };
    recognition.onerror = (event) => {
      if (!isCurrent() || pendingError) return;
      pendingError = messageForRecognitionError(event.error);
      setErrorMessage(pendingError);
      updateState("error");
      if (!finishing) {
        finishing = true;
        armTimeout();
        try { recognition.abort(); }
        catch { complete("error", pendingError); }
      }
    };
    recognition.onend = () => {
      if (pendingError) complete("error", pendingError);
      else if (recognized) complete("success");
      else complete("error", "No speech was recognized. Please try again or type instead.");
    };

    try {
      updateState("listening");
      recognition.start();
      if (isCurrent() && !finishing) timerRef.current = window.setTimeout(finish, 30_000);
    } catch {
      complete("error", "Microphone recording could not start. Please try again or type the description.");
    }
  }, [nativeEnabled, updateState]);

  useEffect(() => {
    isMountedRef.current = true;
    let removeListener: (() => void) | undefined;
    if (nativeEnabled) {
      void NativeVoice.isRecognitionAvailable().then(({ available }) => {
        availableRef.current = available;
        if (isMountedRef.current && !available && activeSessionRef.current === null) updateState("unsupported");
      }).catch(() => {
        availableRef.current = false;
        if (isMountedRef.current) {
          setErrorMessage("Speech recognition is unavailable on this phone. Type your question instead.");
          updateState("unsupported");
        }
      });
      void NativeVoice.addListener("recognitionProcessing", ({ sessionId }) => {
        if (activeSessionRef.current === sessionId) updateState("processing");
      }).then((handle) => {
        if (isMountedRef.current) removeListener = () => { void handle.remove(); };
        else void handle.remove();
      }).catch((error: unknown) => console.error("Could not listen for speech recognition status:", error));
    }
    return () => {
      isMountedRef.current = false;
      removeListener?.();
      stopActiveRecognition();
    };
  }, [nativeEnabled, stopActiveRecognition, updateState]);

  return { state, errorMessage, isSupported: state !== "unsupported", startRecognition, finishRecognition, stopRecognition, resetRecognition: stopRecognition };
}
