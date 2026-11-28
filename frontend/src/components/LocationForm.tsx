import { FormEvent, useRef, useState } from "react";

import { BuildingLocationMap } from "./BuildingLocationMap";
import { GpsLocationPanel } from "./GpsLocationPanel";
import { useGeolocation } from "../hooks/useGeolocation";
import { createLandmark } from "../services/landmarkApi";
import { LocationApiError, createLocation } from "../services/locationApi";
import type { CreateLocationRequest, LocationResponse } from "../types/location";
import { VoiceRecorder, type VoiceRecorderHandle } from "./VoiceRecorder";

type FormValues = { name: string; landmarkDescription: string; notes: string; latitude: string; longitude: string };
type LandmarkValues = { name: string; description: string; relationship: string };
type DraftLandmark = LandmarkValues & { id: string; photo: File | null; previewUrl: string | null };

const initialValues: FormValues = { name: "", landmarkDescription: "", notes: "", latitude: "", longitude: "" };
const initialLandmarkValues: LandmarkValues = { name: "", description: "", relationship: "" };
type LocationFormProps = { onLocationCreated?: () => void };
type BuildingPosition = { latitude: number; longitude: number };

function getValidBuildingPosition(values: FormValues): BuildingPosition | null {
  if (!values.latitude.trim() || !values.longitude.trim()) return null;
  const latitude = Number(values.latitude); const longitude = Number(values.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

export function LocationForm({ onLocationCreated }: LocationFormProps) {
  const [values, setValues] = useState<FormValues>(initialValues);
  const [draftValues, setDraftValues] = useState<LandmarkValues>(initialLandmarkValues);
  const [draftPhoto, setDraftPhoto] = useState<File | null>(null);
  const [draftPreviewUrl, setDraftPreviewUrl] = useState<string | null>(null);
  const [draftLandmarks, setDraftLandmarks] = useState<DraftLandmark[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [landmarkMessage, setLandmarkMessage] = useState<string | null>(null);
  const [savedLocation, setSavedLocation] = useState<LocationResponse | null>(null);
  const [hasSelectedBuildingLocation, setHasSelectedBuildingLocation] = useState(false);
  const voiceRecorderRef = useRef<VoiceRecorderHandle>(null);
  const geolocation = useGeolocation();
  const selectedBuildingPosition = hasSelectedBuildingLocation ? getValidBuildingPosition(values) : null;

  function updateValue(field: keyof FormValues, value: string): void {
    setValues((current) => {
      const nextValues = { ...current, [field]: value };
      if (field === "latitude" || field === "longitude") setHasSelectedBuildingLocation(getValidBuildingPosition(nextValues) !== null);
      return nextValues;
    });
  }

  function setBuildingCoordinates(latitude: number, longitude: number): void {
    setValues((current) => ({ ...current, latitude: latitude.toFixed(6), longitude: longitude.toFixed(6) }));
    setHasSelectedBuildingLocation(true);
  }

  function chooseDraftPhoto(file: File | null): void {
    if (draftPreviewUrl) URL.revokeObjectURL(draftPreviewUrl);
    setDraftPhoto(file);
    setDraftPreviewUrl(file ? URL.createObjectURL(file) : null);
  }

  function addDraftLandmark(): void {
    if (!draftValues.name.trim()) { setErrorMessage("Enter a name before adding a landmark."); return; }
    setErrorMessage(null);
    setDraftLandmarks((current) => [...current, {
      id: `${Date.now()}-${Math.random()}`,
      name: draftValues.name.trim(), description: draftValues.description.trim(), relationship: draftValues.relationship.trim(),
      photo: draftPhoto, previewUrl: draftPreviewUrl,
    }]);
    setDraftValues(initialLandmarkValues); setDraftPhoto(null); setDraftPreviewUrl(null);
  }

  function removeDraftLandmark(id: string): void {
    setDraftLandmarks((current) => {
      const removed = current.find((item) => item.id === id);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return current.filter((item) => item.id !== id);
    });
  }

  async function uploadDraftLandmarks(location: LocationResponse, drafts: DraftLandmark[]): Promise<boolean> {
    if (drafts.length === 0) return true;
    const results = await Promise.allSettled(drafts.map((draft) => createLandmark(location.id, {
      name: draft.name, description: draft.description, relationshipToBuilding: draft.relationship, photo: draft.photo,
    })));
    const failed = drafts.filter((_, index) => results[index].status === "rejected");
    drafts.filter((_, index) => results[index].status === "fulfilled").forEach((draft) => { if (draft.previewUrl) URL.revokeObjectURL(draft.previewUrl); });
    setDraftLandmarks(failed);
    if (failed.length > 0) {
      setErrorMessage(`Location saved, but ${failed.length} landmark upload${failed.length === 1 ? "" : "s"} failed. Retry without creating another location.`);
      setLandmarkMessage(null);
      return false;
    }
    setLandmarkMessage(drafts.length === 1 ? "Location and 1 landmark saved." : `Location and ${drafts.length} landmarks saved.`);
    return true;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setErrorMessage(null); setLandmarkMessage(null);

    if (savedLocation && draftLandmarks.length > 0) {
      setIsSaving(true);
      try { await uploadDraftLandmarks(savedLocation, draftLandmarks); }
      finally { setIsSaving(false); }
      return;
    }

    const buildingPosition = getValidBuildingPosition(values);
    if (!values.name.trim() || !values.landmarkDescription.trim()) { setErrorMessage("Please enter both a location name and landmark description."); return; }
    if (!hasSelectedBuildingLocation || !buildingPosition) { setErrorMessage("Select or confirm a valid building location before saving."); return; }

    const payload: CreateLocationRequest = { name: values.name, landmark_description: values.landmarkDescription, notes: values.notes || undefined, latitude: buildingPosition.latitude, longitude: buildingPosition.longitude };
    voiceRecorderRef.current?.stopRecording(); setIsSaving(true);
    try {
      const location = await createLocation(payload);
      setSavedLocation(location);
      setValues(initialValues); setHasSelectedBuildingLocation(false); voiceRecorderRef.current?.reset(); onLocationCreated?.();
      await uploadDraftLandmarks(location, draftLandmarks);
    } catch (error) {
      setErrorMessage(error instanceof LocationApiError ? error.message : "An unexpected error occurred while saving the location.");
    } finally { setIsSaving(false); }
  }

  const isRetryingLandmarks = savedLocation !== null && draftLandmarks.length > 0;

  return (
    <form className="location-form" onSubmit={(event) => void handleSubmit(event)} noValidate>
      <label>Location name<input value={values.name} onChange={(event) => updateValue("name", event.target.value)} maxLength={100} placeholder="e.g. Asha's home" required disabled={isRetryingLandmarks} /></label>
      <VoiceRecorder ref={voiceRecorderRef} value={values.landmarkDescription} onChange={(value) => updateValue("landmarkDescription", value)} />
      <label>Additional notes <span className="optional">(optional)</span><textarea value={values.notes} onChange={(event) => updateValue("notes", event.target.value)} maxLength={2000} placeholder="e.g. Blue gate, second floor" rows={3} disabled={isRetryingLandmarks} /></label>
      <div className="coordinate-grid">
        <label>Building latitude<input value={values.latitude} onChange={(event) => updateValue("latitude", event.target.value)} inputMode="decimal" placeholder="e.g. 28.6139" required disabled={isRetryingLandmarks} /></label>
        <label>Building longitude<input value={values.longitude} onChange={(event) => updateValue("longitude", event.target.value)} inputMode="decimal" placeholder="e.g. 77.2090" required disabled={isRetryingLandmarks} /></label>
      </div>
      {!hasSelectedBuildingLocation && !isRetryingLandmarks && <p className="message building-empty-state" role="status">No building location selected. Enter valid coordinates, use confirmed GPS, or tap the map to select one.</p>}
      {!isRetryingLandmarks && <><GpsLocationPanel status={geolocation.status} position={geolocation.position} errorMessage={geolocation.error?.message ?? null} isWatching={geolocation.isWatching} onRequestPosition={geolocation.requestCurrentPosition} onStartWatching={geolocation.startWatching} onStopWatching={geolocation.stopWatching} onUseAsBuilding={() => { if (geolocation.position) setBuildingCoordinates(geolocation.position.latitude, geolocation.position.longitude); }} />
      <BuildingLocationMap currentPosition={geolocation.position} buildingPosition={selectedBuildingPosition} onBuildingPositionChange={(position) => setBuildingCoordinates(position.latitude, position.longitude)} /></>}

      <section className="draft-landmarks" aria-labelledby="draft-landmarks-title">
        <h2 id="draft-landmarks-title">Landmarks for this location</h2><p>Add nearby landmarks now. A photograph is optional.</p>
        <label>Landmark name<input value={draftValues.name} onChange={(event) => setDraftValues((current) => ({ ...current, name: event.target.value }))} maxLength={120} disabled={isSaving} /></label>
        <label>Description <span className="optional">(optional)</span><textarea value={draftValues.description} onChange={(event) => setDraftValues((current) => ({ ...current, description: event.target.value }))} maxLength={1000} disabled={isSaving} /></label>
        <label>Relationship to building <span className="optional">(optional)</span><input value={draftValues.relationship} onChange={(event) => setDraftValues((current) => ({ ...current, relationship: event.target.value }))} maxLength={250} placeholder="For example: Opposite Tower B" disabled={isSaving} /></label>
        <label>Photograph <span className="optional">(optional)</span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => chooseDraftPhoto(event.target.files?.[0] ?? null)} disabled={isSaving} /></label>
        {draftPreviewUrl && <img className="landmark-preview" src={draftPreviewUrl} alt="Selected landmark preview" />}
        <button type="button" className="secondary-button" onClick={addDraftLandmark} disabled={isSaving}>Add landmark</button>
        {draftLandmarks.length > 0 && <ul className="draft-landmark-list">{draftLandmarks.map((draft) => <li key={draft.id}><div>{draft.previewUrl ? <img src={draft.previewUrl} alt={`Preview of ${draft.name}`} /> : <span className="landmark-no-photo">No photo</span>}<strong>{draft.name}</strong>{draft.description && <span>{draft.description}</span>}</div><button type="button" className="copy-button" onClick={() => removeDraftLandmark(draft.id)} disabled={isSaving}>Remove</button></li>)}</ul>}
      </section>
      {errorMessage && <p className="message error" role="alert">{errorMessage}</p>}
      {savedLocation && <section className="message success" aria-live="polite"><strong>Location saved successfully.</strong><span>Your location ID: <code>{savedLocation.id}</code></span>{landmarkMessage && <span>{landmarkMessage}</span>}</section>}
      <button type="submit" disabled={isSaving}>{isSaving ? (isRetryingLandmarks ? "Retrying landmarks…" : "Saving location and landmarks…") : isRetryingLandmarks ? "Retry failed landmark uploads" : "Save location"}</button>
    </form>
  );
}
