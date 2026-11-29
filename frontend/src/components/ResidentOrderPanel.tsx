import { useState } from "react";

import type { DeliveryOrder } from "../types/order";

type ResidentOrderPanelProps = { order: DeliveryOrder | null; errorMessage: string | null };

export function ResidentOrderPanel({ order, errorMessage }: ResidentOrderPanelProps) {
  const [copied, setCopied] = useState(false);

  async function copyCode(): Promise<void> {
    if (!order) return;
    try {
      await navigator.clipboard?.writeText(order.code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  if (errorMessage) return <p className="message error" role="alert">{errorMessage}</p>;
  if (!order) return null;
  return (
    <section className="delivery-code-panel" aria-live="polite">
      <p className="eyebrow">Demo delivery created</p>
      <h2>Share this code with the delivery partner</h2>
      <p>Location: {order.location.name}</p>
      <div className="delivery-code-row"><code>{order.code}</code><button className="copy-button" type="button" onClick={() => void copyCode()}>{copied ? "Copied" : "Copy code"}</button></div>
      <p>The code opens the saved landmark details and building location. Anyone with the code can view this demo delivery.</p>
    </section>
  );
}
