import { useEffect, useRef, useState } from "react";

import { DeliveryMap, validCoordinates } from "./DeliveryMap";
import { DeliveryConversation } from "./DeliveryConversation";
import { checkpointRelationship } from "./checkpointDetails";
import { LandmarkList } from "./LandmarkManager";
import { LandmarkGuidance } from "./LandmarkGuidance";
import { NearbyLandmarkGuidance } from "./NearbyLandmarkGuidance";
import { TrackingDiagnostics } from "./TrackingDiagnostics";
import { TrackingPanel } from "./TrackingPanel";
import { getOrderLandmarks } from "../services/landmarkApi";
import { checkpointPhotoUrl } from "../services/checkpointApi";
import { getOrder, updateOrderStatus } from "../services/orderApi";
import { LocationApiError } from "../services/locationApi";
import { useBackgroundTracker } from "../tracking/useBackgroundTracker";
import { useNearbyLandmarks } from "../tracking/useNearbyLandmarks";
import { useSpeechPlayback, type VoiceLanguage } from "../hooks/useSpeechPlayback";
import type { DeliveryOrder, OrderStatus } from "../types/order";
import type { LandmarkResponse } from "../types/landmark";

const statusLabels: Record<OrderStatus, string> = {
  created: "Created",
  accepted: "Accepted",
  in_progress: "In progress",
  completed: "Completed",
};

export function DeliveryPartner() {
  const [code, setCode] = useState("");
  const [order, setOrder] = useState<DeliveryOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [landmarks, setLandmarks] = useState<LandmarkResponse[]>([]);
  const [landmarksError, setLandmarksError] = useState<string | null>(null);
  const [showCodeEntry, setShowCodeEntry] = useState(true);
  const [confirmingCompletion, setConfirmingCompletion] = useState(false);
  const statusUpdateInFlight = useRef(false);
  const startNeedsRefresh = useRef(false);
  const tracker = useBackgroundTracker();
  const [language, setLanguage] = useState<VoiceLanguage>("en-IN");
  const playback = useSpeechPlayback();
  useEffect(() => { playback.clear(); }, [order?.id, order?.status === "completed", playback.clear]);
  const nearby = useNearbyLandmarks(order?.id ?? null, order?.status === "in_progress", tracker.lastFix, tracker.status, order?.checkpoints, language, playback.speak);
  async function lookup(): Promise<void> {
    setIsLoading(true);
    setError(null);
    try {
      const loadedOrder = await getOrder(code);
      if (loadedOrder.id !== order?.id) playback.clear();
      setOrder(loadedOrder);
      setConfirmingCompletion(false);
      startNeedsRefresh.current = false;
      setShowCodeEntry(false);
      try {
        setLandmarks(await getOrderLandmarks(loadedOrder.code));
        setLandmarksError(null);
      } catch (caughtError) {
        setLandmarks([]);
        setLandmarksError(caughtError instanceof LocationApiError ? caughtError.message : "Landmark photos could not be loaded.");
      }
    } catch (caughtError) {
      setError(caughtError instanceof LocationApiError ? caughtError.message : "Could not retrieve this delivery.");
    } finally {
      setIsLoading(false);
    }
  }

  async function transition(status: Extract<OrderStatus, "in_progress" | "completed">): Promise<void> {
    if (!order || statusUpdateInFlight.current) return;
    statusUpdateInFlight.current = true;
    setIsUpdatingStatus(true);
    setError(null);
    try {
      let current = order;
      if (status === "in_progress" && startNeedsRefresh.current) {
        current = await getOrder(current.code);
        setOrder(current);
        startNeedsRefresh.current = false;
      }
      if (status === "in_progress" && current.status === "created") {
        current = await updateOrderStatus(current.code, "accepted");
        setOrder(current);
      }
      const updatedOrder = status === "in_progress" && (current.status === "in_progress" || current.status === "completed")
        ? current : await updateOrderStatus(current.code, status);
      if (updatedOrder.status === "completed") {
        playback.clear();
        setConfirmingCompletion(false);
      }
      setOrder(updatedOrder);
      const trackingAlreadyActive = tracker.isStarting || (tracker.device
        ? tracker.device.serviceRunning : tracker.status === "starting" || tracker.status === "tracking");
      if (updatedOrder.status === "in_progress" && !trackingAlreadyActive) void tracker.start();
      if (updatedOrder.status === "completed" && tracker.status !== "stopped") void tracker.stop();
    } catch (caughtError) {
      if (status === "in_progress") startNeedsRefresh.current = true;
      setError(caughtError instanceof LocationApiError ? caughtError.message : "Could not update this delivery.");
    } finally {
      statusUpdateInFlight.current = false;
      setIsUpdatingStatus(false);
    }
  }

  const needsStart = order?.status === "created" || order?.status === "accepted";

  return (
    <section className="delivery-mode" aria-labelledby="delivery-title">
      <p className="eyebrow">Delivery partner</p>
      <h1 id="delivery-title">{showCodeEntry ? "Find a delivery" : "Delivery destination"}</h1>
      {showCodeEntry && <>
      <p>Enter the delivery code shared by the resident.</p>
      <label htmlFor="delivery-code">
        Delivery code
        <input id="delivery-code" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="For example: A1B2C3D4" autoCapitalize="characters" />
      </label>
      <button type="button" disabled={isLoading || !code.trim()} onClick={() => void lookup()}>{isLoading ? "Loading…" : "Open delivery"}</button>
      {order && <button type="button" className="secondary-button" disabled={isLoading} onClick={() => { setError(null); setShowCodeEntry(false); }}>Return to current delivery</button>}
      {order && order.status !== "completed" && (
        <TrackingPanel tracker={tracker} canStart={order.status === "in_progress"} startBlockedMessage="Start the delivery to begin GPS tracking." />
      )}
      </>}
      {error && <p className="message error" role="alert">{error}</p>}
      {order && !showCodeEntry && (
        <section className="delivery-card" aria-live="polite">
          <h2>{order.location.name}</h2>
          <p className={`delivery-status delivery-status-${order.status}`}>Status: <strong>{statusLabels[order.status]}</strong></p>
          {needsStart && <button type="button" className="delivery-start-button" disabled={isUpdatingStatus}
            onClick={() => void transition("in_progress")}>{isUpdatingStatus ? "Starting delivery…" : "Start delivery"}</button>}
          {needsStart && <p>{order.location.landmark_description}</p>}
          <button type="button" className="secondary-button delivery-back" disabled={isLoading || isUpdatingStatus || playback.isListening} onClick={() => { setError(null); setShowCodeEntry(true); }}>Back to code entry</button>
          <DeliveryMap key={`map-${order.code}`} location={order.location} checkpoints={order.checkpoints} currentFix={tracker.lastFix} trackingStatus={tracker.status}>
            {(route, routeUpdatedAt, routeFailed) => <>
          {!needsStart && <DeliveryConversation key={order.code} order={order} fix={tracker.lastFix} trackingStatus={tracker.status}
            route={route} routeUpdatedAt={routeUpdatedAt} routeFailed={routeFailed} language={language} onLanguageChange={setLanguage} playback={playback} />}
          <section aria-label="Destination information">
          {!needsStart && <p>{order.location.landmark_description}</p>}
          {order.location.notes && <p className="location-notes">Note: {order.location.notes}</p>}
          <section className="delivery-location-photo" aria-label="Building photograph">
            <h3>Building photograph</h3>
            {order.location.building_photo_url ? <img src={checkpointPhotoUrl(order.location.building_photo_url)} alt="Building photograph" /> : <p>No building photograph provided.</p>}
          </section>
          {validCoordinates(order.location.latitude, order.location.longitude)
            ? <p className="coordinate-summary">Building: {order.location.latitude.toFixed(6)}, {order.location.longitude.toFixed(6)}</p>
            : <p className="coordinate-summary">Building coordinates unavailable.</p>}
          {validCoordinates(order.location.entrance_latitude, order.location.entrance_longitude) && typeof order.location.entrance_longitude === "number"
            ? <p className="coordinate-summary">Entrance: {order.location.entrance_latitude.toFixed(6)}, {order.location.entrance_longitude.toFixed(6)}</p>
            : <p className="coordinate-summary">Entrance coordinates: Not provided</p>}
          <section className="delivery-location-photo" aria-label="Final approach">
            <h3>Final approach: entrance</h3>
            {order.location.entrance_photo_url ? <img src={checkpointPhotoUrl(order.location.entrance_photo_url)} alt="Entrance photograph" /> : <p>No entrance photograph provided.</p>}
          </section>
          </section>
          {order.status !== "completed" && (
            <TrackingPanel tracker={tracker} canStart={order.status === "in_progress"} startBlockedMessage="Start the delivery to begin GPS tracking." />
          )}
            </>}
          </DeliveryMap>
          <NearbyLandmarkGuidance guidance={nearby} language={language} muted={playback.muted}
            onToggleMute={playback.toggleMute} onSpeak={playback.speak} speechError={playback.error} />
          <section className="delivery-checkpoints" aria-labelledby="delivery-checkpoints-title">
            <h3 id="delivery-checkpoints-title">Nearby checkpoints</h3>
            {order.checkpoints === undefined ? <p>Checkpoint information is unavailable.</p> : <>
              <p>Checkpoints: {order.checkpoints.length}</p>
              {order.checkpoints.length === 0 ? <p>No checkpoints provided.</p> : <ul>
                {order.checkpoints.map((checkpoint) => <li key={checkpoint.id}>
                  <details>
                    <summary>{checkpoint.name}</summary>
                    <p>{checkpoint.description || "No description provided."}</p>
                    <p>Relationship: {checkpointRelationship(checkpoint)}</p>
                    {checkpoint.photo_url && <img src={checkpointPhotoUrl(checkpoint.photo_url)} alt={`Photo of ${checkpoint.name}`} loading="lazy" />}
                  </details>
                </li>)}
              </ul>}
            </>}
            <p className="manual-note">Checkpoints are optional landmarks, not required stops.</p>
          </section>
          {landmarksError ? <p className="message error" role="alert">{landmarksError}</p> : landmarks.length > 0 && <LandmarkList landmarks={landmarks} title="Previously saved landmark photos" />}
          <LandmarkGuidance key={order.code} location={order.location} checkpoints={order.checkpoints}
            language={language} speak={playback.speak} muted={playback.muted}
            voiceBusy={playback.isSpeaking || playback.isListening} tryBeginListening={playback.tryBeginListening} endListening={playback.endListening} />
          {order.status === "in_progress" && <section className="delivery-completion" aria-label="Delivery completion">
            <h3>Finish delivery</h3>
            {confirmingCompletion ? <>
              <p>Complete this delivery and stop tracking?</p>
              <div className="guidance-actions">
                <button type="button" disabled={isUpdatingStatus} onClick={() => void transition("completed")}>
                  {isUpdatingStatus ? "Completing…" : "Confirm completion"}
                </button>
                <button type="button" className="secondary-button" disabled={isUpdatingStatus} onClick={() => setConfirmingCompletion(false)}>Keep delivery active</button>
              </div>
            </> : <button type="button" className="secondary-button" onClick={() => setConfirmingCompletion(true)}>Complete delivery</button>}
          </section>}
          {order.status === "completed" && <p className="message success">This delivery is complete.</p>}
        </section>
      )}
      <details className="diagnostics-section">
        <summary>GPS test and diagnostics</summary>
        <TrackingDiagnostics tracker={tracker} />
      </details>
    </section>
  );
}
