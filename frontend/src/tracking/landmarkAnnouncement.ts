import type { VoiceLanguage } from "../hooks/useSpeechPlayback";
import type { CheckpointRelationship, CheckpointResponse } from "../types/checkpoint";

const relationships: Record<VoiceLanguage, Record<Exclude<CheckpointRelationship, "other">, string>> = {
  "en-IN": {
    near_building: "near the building",
    near_entrance: "near the entrance",
    before_entrance: "before the entrance",
    after_entrance: "after the entrance",
    opposite_building: "opposite the building",
  },
  "hi-IN": {
    near_building: "इमारत के पास",
    near_entrance: "प्रवेश द्वार के पास",
    before_entrance: "प्रवेश द्वार से पहले",
    after_entrance: "प्रवेश द्वार के बाद",
    opposite_building: "इमारत के सामने",
  },
};

export function landmarkRelationship(checkpoint: CheckpointResponse, language: VoiceLanguage): string | undefined {
  return checkpoint.relationship === "other"
    ? checkpoint.relationship_note?.trim()
    : relationships[language][checkpoint.relationship];
}

export function landmarkAnnouncement(checkpoint: CheckpointResponse, language: VoiceLanguage): string {
  const relationship = landmarkRelationship(checkpoint, language);
  const parts = [
    language === "hi-IN" ? `लैंडमार्क संदर्भ: ${checkpoint.name}` : `Landmark reference: ${checkpoint.name}`,
    checkpoint.description?.trim(),
    relationship ? `${language === "hi-IN" ? "निवासी के अनुसार" : "Resident's note"}: ${relationship}` : null,
  ];
  return parts.filter(Boolean).join(". ") + ".";
}
