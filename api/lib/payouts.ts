import { orders, disputes, users } from "@db/schema";
import { activatePendingListingsOf } from "./listing-review";

// Farmers earn verification automatically after this many deliveries that
// the buyer confirmed (a farmer marking their own orders delivered no
// longer counts on its own).
export const VERIFIED_SELLER_ORDER_THRESHOLD = 5;

// How long after the farmer marks an order delivered the buyer has to
// complain before the payout becomes due without their confirmation.
export const AUTO_RELEASE_MS = 24 * 60 * 60 * 1000; // matches the 24-hour complaint window in the Terms

export type PayoutState = "unpaid" | "held" | "due" | "paused" | "paid_out" | "refunded";

export function payoutState(o: any, disputedOrderIds: Set<number>, now = Date.now()): PayoutState {
  if (o.refundedAt) return "refunded";
  if (o.payoutPaidAt) return "paid_out";
  if (!o.paidAt) return "unpaid";
  if (disputedOrderIds.has(o.id)) return "paused";
  if (o.buyerConfirmedAt) return "due";
  if (o.status === "delivered" && o.deliveredAt && now - new Date(o.deliveredAt).getTime() >= AUTO_RELEASE_MS) return "due";
  return "held";
}

export async function openDisputeOrderIds(orderIds?: number[]): Promise<Set<number>> {
  const filter: any = { status: "open", orderId: { $ne: null } };
  if (orderIds) filter.orderId = { $in: orderIds };
  const rows: any[] = await disputes.find(filter, { orderId: 1 }).lean();
  return new Set(rows.map((r) => r.orderId));
}

export async function maybeAutoVerifyFarmer(farmerId: number): Promise<void> {
  const confirmed = await orders.countDocuments({ farmerId, buyerConfirmedAt: { $ne: null } });
  if (confirmed < VERIFIED_SELLER_ORDER_THRESHOLD) return;
  const res = await users.updateOne({ id: farmerId, verified: { $ne: true } }, { $set: { verified: true } });
  if (res.modifiedCount) await activatePendingListingsOf(farmerId);
}
