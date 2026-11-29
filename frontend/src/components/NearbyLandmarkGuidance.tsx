import type { VoiceLanguage } from "../hooks/useSpeechPlayback";
import { landmarkAnnouncement } from "../tracking/landmarkAnnouncement";
import type { useNearbyLandmarks } from "../tracking/useNearbyLandmarks";

type Props = {
  guidance: ReturnType<typeof useNearbyLandmarks>;
  language: VoiceLanguage;
  muted: boolean;
  onToggleMute: () => void;
  onSpeak: (text: string, language: VoiceLanguage) => void;
  speechError: string | null;
};

export function NearbyLandmarkGuidance({ guidance, language, muted, onToggleMute, onSpeak, speechError }: Props) {
  return <section className="landmark-guidance" aria-labelledby="nearby-landmark-title">
    <h3 id="nearby-landmark-title">Nearby landmark guidance</h3>
    <p>Checkpoints are optional references, not required stops or confirmations.</p>
    <p role="status">Proximity: {guidance.state}. {guidance.message}</p>
    <p>Latest announcement: {guidance.latest?.text ?? "None yet."}</p>
    {muted && <p>Voice is muted. Nearby references still appear as text.</p>}
    {guidance.storageWarning && <p className="message error" role="status">{guidance.storageWarning}</p>}
    {speechError && <p className="message error" role="status">{speechError}</p>}
    <div className="guidance-actions">
      <button type="button" className="secondary-button" onClick={onToggleMute}>{muted ? "Unmute guidance" : "Mute guidance"}</button>
      <button type="button" className="secondary-button" disabled={!guidance.latest || muted}
        onClick={() => { if (guidance.latest) onSpeak(landmarkAnnouncement(guidance.latest.checkpoint, language), language); }}>
        Repeat latest announcement
      </button>
    </div>
  </section>;
}
