export interface LandmarkResponse {
  id: string;
  location_id: string;
  name: string;
  description: string;
  relationship_to_building: string | null;
  storage_key: string | null;
  content_type: string | null;
  file_size: number | null;
  created_at: string;
  updated_at: string;
}
