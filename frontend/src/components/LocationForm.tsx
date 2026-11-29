import { useEffect, useRef, useState, type FormEvent } from "react";

import { useGeolocation } from "../hooks/useGeolocation";
import type { NewLocationDetails } from "../types/location";
import { VoiceRecorder, type VoiceRecorderHandle } from "./VoiceRecorder";

type Props = { onOpenMap: (details: NewLocationDetails) => void; onCancel: () => void };

export function LocationForm({ onOpenMap, onCancel }: Props) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const voice = useRef<VoiceRecorderHandle>(null);
  const geolocation = useGeolocation();
  const requestPosition = geolocation.requestCurrentPosition;
  const dirty = Boolean(name || description || notes);

  useEffect(() => {
    let active = true;
    if (navigator.permissions?.query) {
      void navigator.permissions.query({ name: "geolocation" }).then((permission) => {
        if (active && permission.state === "granted") requestPosition();
      }).catch(() => {
        if (active) setPermissionMessage("GPS permission status is unavailable. Use Find my location to try GPS.");
      });
    }
    return () => { active = false; };
  }, [requestPosition]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) { setError("Enter a location name."); return; }
    voice.current?.stopRecording();
    onOpenMap({
      name: name.trim(), landmark_description: description.trim(), notes: notes.trim(),
      initialPosition: geolocation.position ? { latitude: geolocation.position.latitude, longitude: geolocation.position.longitude } : null,
    });
  }

  return <form className="location-form" onSubmit={submit}>
    <h2>Add a location</h2>
    <label>Location name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required /></label>
    <label>Address or additional notes <span className="optional">(optional)</span><textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} rows={3} /></label>
    <VoiceRecorder ref={voice} value={description} onChange={setDescription} required={false} />
    <section className="gps-panel" aria-label="Initial location">
      <p>Use GPS as a starting point, or choose the building manually on the map.</p>
      <button type="button" className="secondary-button" onClick={geolocation.requestCurrentPosition} disabled={geolocation.status === "requesting"}>Find my location</button>
      {geolocation.position && <p role="status">GPS available: {geolocation.position.latitude.toFixed(6)}, {geolocation.position.longitude.toFixed(6)} (accuracy about {Math.round(geolocation.position.accuracy)} m). Confirm the building on the map.</p>}
      {geolocation.error && <p role="alert">{geolocation.error.message}</p>}
      {permissionMessage && <p role="status">{permissionMessage}</p>}
    </section>
    {error && <p className="message error" role="alert">{error}</p>}
    <button type="submit">Open map editor</button>
    <button type="button" className="secondary-button" onClick={() => { if (!dirty || window.confirm("Discard unsaved location details?")) onCancel(); }}>Cancel</button>
  </form>;
}
