import { useState } from "react";
import { Capacitor } from "@capacitor/core";

import { DeliveryPartner } from "./components/DeliveryPartner";
import { LocationForm } from "./components/LocationForm";
import { ResidentOrderPanel } from "./components/ResidentOrderPanel";
import { SavedLocations } from "./components/SavedLocations";
import { ResidentMapEditor } from "./components/ResidentMapEditor";
import { createOrder, getLocationOrders } from "./services/orderApi";
import { LocationApiError } from "./services/locationApi";
import type { LocationResponse, NewLocationDetails } from "./types/location";
import type { DeliveryOrder } from "./types/order";

// The Android app (and builds made with VITE_APP_MODE=partner) open only the delivery-partner experience.
const isPartnerApp = import.meta.env.VITE_APP_MODE === "partner" || Capacitor.isNativePlatform();

function App() {
  const [locationRefreshToken, setLocationRefreshToken] = useState(0);
  const [mode, setMode] = useState<"resident" | "partner">("resident");
  const [order, setOrder] = useState<DeliveryOrder | null>(null);
  const [isCreatingOrder, setIsCreatingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [editingLocation, setEditingLocation] = useState<LocationResponse | null>(null);
  const [addingLocation, setAddingLocation] = useState(false);
  const [newLocation, setNewLocation] = useState<NewLocationDetails | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  async function createDelivery(location: LocationResponse): Promise<void> {
    setIsCreatingOrder(true);
    setOrderError(null);
    try {
      setOrder(await createOrder(location.id));
    } catch (caughtError) {
      setOrderError(caughtError instanceof LocationApiError ? caughtError.message : "Could not create a delivery code.");
    } finally {
      setIsCreatingOrder(false);
    }
  }

  async function showExistingDelivery(location: LocationResponse): Promise<void> {
    setIsCreatingOrder(true); setOrderError(null);
    try {
      const orders = await getLocationOrders(location.id);
      if (orders.length === 0) { setOrder(null); setOrderError("No delivery code exists for this location yet. Create one when you are ready."); }
      else setOrder(orders[0]);
    } catch (caughtError) {
      setOrderError(caughtError instanceof LocationApiError ? caughtError.message : "Could not load delivery codes.");
    } finally { setIsCreatingOrder(false); }
  }

  if (isPartnerApp) {
    return (
      <main className="page-shell">
        <section className="dashboard-card" aria-label="RaastaSaathi delivery partner">
          <DeliveryPartner />
        </section>
      </main>
    );
  }

  return (
    <main className="page-shell">
      <section className={(editingLocation || newLocation) && mode === "resident" ? "dashboard-card editor-dashboard" : "dashboard-card"} aria-labelledby="app-title">
        <nav className="mode-switcher" aria-label="RaastaSaathi mode">
          <button className={mode === "resident" ? "mode-button is-active" : "mode-button"} type="button" onClick={() => setMode("resident")}>Resident</button>
          <button className={mode === "partner" ? "mode-button is-active" : "mode-button"} type="button" disabled={editingLocation !== null || addingLocation} onClick={() => setMode("partner")}>Delivery partner</button>
        </nav>
        {mode === "resident" ? (
          <>
            <p className="eyebrow">Resident dashboard</p>
            <h1 id="app-title">RaastaSaathi</h1>
            <p>Save a precise location with landmark details a delivery partner needs to find it.</p>
            {editingLocation ? <ResidentMapEditor location={editingLocation} onClose={() => { setEditingLocation(null); setLocationRefreshToken((token) => token + 1); }} /> : newLocation ? <ResidentMapEditor newLocation={newLocation} onClose={() => { setNewLocation(null); setAddingLocation(false); setLocationRefreshToken((token) => token + 1); }} onSaved={(saved) => { setNewLocation(null); setAddingLocation(false); setLocationRefreshToken((token) => token + 1); setSavedMessage(`${saved.name} saved. Create or retrieve a delivery code below.`); }} /> : addingLocation ? <LocationForm onOpenMap={setNewLocation} onCancel={() => setAddingLocation(false)} /> : <>
            <button type="button" onClick={() => { setSavedMessage(null); setAddingLocation(true); }}>Add a location</button>
            {savedMessage && <p className="message success" role="status">{savedMessage}</p>}
            <ResidentOrderPanel order={order} errorMessage={orderError} />
            <SavedLocations refreshToken={locationRefreshToken} onCreateDelivery={(location) => void createDelivery(location)} onShowDelivery={(location) => void showExistingDelivery(location)} onEditLocation={setEditingLocation} isCreatingDelivery={isCreatingOrder} />
            </>}
          </>
        ) : <DeliveryPartner />}
      </section>
    </main>
  );
}

export default App;
