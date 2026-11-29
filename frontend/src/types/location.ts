export interface CreateLocationRequest {
  id?: string;
  name: string;
  landmark_description: string;
  notes?: string;
  latitude: number;
  longitude: number;
  entrance_latitude?: number | null;
  entrance_longitude?: number | null;
}

export interface LocationResponse {
  id: string;
  name: string;
  landmark_description: string;
  notes: string | null;
  latitude: number;
  longitude: number;
  entrance_latitude: number | null;
  entrance_longitude: number | null;
  building_photo_url?: string | null;
  entrance_photo_url?: string | null;
  created_at: string;
  checkpoint_count?: number;
}

export interface NewLocationDetails {
  name: string;
  landmark_description: string;
  notes: string;
  initialPosition: { latitude: number; longitude: number } | null;
}

export type LocationListResponse = LocationResponse[];

export type LocationCoordinates = Pick<LocationResponse, "latitude" | "longitude" | "entrance_latitude" | "entrance_longitude">;

export interface ApiValidationError {
  detail?: Array<{ loc: Array<string | number>; msg: string }> | string;
}
