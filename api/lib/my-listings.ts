// A seller managing their own listings: duplicate guard, edit, sold, remove.
import { listings, orders } from "@db/schema";

// The same farmer posting the same produce, amount and price again within
// this window is almost always a double tap or a resubmitted form.
const DUPLICATE_WINDOW_MS = 30 * 60 * 1000;

export async function findRecentDuplicate(farmerId: number, l: {
  cropName: string; variety?: string | null; quantity: number; quantityUnit?: string; packSize?: number; expectedPrice: number;
}): Promise<any | null> {
  return listings
    .findOne({
      farmerId,
      cropName: l.cropName,
      quantity: l.quantity,
      quantityUnit: l.quantityUnit || "kg",
      expectedPrice: l.expectedPrice,
      status: { $in: ["active", "pending"] },
      createdAt: { $gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
    })
    .lean()
    .then((r: any) => (r && (r.variety || null) === (l.variety || null) && (r.packSize || 1) === (l.packSize || 1) ? r : null));
}

// Which status a seller may move their own listing to, from where.
// They can't approve themselves: "back on sale" is only for listings that
// were live before (sold or expired), and rejected ones stay rejected.
export function sellerCanSetStatus(from: string, to: string): boolean {
  if (to === "sold") return from === "active" || from === "reserved";
  if (to === "active") return from === "sold" || from === "expired";
  return false;
}

// Both return an error message the seller can read, or null when done.
export async function sellerSetStatus(farmerId: number, id: number, to: "sold" | "active"): Promise<string | null> {
  const l: any = await listings.findOne({ id, farmerId }).lean();
  if (!l || l.status === "removed") return "Listing not found.";
  if (l.status === to) return null;
  if (!sellerCanSetStatus(l.status, to)) {
    return l.status === "pending" ? "This listing is still waiting for review." : "You can't change this listing's status.";
  }
  await listings.updateOne({ id, farmerId }, { $set: { status: to } });
  return null;
}

// Delete = hide it everywhere. The record stays (status "removed") so
// orders already placed on it still show what was bought.
export async function sellerRemoveListing(farmerId: number, id: number): Promise<string | null> {
  const l: any = await listings.findOne({ id, farmerId }).lean();
  if (!l) return "Listing not found.";
  if (l.status === "removed") return null;
  const open = await orders.countDocuments({ listingId: id, status: { $in: ["pending", "confirmed", "in_transit"] } });
  if (open) {
    return `This listing has ${open} open order${open > 1 ? "s" : ""}. Finish or cancel ${open > 1 ? "them" : "it"} first, or mark it as sold.`;
  }
  await listings.updateOne({ id, farmerId }, { $set: { status: "removed", removedAt: new Date() } });
  return null;
}
