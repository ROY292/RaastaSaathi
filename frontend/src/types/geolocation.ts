export type GeolocationStatus =
  | "idle"
  | "requesting"
  | "locating"
  | "located"
  | "permission-denied"
  | "position-unavailable"
  | "timeout"
  | "unsupported"
  | "error";

export type GeoPosition = {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
};

export type GeolocationError = {
  code: GeolocationPositionError["code"] | null;
  message: string;
};
