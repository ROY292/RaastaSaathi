import { API_BASE_URL, LocationApiError } from "./locationApi";
import type { DeliveryOrder, OrderStatus } from "../types/order";

async function request(path: string, options?: RequestInit): Promise<DeliveryOrder> {
  let response: Response;
  try { response = await fetch(`${API_BASE_URL}${path}`, options); }
  catch {
    throw new LocationApiError(
      "The delivery service could not be reached or the browser blocked its response. Check the API address and allowed frontend origin.",
    );
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { detail?: string };
    throw new LocationApiError(body.detail ?? "The delivery request could not be completed.");
  }
  return response.json() as Promise<DeliveryOrder>;
}
export const createOrder = (locationId: string) => request("/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ location_id: locationId }) });
export async function getLocationOrders(locationId: string): Promise<DeliveryOrder[]> {
  let response: Response;
  try { response = await fetch(`${API_BASE_URL}/locations/${encodeURIComponent(locationId)}/orders`); }
  catch { throw new LocationApiError("Could not load delivery codes. Check your connection."); }
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { detail?: string };
    throw new LocationApiError(body.detail ?? "Could not load delivery codes.");
  }
  return response.json() as Promise<DeliveryOrder[]>;
}
export const getOrder = (code: string) => request(`/orders/${encodeURIComponent(code.trim().toUpperCase())}`);
export const updateOrderStatus = (code: string, status: OrderStatus) => request(`/orders/${encodeURIComponent(code)}/status`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
