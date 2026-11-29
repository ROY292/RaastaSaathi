import { API_BASE_URL, LocationApiError } from "./locationApi";
import type { CheckpointRelationship, CheckpointResponse } from "../types/checkpoint";
import type { ApiValidationError } from "../types/location";

export type CheckpointValues = {
  name: string;
  description: string;
  latitude: number;
  longitude: number;
  relationship: CheckpointRelationship;
  relationship_note: string;
  photo: File | null;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, init);
  } catch {
    throw new LocationApiError("Could not reach the server. Check your connection and try again.", true);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as ApiValidationError;
    const message = Array.isArray(body.detail)
      ? body.detail.map((item) => `${item.loc.at(-1)}: ${item.msg}`).join(" ")
      : body.detail;
    throw new LocationApiError(message || "The checkpoint request failed.", response.status >= 500);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function listCheckpoints(buildingId: string): Promise<CheckpointResponse[]> {
  return request(`/buildings/${encodeURIComponent(buildingId)}/checkpoints`);
}

export function saveCheckpoint(buildingId: string, id: string | null, values: CheckpointValues, createId?: string): Promise<CheckpointResponse> {
  const body = new FormData();
  if (!id && createId) body.append("id", createId);
  body.append("name", values.name);
  body.append("description", values.description);
  body.append("latitude", String(values.latitude));
  body.append("longitude", String(values.longitude));
  body.append("relationship", values.relationship);
  body.append("relationship_note", values.relationship === "other" ? values.relationship_note : "");
  if (values.photo) body.append("photo", values.photo);
  return request(id ? `/checkpoints/${encodeURIComponent(id)}` : `/buildings/${encodeURIComponent(buildingId)}/checkpoints`, {
    method: id ? "PATCH" : "POST", body,
  });
}

export function deleteCheckpoint(id: string): Promise<void> {
  return request(`/checkpoints/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function moveCheckpoint(id: string, latitude: number, longitude: number): Promise<CheckpointResponse> {
  const body = new FormData();
  body.append("latitude", String(latitude));
  body.append("longitude", String(longitude));
  return request(`/checkpoints/${encodeURIComponent(id)}`, { method: "PATCH", body });
}

export function checkpointPhotoUrl(path: string): string {
  return `${API_BASE_URL.replace(/\/api\/?$/, "")}${path}`;
}
