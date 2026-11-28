import { useCallback, useEffect, useState } from "react";

import { createLandmark, getLocationLandmarks, landmarkImageUrl } from "../services/landmarkApi";
import { LocationApiError } from "../services/locationApi";
import type { LandmarkResponse } from "../types/landmark";

type LandmarkListProps = { landmarks: LandmarkResponse[]; title?: string };

export function LandmarkList({ landmarks, title = "Landmarks" }: LandmarkListProps) {
  return (
    <section className="landmarks" aria-label={title}>
      <h4>{title}</h4>
      {landmarks.length === 0 ? <p className="landmark-empty">No landmark photos added yet.</p> : (
        <ul className="landmark-list">
          {landmarks.map((landmark) => (
            <li key={landmark.id} className="landmark-card">
              {landmark.storage_key ? <img src={landmarkImageUrl(landmark.storage_key)} alt={`Photo of ${landmark.name}`} /> : <div className="landmark-no-photo">No photo</div>}
              <div><h5>{landmark.name}</h5><p>{landmark.description}</p>{landmark.relationship_to_building && <p className="location-notes">{landmark.relationship_to_building}</p>}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function LandmarkManager({ locationId }: { locationId: string }) {
  const [landmarks, setLandmarks] = useState<LandmarkResponse[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [relationship, setRelationship] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try { setLandmarks(await getLocationLandmarks(locationId)); setError(null); }
    catch (caughtError) { setError(caughtError instanceof LocationApiError ? caughtError.message : "Landmarks could not be loaded."); }
    finally { setIsLoading(false); }
  }, [locationId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  function selectPhoto(file: File | null): void {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPhoto(file);
    setPreviewUrl(file ? URL.createObjectURL(file) : null);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setIsSaving(true); setError(null); setSuccess(null);
    try {
      const landmark = await createLandmark(locationId, { name, description, relationshipToBuilding: relationship, photo });
      setLandmarks((current) => [...current, landmark]);
      setName(""); setDescription(""); setRelationship(""); selectPhoto(null);
      setSuccess("Landmark photograph saved.");
    } catch (caughtError) {
      setError(caughtError instanceof LocationApiError ? caughtError.message : "The landmark could not be saved.");
    } finally { setIsSaving(false); }
  }

  return (
    <section className="landmark-manager" aria-label="Landmark photographs">
      <LandmarkList landmarks={landmarks} title="Landmark photos" />
      {isLoading && <p className="message loading" role="status">Loading landmark photos…</p>}
      <form className="landmark-form" onSubmit={(event) => void submit(event)}>
        <h4>Add a landmark photo</h4>
        <label>Landmark name<input value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} /></label>
        <label>Description <span className="optional">(optional)</span><textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} /></label>
        <label>Relationship to building <span className="optional">(optional)</span><input value={relationship} onChange={(event) => setRelationship(event.target.value)} maxLength={250} placeholder="For example: Opposite Tower B" /></label>
        <label>Photograph <span className="optional">(optional)</span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => selectPhoto(event.target.files?.[0] ?? null)} /></label>
        {previewUrl && <img className="landmark-preview" src={previewUrl} alt="Selected landmark preview" />}
        {error && <p className="message error" role="alert">{error}</p>}
        {success && <p className="message success" role="status">{success}</p>}
        <button type="submit" disabled={isSaving}>{isSaving ? "Uploading landmark…" : "Save landmark photo"}</button>
      </form>
    </section>
  );
}
