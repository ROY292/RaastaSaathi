import { useEffect, useRef, useState } from "react";
import type { Speak, VoiceLanguage } from "../hooks/useSpeechPlayback";
import type { CheckpointResponse } from "../types/checkpoint";
import { landmarkAnnouncement } from "./landmarkAnnouncement";
import { detectNearbyLandmarks, MAX_LANDMARK_FIX_AGE_MS } from "./landmarkProximity";
import { assessGpsFix } from "./gpsQuality";
import type { FixRecord, TrackingStatus } from "./trackerTypes";

const SESSION_KEY = "raastasaathi.nearby-landmarks.v1";
type Session = { deliveryId: string; announced: string[] };
type Announcement = { checkpoint: CheckpointResponse; text: string };
type NearbyState = { state: "waiting" | "nearby" | "announced" | "unavailable"; message: string; latest: Announcement | null };
const initialState: NearbyState = { state: "waiting", message: "Waiting for an active delivery.", latest: null };

function readSession(deliveryId: string): Set<string> {
  const raw = window.sessionStorage.getItem(SESSION_KEY);
  if (!raw) return new Set();
  const saved: unknown = JSON.parse(raw);
  if (typeof saved !== "object" || saved === null || !("deliveryId" in saved) || !("announced" in saved)
    || typeof saved.deliveryId !== "string" || !Array.isArray(saved.announced)
    || !saved.announced.every((id: unknown) => typeof id === "string")) {
    throw new Error("Invalid nearby landmark session.");
  }
  return new Set(saved.deliveryId === deliveryId ? saved.announced : []);
}

function saveSession(deliveryId: string, announced: Set<string>) {
  const session: Session = { deliveryId, announced: [...announced] };
  window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function useNearbyLandmarks(
  deliveryId: string | null,
  active: boolean,
  fix: FixRecord | null,
  status: TrackingStatus,
  checkpoints: CheckpointResponse[] | undefined,
  language: VoiceLanguage,
  speak: Speak,
) {
  const [result, setResult] = useState<NearbyState>(initialState);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [expiry, setExpiry] = useState(0);
  const session = useRef<{ id: string; announced: Set<string>; latestTimestamp: number; restoreFailed: boolean } | null>(null);
  const latestInputs = useRef({ deliveryId, active, fix, status, checkpoints, language });
  latestInputs.current = { deliveryId, active, fix, status, checkpoints, language };

  useEffect(() => {
    if (!fix || !Number.isFinite(fix.timestamp)) return;
    const remaining = fix.timestamp + MAX_LANDMARK_FIX_AGE_MS - Date.now();
    if (remaining < 0) return;
    const timer = window.setTimeout(() => setExpiry((value) => value + 1), remaining + 1);
    return () => window.clearTimeout(timer);
  }, [fix]);

  useEffect(() => {
    if (!deliveryId) return;
    let newSession = false;
    if (session.current?.id !== deliveryId) {
      let announced = new Set<string>();
      let restoreFailed = false;
      try {
        announced = readSession(deliveryId);
        saveSession(deliveryId, announced);
        setStorageWarning(null);
      } catch {
        restoreFailed = true;
        setStorageWarning("Landmark session state could not be restored or saved. Announcements may repeat.");
      }
      session.current = { id: deliveryId, announced, latestTimestamp: -Infinity, restoreFailed };
      newSession = true;
    }
    if (!active) {
      setResult((previous) => ({ state: "waiting", message: "Start the delivery for nearby landmark guidance.", latest: newSession ? null : previous.latest }));
      return;
    }
    const currentSession = session.current;
    const now = Date.now();
    const recent = !!fix && assessGpsFix(fix, now).fresh && now - fix.timestamp <= MAX_LANDMARK_FIX_AGE_MS;
    if (fix && recent && fix.timestamp < currentSession.latestTimestamp) {
      setResult((previous) => ({ ...previous, state: "unavailable", message: "An older GPS fix was ignored." }));
      return;
    }
    if (fix && recent) currentSession.latestTimestamp = fix.timestamp;
    const proximity = detectNearbyLandmarks(fix, status, checkpoints, now);
    let latest: Announcement | null = null;
    for (const checkpoint of proximity.nearby) {
      if (currentSession.announced.has(checkpoint.id)) continue;
      currentSession.announced.add(checkpoint.id);
      latest = { checkpoint, text: landmarkAnnouncement(checkpoint, language) };
      speak(latest.text, language, () => {
        const current = latestInputs.current;
        return current.deliveryId === deliveryId && current.active && !!current.fix
          && current.fix.timestamp >= currentSession.latestTimestamp
          && detectNearbyLandmarks(current.fix, current.status, current.checkpoints, Date.now()).nearby
            .some((item) => item.id === checkpoint.id);
      }, () => ({
        text: landmarkAnnouncement(checkpoint, latestInputs.current.language),
        language: latestInputs.current.language,
      }));
    }
    if (latest) {
      try {
        saveSession(deliveryId, currentSession.announced);
        if (!currentSession.restoreFailed) setStorageWarning(null);
      } catch {
        setStorageWarning("This browser could not save landmark session state. Announcements may repeat after a reload.");
      }
    }
    setResult((previous) => ({
      state: latest ? "announced" : proximity.state,
      message: latest ? "A nearby reference was recognized; voice may be queued or muted. It is not a required stop." : proximity.message,
      latest: latest ?? (newSession ? null : previous.latest),
    }));
  }, [deliveryId, active, fix, status, checkpoints, language, speak, expiry]);

  return { ...result, storageWarning };
}
