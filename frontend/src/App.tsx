import { useState } from "react";

import { DeliveryPartner } from "./components/DeliveryPartner";
import { LocationForm } from "./components/LocationForm";
import { ResidentOrderPanel } from "./components/ResidentOrderPanel";
import { SavedLocations } from "./components/SavedLocations";
import { createOrder } from "./services/orderApi";
import { LocationApiError } from "./services/locationApi";
import type { LocationResponse } from "./types/location";
import type { DeliveryOrder } from "./types/order";

function App() {
  const [locationRefreshToken, setLocationRefreshToken] = useState(0);
  const [mode, setMode] = useState<"resident" | "partner">("resident");
  const [order, setOrder] = useState<DeliveryOrder | null>(null);
  const [isCreatingOrder, setIsCreatingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);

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

  return (
    <main className="page-shell">
      <section className="dashboard-card" aria-labelledby="app-title">
        <nav className="mode-switcher" aria-label="RaastaSaathi mode">
          <button className={mode === "resident" ? "mode-button is-active" : "mode-button"} type="button" onClick={() => setMode("resident")}>Resident</button>
          <button className={mode === "partner" ? "mode-button is-active" : "mode-button"} type="button" onClick={() => setMode("partner")}>Delivery partner</button>
        </nav>
        {mode === "resident" ? (
          <>
            <p className="eyebrow">Resident dashboard</p>
            <h1 id="app-title">RaastaSaathi</h1>
            <p>Save a precise location with landmark details a delivery partner needs to find it.</p>
            <LocationForm onLocationCreated={() => setLocationRefreshToken((token) => token + 1)} />
            <ResidentOrderPanel order={order} errorMessage={orderError} />
            <SavedLocations refreshToken={locationRefreshToken} onCreateDelivery={(location) => void createDelivery(location)} isCreatingDelivery={isCreatingOrder} />
          </>
        ) : <DeliveryPartner />}
      </section>
    </main>
  );
}

export default App;
