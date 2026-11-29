export type CheckpointRelationship =
  | "near_building"
  | "near_entrance"
  | "before_entrance"
  | "after_entrance"
  | "opposite_building"
  | "other";

/** An optional guidance hint near a building. Checkpoints are not stops and have no required order. */
export interface CheckpointResponse {
  id: string;
  building_id: string;
  name: string;
  description: string | null;
  latitude: number;
  longitude: number;
  relationship: CheckpointRelationship;
  relationship_note: string | null;
  photo_path: string | null;
  /** Relative to the API host, for example /api/landmark-images/<key>. */
  photo_url: string | null;
  created_at: string;
  updated_at: string;
}
