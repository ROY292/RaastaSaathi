import { useEffect, useRef, useState } from "react";
import { useSpeechRecognition } from "../hooks/useSpeechRecognition";
import type { useSpeechPlayback, VoiceLanguage } from "../hooks/useSpeechPlayback";
import { answerDeliveryQuestion } from "../services/deliveryConversation";
import type { RoadRoute } from "../services/roadRouting";
import type { DeliveryOrder } from "../types/order";
import type { FixRecord, TrackingStatus } from "../tracking/trackerTypes";

type Props = {
  order: DeliveryOrder;
  fix: FixRecord | null;
  trackingStatus: TrackingStatus;
  route: RoadRoute | null;
  routeUpdatedAt?: number | null;
  routeFailed?: boolean;
  language: VoiceLanguage;
  onLanguageChange: (language: VoiceLanguage) => void;
  playback: ReturnType<typeof useSpeechPlayback>;
};
type Message = { role: "partner" | "assistant"; text: string };

export function DeliveryConversation({ order, fix, trackingStatus, route, routeUpdatedAt = null, routeFailed = false, language, onLanguageChange, playback }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [typed, setTyped] = useState("");
  const lastResponse = useRef<string | null>(null);
  const recentFixes = useRef<FixRecord[]>([]);
  const historyRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (historyRef.current) historyRef.current.scrollTop = historyRef.current.scrollHeight;
  }, [messages]);
  useEffect(() => {
    if (trackingStatus !== "tracking") {
      recentFixes.current = [];
      return;
    }
    if (!fix || !Number.isFinite(fix.timestamp)) return;
    const previous = recentFixes.current;
    if (previous.length && fix.timestamp <= previous[previous.length - 1].timestamp) return;
    recentFixes.current = [...previous.filter((item) => fix.timestamp - item.timestamp <= 60_000), fix].slice(-30);
  }, [fix, trackingStatus]);

  function answer(question: string) {
    const text = question.trim();
    if (!text) return;
    const response = answerDeliveryQuestion(text, {
      location: order.location, checkpoints: order.checkpoints, fix, trackingStatus, route, routeUpdatedAt, routeFailed, recentFixes: recentFixes.current,
      previousResponse: lastResponse.current, now: Date.now(),
    }, language);
    lastResponse.current = response;
    setMessages((previous) => [...previous, { role: "partner" as const, text }, { role: "assistant" as const, text: response }].slice(-8));
    playback.speakResponse(response, language);
  }

  const recognition = useSpeechRecognition({ onTranscript: answer, onSessionEnd: playback.endListening, native: true });
  useEffect(() => {
    if (order.status === "completed") recognition.stopRecognition();
  }, [order.status, recognition.stopRecognition]);
  const state = recognition.state === "listening" ? "listening"
    : recognition.state === "processing" ? "processing"
      : playback.isSpeaking ? "speaking"
        : !recognition.isSupported ? "unavailable"
          : recognition.state === "error" ? "error" : "idle";
  const labels = {
    idle: "Tap to speak",
    listening: "Listening — tap to finish",
    processing: "Processing…",
    speaking: "Speaking…",
    unavailable: "Microphone unavailable",
    error: "Tap to retry",
  };
  const micDisabled = !recognition.isSupported || state === "processing" || playback.isSpeaking
    || (playback.isListening && recognition.state !== "listening");

  function microphone() {
    if (recognition.state === "listening") {
      recognition.finishRecognition();
    } else if (playback.tryBeginListening()) {
      recognition.startRecognition(language);
    }
  }

  return <section className="delivery-conversation" aria-labelledby="conversation-title">
    <h3 id="conversation-title">Talk to RaastaSaathi</h3>
    <label>Voice language
      <select value={language} disabled={playback.isListening}
        onChange={(event) => onLanguageChange(event.target.value === "hi-IN" ? "hi-IN" : "en-IN")}>
        <option value="en-IN">English (India)</option>
        <option value="hi-IN">Hindi (India)</option>
      </select>
    </label>
    <button type="button" className={`conversation-microphone ${state === "listening" ? "is-listening" : ""}`}
      data-state={state} onClick={microphone} disabled={micDisabled} aria-label={labels[state]}>
      <span aria-hidden="true">🎙</span> {labels[state]}
    </button>
    <p role="status" aria-live="polite">
      {recognition.errorMessage ?? (state === "unavailable" ? "Voice input is unavailable. Type your question below." : labels[state])}
    </p>
    {(recognition.state === "listening" || recognition.state === "processing") &&
      <button type="button" className="secondary-button" onClick={recognition.stopRecognition}>Cancel listening</button>}
    {playback.error && <p className="message error" role="status">{playback.error}</p>}
    {playback.muted && <p>Voice is muted. Answers will appear as text.</p>}
    {playback.isSpeaking && <button type="button" className="secondary-button" onClick={playback.clear}>Stop speaking</button>}
    <section aria-label="Conversation history" aria-live="polite">
      {messages.length === 0 ? <p>Ask about the destination, entrance, landmarks or GPS.</p> : <ol className="conversation-history" ref={historyRef}>
        {messages.map((message, index) => <li className={`conversation-${message.role}`} key={index}><strong>{message.role === "partner" ? "You" : "RaastaSaathi"}:</strong> {message.text}</li>)}
      </ol>}
    </section>
    <button type="button" className="secondary-button" disabled={!lastResponse.current || playback.muted}
      onClick={() => { if (lastResponse.current) playback.speakResponse(lastResponse.current, language); }}>Repeat response</button>
    <details open={!recognition.isSupported}>
      <summary>Type a question instead</summary>
      <form onSubmit={(event) => { event.preventDefault(); answer(typed); setTyped(""); }}>
        <label>Question
          <input value={typed} onChange={(event) => setTyped(event.target.value)} maxLength={500}
            disabled={playback.isListening} placeholder="Ask about this delivery" />
        </label>
        <button type="submit" disabled={!typed.trim() || playback.isListening}>Ask</button>
      </form>
    </details>
  </section>;
}
