import { useCallback, useEffect, useRef, useState } from "react";
import { NativeVoice, isNativeVoice } from "../services/nativeVoice";

export type VoiceLanguage = "en-IN" | "hi-IN";
type SpeechContent = { text: string; language: VoiceLanguage };
type SpeechItem = SpeechContent & { kind: "announcement" | "response"; canPlay?: () => boolean; currentContent?: () => SpeechContent };
type ActiveSpeech = { item: SpeechItem; native: boolean; utterance?: SpeechSynthesisUtterance };
export type Speak = (text: string, language: VoiceLanguage, canPlay?: () => boolean, currentContent?: () => SpeechContent) => void;

export function useSpeechPlayback() {
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const mutedRef = useRef(false);
  const listening = useRef(false);
  const stopping = useRef(false);
  const queue = useRef<SpeechItem[]>([]);
  const active = useRef<ActiveSpeech | null>(null);
  const timeout = useRef<number | null>(null);
  const pumpRef = useRef<() => void>(() => {});

  const cancelActive = useCallback(() => {
    const current = active.current;
    if (!current) return;
    active.current = null;
    if (timeout.current !== null) window.clearTimeout(timeout.current);
    timeout.current = null;
    setIsSpeaking(false);
    if (current.native) {
      stopping.current = true;
      void NativeVoice.stopSpeaking().then(() => {
        stopping.current = false;
        pumpRef.current();
      }).catch(() => {
        stopping.current = false;
        queue.current = [];
        setError("Voice playback could not be stopped. Check your device's audio settings.");
      });
    } else {
      if (current.utterance) {
        current.utterance.onend = null;
        current.utterance.onerror = null;
      }
      try { window.speechSynthesis?.cancel(); }
      catch { setError("Voice playback could not be stopped. Check your device's audio settings."); }
    }
  }, []);

  const clear = useCallback(() => {
    queue.current = [];
    cancelActive();
  }, [cancelActive]);

  const pump = useCallback(function playNext() {
    if (mutedRef.current || listening.current || stopping.current || active.current || queue.current.length === 0) return;
    const native = isNativeVoice();
    if (!native && (typeof window.speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance === "undefined")) {
      queue.current = [];
      setError("Voice playback is unavailable in this browser. Read the announcement text instead.");
      return;
    }
    let item = queue.current.shift();
    while (item && item.canPlay && !item.canPlay()) item = queue.current.shift();
    if (!item) return;
    const current: ActiveSpeech = { item, native };
    const finish = (message?: string) => {
      if (active.current !== current) return;
      if (timeout.current !== null) window.clearTimeout(timeout.current);
      timeout.current = null;
      active.current = null;
      setIsSpeaking(false);
      if (message) setError(message);
      playNext();
    };
    try {
      const content = item.currentContent?.() ?? item;
      active.current = current;
      setIsSpeaking(true);
      if (native) {
        void NativeVoice.speak({ text: content.text, language: content.language }).then(() => finish()).catch((caught: unknown) => {
          finish(caught instanceof Error && caught.message ? caught.message : "Voice playback failed. Read the response instead.");
        });
      } else {
        const utterance = new SpeechSynthesisUtterance(content.text);
        utterance.lang = content.language;
        current.utterance = utterance;
        utterance.onend = () => finish();
        utterance.onerror = () => finish("Voice playback failed. Read the announcement text instead.");
        window.speechSynthesis.speak(utterance);
      }
      if (active.current === current) {
        timeout.current = window.setTimeout(() => {
          if (active.current !== current) return;
          cancelActive();
          setError("Voice playback timed out. Read the announcement text instead.");
          if (!native) playNext();
        }, Math.min(120_000, Math.max(20_000, content.text.length * 180 + 5000)));
      }
    } catch {
      finish("Voice playback failed. Read the announcement text instead.");
    }
  }, [cancelActive]);
  pumpRef.current = pump;

  const speak = useCallback<Speak>((text, language, canPlay, currentContent) => {
    if (mutedRef.current) return;
    setError(null);
    queue.current.push({ text, language, kind: "announcement", canPlay, currentContent });
    pump();
  }, [pump]);

  const speakResponse = useCallback((text: string, language: VoiceLanguage) => {
    if (mutedRef.current) return;
    setError(null);
    queue.current = queue.current.filter((item) => item.kind !== "response");
    queue.current.unshift({ text, language, kind: "response" });
    if (active.current?.item.kind === "response") cancelActive();
    pump();
  }, [cancelActive, pump]);

  const tryBeginListening = useCallback(() => {
    if (active.current || stopping.current || listening.current) return false;
    listening.current = true;
    setIsListening(true);
    return true;
  }, []);

  const endListening = useCallback(() => {
    if (!listening.current) return;
    listening.current = false;
    setIsListening(false);
    pump();
  }, [pump]);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    if (next) clear();
  }, [clear]);

  useEffect(() => () => clear(), [clear]);
  return { speak, speakResponse, muted, toggleMute, error, clear, isSpeaking, isListening, tryBeginListening, endListening };
}
