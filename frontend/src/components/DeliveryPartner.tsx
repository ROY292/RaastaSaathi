import { useRef, useState } from "react";

import { BuildingLocationMap } from "./BuildingLocationMap";
import { LandmarkList } from "./LandmarkManager";
import { getOrderLandmarks } from "../services/landmarkApi";
import { getOrder, updateOrderStatus } from "../services/orderApi";
import { LocationApiError } from "../services/locationApi";
import type { DeliveryOrder, OrderStatus } from "../types/order";
import type { LandmarkResponse } from "../types/landmark";

const statusLabels: Record<OrderStatus, string> = {
  created: "Created",
  accepted: "Accepted",
  in_progress: "In progress",
  completed: "Completed",
};

const nextActions: Partial<Record<OrderStatus, { status: OrderStatus; label: string }>> = {
  created: { status: "accepted", label: "Accept delivery" },
  accepted: { status: "in_progress", label: "Start delivery" },
  in_progress: { status: "completed", label: "Complete delivery" },
};

export function DeliveryPartner() {
  const [code, setCode] = useState("");
  const [order, setOrder] = useState<DeliveryOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [landmarks, setLandmarks] = useState<LandmarkResponse[]>([]);
  const [landmarksError, setLandmarksError] = useState<string | null>(null);
  const statusUpdateInFlight = useRef(false);

  async function lookup(): Promise<void> {
    setIsLoading(true);
    setError(null);
    try {
      const loadedOrder = await getOrder(code);
      setOrder(loadedOrder);
      try {
        setLandmarks(await getOrderLandmarks(loadedOrder.code));
        setLandmarksError(null);
      } catch (caughtError) {
        setLandmarks([]);
        setLandmarksError(caughtError instanceof LocationApiError ? caughtError.message : "Landmark photos could not be loaded.");
      }
    } catch (caughtError) {
      setOrder(null);
      setError(caughtError instanceof LocationApiError ? caughtError.message : "Could not retrieve this delivery.");
    } finally {
      setIsLoading(false);
    }
  }

  async function transition(status: OrderStatus): Promise<void> {
    if (!order || statusUpdateInFlight.current) return;
    statusUpdateInFlight.current = true;
    setIsUpdatingStatus(true);
    setError(null);
    try {
      setOrder(await updateOrderStatus(order.code, status));
    } catch (caughtError) {
      setError(caughtError instanceof LocationApiError ? caughtError.message : "Could not update this delivery.");
    } finally {
      statusUpdateInFlight.current = false;
      setIsUpdatingStatus(false);
    }
  }

  const nextAction = order ? nextActions[order.status] : undefined;

  return (
    <section className="delivery-mode" aria-labelledby="delivery-title">
      <p className="eyebrow">Delivery partner</p>
      <h1 id="delivery-title">Find a delivery</h1>
      <p>Enter the delivery code shared by the resident.</p>
      <label htmlFor="delivery-code">
        Delivery code
        <input id="delivery-code" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="For example: A1B2C3D4" autoCapitalize="characters" />
      </label>
      <button type="button" disabled={isLoading || !code.trim()} onClick={() => void lookup()}>{isLoading ? "Loading…" : "Open delivery"}</button>
      {error && <p className="message error" role="alert">{error}</p>}
      {order && (
        <section className="delivery-card" aria-live="polite">
          <p className="delivery-status">Status: <strong>{statusLabels[order.status]}</strong></p>
          <h2>{order.location.name}</h2>
          <p>{order.location.landmark_description}</p>
          {order.location.notes && <p className="location-notes">Note: {order.location.notes}</p>}
          <p className="coordinate-summary">Building: {order.location.latitude.toFixed(6)}, {order.location.longitude.toFixed(6)}</p>
          {order.location.entrance_latitude !== null && order.location.entrance_longitude !== null && <p className="coordinate-summary">Entrance: {order.location.entrance_latitude.toFixed(6)}, {order.location.entrance_longitude.toFixed(6)}</p>}
          <BuildingLocationMap currentPosition={null} buildingPosition={{ latitude: order.location.latitude, longitude: order.location.longitude }} onBuildingPositionChange={() => undefined} readOnly />
          {landmarksError ? <p className="message error" role="alert">{landmarksError}</p> : <LandmarkList landmarks={landmarks} title="Landmark photos" />}
          {nextAction ? (
            <button type="button" disabled={isUpdatingStatus} onClick={() => void transition(nextAction.status)}>
              {isUpdatingStatus ? "Updating status…" : nextAction.label}
            </button>
          ) : <p className="message success">This delivery is complete.</p>}
        </section>
      )}
    </section>
  );
}
