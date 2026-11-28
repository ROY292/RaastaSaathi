import type {
  ApiValidationError,
  CreateLocationRequest,
  LocationListResponse,
  LocationResponse,
} from "../types/location";

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000/api";

export class LocationApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocationApiError";
  }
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
    );
  }

  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as ApiValidationError;
    throw new LocationApiError(getErrorMessage(payload));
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
