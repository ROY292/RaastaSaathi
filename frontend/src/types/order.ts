import type { CheckpointResponse } from "./checkpoint";
import type { LocationResponse } from "./location";
export type OrderStatus = "created" | "accepted" | "in_progress" | "completed";
export interface DeliveryOrder { id: string; code: string; status: OrderStatus; created_at: string; updated_at: string; location: LocationResponse; checkpoints?: CheckpointResponse[] }
