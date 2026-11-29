import type {
  ApiValidationError,
  CreateLocationRequest,
  LocationListResponse,
  LocationResponse,
  LocationCoordinates,
} from "../types/location";

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000/api";

export class LocationApiError extends Error {
  constructor(message: string, public readonly uncertain = false) {
    super(message);
    this.name = "LocationApiError";
  }
}

export async function updateLocationCoordinates(id: string, coordinates: LocationCoordinates): Promise<LocationResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/locations/${encodeURIComponent(id)}/coordinates`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(coordinates),
    });
  } catch {
    throw new LocationApiError("Could not save location coordinates. Please check your connection.");
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as ApiValidationError;
    throw new LocationApiError(getErrorMessage(payload));
  }
  return response.json() as Promise<LocationResponse>;
}

export async function uploadLocationPhoto(id: string, kind: "building" | "entrance", photo: File): Promise<LocationResponse> {
  const body = new FormData();
  body.append("photo", photo);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/locations/${encodeURIComponent(id)}/photos/${kind}`, { method: "PATCH", body });
  } catch {
    throw new LocationApiError("Could not save the photograph. Check your connection and try again.", true);
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as ApiValidationError;
    throw new LocationApiError(getErrorMessage(payload), response.status >= 500);
  }
  return response.json() as Promise<LocationResponse>;
}

function getErrorMessage(payload: ApiValidationError): string {
  if (Array.isArray(payload.detail)) {
    return payload.detail
      .map((error) => `${error.loc.at(-1)}: ${error.msg}`)
      .join(" ");
  }

  return typeof payload.detail === "string"
    ? payload.detail
    : "The location could not be saved.";
}

export async function createLocation(
  location: CreateLocationRequest,
): Promise<LocationResponse> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/locations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(location),
    });
  } catch {
    throw new LocationApiError(
      "We could not reach the server. Please check that RaastaSaathi is running.",
      true,
    );
  }

  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as ApiValidationError;
    throw new LocationApiError(getErrorMessage(payload), response.status >= 500);
  }

  return (await response.json()) as LocationResponse;
}

export async function getLocations(): Promise<LocationListResponse> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/locations`);
  } catch {
    throw new LocationApiError(
      "We could not load saved locations. Please check that RaastaSaathi is running.",
    );
  }

  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as ApiValidationError;
    throw new LocationApiError(getErrorMessage(payload));
  }

  return (await response.json()) as LocationListResponse;
}
