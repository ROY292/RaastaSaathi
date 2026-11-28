export interface CreateLocationRequest {
  name: string;
  landmark_description: string;
  notes?: string;
  latitude: number;
  longitude: number;
  entrance_latitude?: number;
  entrance_longitude?: number;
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
  created_at: string;
}

export type LocationListResponse = LocationResponse[];

export interface ApiValidationError {
  detail?: Array<{ loc: Array<string | number>; msg: string }> | string;
}
