import { useEffect, useRef, useState } from "react";

import { deleteCheckpoint, listCheckpoints, moveCheckpoint, saveCheckpoint, checkpointPhotoUrl, type CheckpointValues } from "../services/checkpointApi";
import { newIdentifier } from "../services/identifiers";
import { LocationApiError, createLocation, updateLocationCoordinates, uploadLocationPhoto } from "../services/locationApi";
import type { CheckpointRelationship, CheckpointResponse } from "../types/checkpoint";
import type { CreateLocationRequest, LocationCoordinates, LocationResponse, NewLocationDetails } from "../types/location";
import { ResidentEditorMap, type EditorMarker, type Point } from "./ResidentEditorMap";

type Draft = Omit<CheckpointValues, "latitude" | "longitude"> & {
  key: string;
  id: string | null;
  point: Point;
  photoUrl: string | null;
  preview: string | null;
  dirty: boolean;
  ready: boolean;
};
type PhotoKind = "building" | "entrance";
type PhotoDraft = { file: File; preview: string };

const relationships: { value: CheckpointRelationship; label: string }[] = [
  { value: "near_building", label: "Near the building" },
  { value: "near_entrance", label: "Near the entrance" },
  { value: "before_entrance", label: "Before the entrance" },
  { value: "after_entrance", label: "After the entrance" },
  { value: "opposite_building", label: "Opposite the building" },
  { value: "other", label: "Other" },
];

function fromResponse(checkpoint: CheckpointResponse): Draft {
  return {
    key: checkpoint.id, id: checkpoint.id, name: checkpoint.name, description: checkpoint.description ?? "",
    point: { latitude: checkpoint.latitude, longitude: checkpoint.longitude }, relationship: checkpoint.relationship,
    relationship_note: checkpoint.relationship_note ?? "", photo: null,
    photoUrl: checkpoint.photo_url ? checkpointPhotoUrl(checkpoint.photo_url) : null, preview: null, dirty: false, ready: true,
  };
}

function coordinates(location: LocationResponse): LocationCoordinates {
  return { latitude: location.latitude, longitude: location.longitude, entrance_latitude: location.entrance_latitude, entrance_longitude: location.entrance_longitude };
}

function pointText(point: Point | null): string {
  return point ? `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}` : "Not placed";
}

function valuesFor(draft: Draft): CheckpointValues {
  return { name: draft.name, description: draft.description, latitude: draft.point.latitude, longitude: draft.point.longitude, relationship: draft.relationship, relationship_note: draft.relationship_note, photo: draft.photo };
}

type Props = { location: LocationResponse; newLocation?: never; onClose: () => void; onSaved?: (location: LocationResponse) => void }
  | { location?: never; newLocation: NewLocationDetails; onClose: () => void; onSaved: (location: LocationResponse) => void };

export function ResidentMapEditor(props: Props) {
  const { location, newLocation, onClose, onSaved } = props;
  const isNew = newLocation !== undefined;
  const [building, setBuilding] = useState<Point | null>(() => location ? { latitude: location.latitude, longitude: location.longitude } : newLocation?.initialPosition ?? null);
  const [entrance, setEntrance] = useState<Point | null>(() => location && location.entrance_latitude !== null && location.entrance_longitude !== null ? { latitude: location.entrance_latitude, longitude: location.entrance_longitude } : null);
  const [initialPoint] = useState<Point>(() => building ?? { latitude: 20.5937, longitude: 78.9629 });
  const [initialZoom] = useState(() => building ? 17 : 4);
  const [savedLocation, setSavedLocation] = useState<LocationResponse | null>(location ?? null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [photos, setPhotos] = useState<Record<PhotoKind, PhotoDraft | null>>({ building: null, entrance: null });
  const [selected, setSelected] = useState("building");
  const [placing, setPlacing] = useState(false);
  const [loading, setLoading] = useState(Boolean(location));
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [review, setReview] = useState(false);
  const previewUrls = useRef(new Set<string>());
  const locationId = useRef<string | null>(location?.id ?? null);
  const pendingLocation = useRef<CreateLocationRequest | null>(null);
  const pendingCheckpoints = useRef(new Map<string, CheckpointValues>());
  const baseline = savedLocation ? coordinates(savedLocation) : null;
  const positions: LocationCoordinates | null = building ? { latitude: building.latitude, longitude: building.longitude, entrance_latitude: entrance?.latitude ?? null, entrance_longitude: entrance?.longitude ?? null } : null;
  const dirtyCoordinates = !baseline || JSON.stringify(positions) !== JSON.stringify(baseline);
  const hasChanges = isNew || dirtyCoordinates || placing || !!photos.building || !!photos.entrance || drafts.some((draft) => draft.dirty || !draft.id);
  const current = drafts.find((draft) => draft.key === selected);
  const name = location?.name ?? newLocation?.name ?? "";

  useEffect(() => {
    let active = true;
    if (location) {
      listCheckpoints(location.id).then((items) => {
        if (active) { setDrafts(items.map(fromResponse)); setLoading(false); }
      }).catch((caught: unknown) => {
        if (active) { setError(caught instanceof Error ? caught.message : "Could not load checkpoints."); setLoadFailed(true); setLoading(false); }
      });
    }
    const urls = previewUrls.current;
    return () => { active = false; urls.forEach((url) => URL.revokeObjectURL(url)); urls.clear(); };
  }, [location]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (hasChanges || busy) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasChanges, busy]);

  function changeDraft(key: string, changes: Partial<Draft>) {
    setDrafts((items) => items.map((item) => item.key === key ? { ...item, ...changes, dirty: true } : item));
  }

  async function move(key: string, point: Point) {
    if (busyRef.current || review || loading) return;
    if (key === "building") setBuilding(point);
    else if (key === "entrance") setEntrance(point);
    else {
      const draft = drafts.find((item) => item.key === key);
      if (!draft) return;
      changeDraft(key, { point });
      if (draft.id) {
        busyRef.current = true; setBusy(true); setError(null); setMessage(null);
        try {
          await moveCheckpoint(draft.id, point.latitude, point.longitude);
          setDrafts((items) => items.map((item) => item.key === key ? { ...item, dirty: draft.dirty } : item));
          setMessage("Checkpoint position saved.");
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : "Could not save the checkpoint position.");
        } finally { busyRef.current = false; setBusy(false); }
      }
    }
    setSelected(key);
  }

  function place(point: Point) {
    if (busyRef.current || review) return;
    if (!placing) { void move(selected, point); return; }
    const key = newIdentifier();
    setDrafts((items) => [...items, { key, id: null, name: "", description: "", point, relationship: "near_building", relationship_note: "", photo: null, photoUrl: null, preview: null, dirty: true, ready: false }]);
    setSelected(key); setPlacing(false); setMessage(null);
  }

  function choosePhoto(draft: Draft, photo: File | null) {
    if (draft.preview) { URL.revokeObjectURL(draft.preview); previewUrls.current.delete(draft.preview); }
    const preview = photo ? URL.createObjectURL(photo) : null;
    if (preview) previewUrls.current.add(preview);
    changeDraft(draft.key, { photo, preview });
  }

  function chooseLocationPhoto(kind: PhotoKind, file: File | null) {
    const previous = photos[kind];
    if (previous) { URL.revokeObjectURL(previous.preview); previewUrls.current.delete(previous.preview); }
    const preview = file ? URL.createObjectURL(file) : null;
    if (preview) previewUrls.current.add(preview);
    setPhotos((currentPhotos) => ({ ...currentPhotos, [kind]: file && preview ? { file, preview } : null }));
  }

  function locationPhoto(kind: PhotoKind): string | null {
    const path = kind === "building" ? savedLocation?.building_photo_url : savedLocation?.entrance_photo_url;
    return photos[kind]?.preview ?? (path ? checkpointPhotoUrl(path) : null);
  }

  async function persistDraft(draft: Draft, buildingId: string): Promise<void> {
    const currentValues = valuesFor(draft);
    let result: CheckpointResponse;
    if (draft.id) {
      result = await saveCheckpoint(buildingId, draft.id, currentValues);
    } else {
      const attempt = pendingCheckpoints.current.get(draft.key) ?? currentValues;
      pendingCheckpoints.current.set(draft.key, attempt);
      try {
        result = await saveCheckpoint(buildingId, null, attempt, draft.key);
      } catch (caught) {
        if (caught instanceof LocationApiError && !caught.uncertain) pendingCheckpoints.current.delete(draft.key);
        throw caught;
      }
      pendingCheckpoints.current.delete(draft.key);
      setDrafts((items) => items.map((item) => item.key === draft.key ? { ...item, id: result.id } : item));
      if (JSON.stringify({ ...attempt, photo: null }) !== JSON.stringify({ ...currentValues, photo: null }) || attempt.photo !== currentValues.photo) {
        result = await saveCheckpoint(buildingId, result.id, currentValues);
      }
    }
    if (draft.preview) { URL.revokeObjectURL(draft.preview); previewUrls.current.delete(draft.preview); }
    const updated = fromResponse(result);
    setDrafts((items) => items.map((item) => item.key === draft.key ? updated : item));
    setSelected(updated.key);
  }

  async function saveDraft(draft: Draft) {
    if (busyRef.current) return;
    if (!draft.name.trim()) { setError("Enter a landmark name."); return; }
    if (isNew && !savedLocation) {
      setDrafts((items) => items.map((item) => item.key === draft.key ? { ...item, dirty: false, ready: true } : item));
      setError(null); setMessage("Checkpoint added to this draft location."); return;
    }
    if (!savedLocation) return;
    busyRef.current = true; setBusy(true); setError(null); setMessage(null);
    try { await persistDraft(draft, savedLocation.id); setMessage("Landmark saved."); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Could not save the landmark."); }
    finally { busyRef.current = false; setBusy(false); }
  }

  async function removeDraft(draft: Draft) {
    if (busyRef.current || !window.confirm(`${draft.id ? "Delete" : "Cancel"} ${draft.name || "this checkpoint"}?`)) return;
    busyRef.current = true; setBusy(true); setError(null);
    try {
      if (draft.id) await deleteCheckpoint(draft.id);
      else if (pendingCheckpoints.current.has(draft.key)) {
        setError("This checkpoint may have been saved. Retry saving it before deleting it.");
        return;
      }
      if (draft.preview) { URL.revokeObjectURL(draft.preview); previewUrls.current.delete(draft.preview); }
      setDrafts((items) => items.filter((item) => item.key !== draft.key));
      setSelected("building"); setMessage("Checkpoint removed.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not delete the checkpoint."); }
    finally { busyRef.current = false; setBusy(false); }
  }

  async function confirmLocation() {
    if (busyRef.current || !positions) return;
    busyRef.current = true; setBusy(true); setError(null); setMessage(null);
    try {
      let saved = savedLocation;
      if (!saved && newLocation) {
        if (!locationId.current) locationId.current = newIdentifier();
        const attempt = pendingLocation.current ?? {
          id: locationId.current, name: newLocation.name, landmark_description: newLocation.landmark_description,
          notes: newLocation.notes || undefined, ...positions,
        };
        pendingLocation.current = attempt;
        try { saved = await createLocation(attempt); }
        catch (caught) {
          if (caught instanceof LocationApiError && !caught.uncertain) pendingLocation.current = null;
          throw caught;
        }
        pendingLocation.current = null;
        setSavedLocation(saved);
      }
      if (!saved) throw new Error("Location could not be saved.");
      if (JSON.stringify(coordinates(saved)) !== JSON.stringify(positions)) {
        saved = await updateLocationCoordinates(saved.id, positions);
        setSavedLocation(saved);
      }
      for (const kind of ["building", "entrance"] as const) {
        const selectedPhoto = photos[kind];
        if (selectedPhoto) {
          saved = await uploadLocationPhoto(saved.id, kind, selectedPhoto.file);
          setSavedLocation(saved);
          URL.revokeObjectURL(selectedPhoto.preview);
          previewUrls.current.delete(selectedPhoto.preview);
          setPhotos((currentPhotos) => ({ ...currentPhotos, [kind]: null }));
        }
      }
      for (const draft of drafts) {
        if (!draft.id || draft.dirty) await persistDraft(draft, saved.id);
      }
      if (isNew) onSaved?.(saved);
      else { setReview(false); setMessage("Changes saved."); onSaved?.(saved); }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the location.");
    } finally { busyRef.current = false; setBusy(false); }
  }

  const markers: EditorMarker[] = [
    ...(building ? [{ key: "building", label: "Building", point: building, color: "#0f766e", kind: "building" as const, unsaved: dirtyCoordinates }] : []),
    ...(entrance ? [{ key: "entrance", label: "Entrance", point: entrance, color: "#1d4ed8", kind: "entrance" as const, unsaved: dirtyCoordinates }] : []),
    ...drafts.map((draft) => ({ key: draft.key, label: draft.name || "New landmark", point: draft.point, color: "#b45309", kind: "checkpoint" as const, unsaved: draft.dirty || !draft.id })),
  ];

  return <section className="resident-editor" aria-labelledby="editor-title">
    <div className="section-heading"><h2 id="editor-title">{isNew ? "New location" : "Edit map"}: {name}</h2>
      <button type="button" className="secondary-button" disabled={busy} onClick={() => { if (!hasChanges || window.confirm("Discard unsaved changes? Some items may already have been saved.")) onClose(); }}>Back to dashboard</button>
    </div>
    {loading && <p role="status">Loading landmarks…</p>}
    {error && <p className="message error" role="alert">{error}</p>}
    {message && <p className="message success" role="status">{message}</p>}
    {placing && <p className="message loading" role="status">Tap the map to place this landmark.</p>}
    {!loading && loadFailed && location && <button type="button" className="secondary-button" onClick={() => { setLoading(true); setError(null); void listCheckpoints(location.id).then((items) => { setDrafts(items.map(fromResponse)); setLoadFailed(false); }).catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Could not load checkpoints.")).finally(() => setLoading(false)); }}>Retry loading landmarks</button>}
    {!loading && !loadFailed && <div className="editor-layout">
      <div className="editor-map-column">
        <ResidentEditorMap initialPoint={initialPoint} initialZoom={initialZoom} markers={markers} interactive={!review && !busy} onPlace={place} onMove={(key, point) => { setPlacing(false); void move(key, point); }} onSelect={(key) => { if (!busyRef.current && !review) { setPlacing(false); setSelected(key); } }} />
        <p className="editor-legend"><span>⌂ Building</span><span>▣ Entrance</span><span>◆ Landmark</span><span>Dashed outline: unsaved</span></p>
        <p>Choose an item, then tap the map or drag its marker. Landmarks are optional hints, not stops.</p>
      </div>
      <div className="editor-panel">
        {review ? <>
          <h3>Review location</h3><p>Location: {name}</p>
          <p>Building: {pointText(building)}</p><p>Entrance: {pointText(entrance)}</p>
          {(["building", "entrance"] as const).map((kind) => {
            const photo = locationPhoto(kind);
            return <div key={kind}><p>{kind === "building" ? "Building" : "Entrance"} photograph</p>{photo ? <img className="landmark-preview" src={photo} alt={`${kind} photograph for review`} /> : <p>No photograph provided.</p>}</div>;
          })}
          <h4>Nearby landmarks: {drafts.length}</h4>
          {drafts.map((draft) => <div className="editor-review-item" key={draft.key}><strong>{draft.name}</strong><p>{draft.description || "No description"}</p><p>{relationships.find((item) => item.value === draft.relationship)?.label}{draft.relationship_note && draft.relationship === "other" ? `: ${draft.relationship_note}` : ""}</p>{(draft.preview || draft.photoUrl) && <img className="landmark-preview" src={draft.preview || draft.photoUrl || ""} alt={`${draft.name} photograph`} />}</div>)}
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setReview(false)}>Return to editing</button>
          <button type="button" disabled={busy} onClick={() => void confirmLocation()}>{busy ? "Saving…" : isNew ? "Save location" : "Save changes"}</button>
        </> : <fieldset disabled={busy} className="editor-fields">
          <h3>Building location</h3><button type="button" className={selected === "building" && !placing ? "" : "secondary-button"} onClick={() => { setPlacing(false); setSelected("building"); }}>Select building</button>
          <p>Move the marker to your building: {pointText(building)}</p>
          <label>Building photograph (optional)<input key={photos.building ? "selected" : "empty"} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => chooseLocationPhoto("building", event.target.files?.[0] ?? null)} /></label>
          {locationPhoto("building") && <img className="landmark-preview" src={locationPhoto("building") ?? ""} alt="Building photograph preview" />}
          {photos.building && <button type="button" className="secondary-button" onClick={() => chooseLocationPhoto("building", null)}>Clear selected building photo</button>}
          <h3>Entrance location</h3><button type="button" className={selected === "entrance" && !placing ? "" : "secondary-button"} onClick={() => { setPlacing(false); setSelected("entrance"); }}>Select entrance</button>
          <p>Mark where delivery partners should enter: {pointText(entrance)}</p>
          <label>Entrance photograph (optional)<input key={photos.entrance ? "selected" : "empty"} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => chooseLocationPhoto("entrance", event.target.files?.[0] ?? null)} /></label>
          <p>Photograph the gate, door or access point.</p>
          {locationPhoto("entrance") && <img className="landmark-preview" src={locationPhoto("entrance") ?? ""} alt="Entrance photograph preview" />}
          {photos.entrance && <button type="button" className="secondary-button" onClick={() => chooseLocationPhoto("entrance", null)}>Clear selected entrance photo</button>}
          {entrance && <button type="button" className="secondary-button" onClick={() => setEntrance(null)}>Remove entrance</button>}
          <h3>Nearby landmarks (optional)</h3><p>Add landmarks that can help someone recognise your building.</p>
          <button type="button" className="secondary-button" onClick={() => { setPlacing(true); setError(null); setMessage(null); }}>Add checkpoint</button>
          {placing && <button type="button" className="secondary-button" onClick={() => setPlacing(false)}>Cancel placement</button>}
          {drafts.map((draft) => <button type="button" key={draft.key} className={selected === draft.key && !placing ? "" : "secondary-button"} onClick={() => { setPlacing(false); setSelected(draft.key); }}>{draft.name || "New landmark"}{draft.dirty || !draft.id ? " (unsaved)" : ""}</button>)}
          {current && !placing && <div className="editor-fields">
            <label>Checkpoint name<input value={current.name} maxLength={120} onChange={(event) => changeDraft(current.key, { name: event.target.value })} /></label>
            <label>Description<textarea value={current.description} maxLength={1000} onChange={(event) => changeDraft(current.key, { description: event.target.value })} /></label>
            <p>Checkpoint coordinates: {pointText(current.point)}</p>
            <label>Relationship<select value={current.relationship} onChange={(event) => changeDraft(current.key, { relationship: event.target.value as CheckpointRelationship })}>{relationships.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
            {current.relationship === "other" && <label>Custom explanation<input value={current.relationship_note} maxLength={250} onChange={(event) => changeDraft(current.key, { relationship_note: event.target.value })} /></label>}
            <label>Checkpoint photograph<input key={`${current.key}-${current.photo ? "selected" : "empty"}`} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => choosePhoto(current, event.target.files?.[0] ?? null)} /></label>
            {(current.preview || current.photoUrl) && <img className="landmark-preview" src={current.preview || current.photoUrl || ""} alt="Checkpoint photograph preview" />}
            {current.photo && <button type="button" className="secondary-button" onClick={() => choosePhoto(current, null)}>Clear selected photo</button>}
            <button type="button" onClick={() => void saveDraft(current)} disabled={!current.dirty}>Save checkpoint</button>
            <button type="button" className="secondary-button" onClick={() => void removeDraft(current)}>{current.id ? "Delete checkpoint" : "Cancel draft"}</button>
          </div>}
          <button type="button" onClick={() => {
            if (!building) { setError("Place the building marker before reviewing."); return; }
            if (placing || drafts.some((item) => item.dirty || !item.ready)) { setError("Save or cancel unfinished checkpoints before reviewing."); return; }
            setError(null); setReview(true);
          }}>Review location</button>
        </fieldset>}
      </div>
    </div>}
  </section>;
}
