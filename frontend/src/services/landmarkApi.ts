import { API_BASE_URL, LocationApiError } from "./locationApi";
import type { LandmarkResponse } from "../types/landmark";

async function getLandmarks(path: string): Promise<LandmarkResponse[]> {
  let response: Response;
  try { response = await fetch(`${API_BASE_URL}${path}`); }
  catch { throw new LocationApiError("We could not load landmark photos. Please check that RaastaSaathi is running."); }
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { detail?: string };
    throw new LocationApiError(body.detail ?? "Landmark photos could not be loaded.");
  }
  return response.json() as Promise<LandmarkResponse[]>;
}

export function getLocationLandmarks(locationId: string): Promise<LandmarkResponse[]> {
  return getLandmarks(`/locations/${encodeURIComponent(locationId)}/landmarks`);
}

export function getOrderLandmarks(code: string): Promise<LandmarkResponse[]> {
  return getLandmarks(`/orders/${encodeURIComponent(code)}/landmarks`);
}

export async function createLandmark(
  locationId: string,
  values: { name: string; description: string; relationshipToBuilding: string; photo: File | null },
): Promise<LandmarkResponse> {
  const body = new FormData();
  body.append("name", values.name);
  body.append("description", values.description);
  body.append("relationship_to_building", values.relationshipToBuilding);
  if (values.photo) body.append("photo", values.photo);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/locations/${encodeURIComponent(locationId)}/landmarks`, { method: "POST", body });
  } catch {
    throw new LocationApiError("We could not upload the landmark photograph. Please check your connection.");
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { detail?: string };
    throw new LocationApiError(payload.detail ?? "The landmark photograph could not be saved.");
  }
  return response.json() as Promise<LandmarkResponse>;
}

export function landmarkImageUrl(storageKey: string): string {
  return `${API_BASE_URL.replace(/\/api$/, "")}/api/landmark-images/${encodeURIComponent(storageKey)}`;
}
