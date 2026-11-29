import type { CheckpointRelationship, CheckpointResponse } from "../types/checkpoint";

const labels: Record<CheckpointRelationship, string> = {
  near_building: "Near the building",
  near_entrance: "Near the entrance",
  before_entrance: "Before the entrance",
  after_entrance: "After the entrance",
  opposite_building: "Opposite the building",
  other: "Other",
};

export function checkpointRelationship(checkpoint: CheckpointResponse): string {
  const label = labels[checkpoint.relationship];
  return checkpoint.relationship === "other" && checkpoint.relationship_note
    ? `${label}: ${checkpoint.relationship_note}` : label;
}
