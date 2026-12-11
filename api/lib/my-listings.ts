// A seller managing their own listings: duplicate guard, edit, sold, remove.
import { listings, orders } from "@db/schema";

// Two listings are duplicates when the same account has the same produce
// (crop and type), the same amount, unit, price and place, and both are
// still for sale. Posting one again is almost always a mistake (double tap,
// resubmitted form, posted twice). To sell more, sellers edit the listing.
const FOR_SALE = ["active", "pending"];
const norm = (v: unknown) => (v == null || v === "" ? null : String(v).trim().toLowerCase());
function sameListing(a: any, b: any): boolean {
  return (
    norm(a.cropName) === norm(b.cropName) &&
    norm(a.variety) === norm(b.variety) &&
    Number(a.quantity) === Number(b.quantity) &&
    (norm(a.quantityUnit) || "kg") === (norm(b.quantityUnit) || "kg") &&
    (Number(a.packSize) || 1) === (Number(b.packSize) || 1) &&
    Number(a.expectedPrice) === Number(b.expectedPrice) &&
    norm(a.location) === norm(b.location) &&
    (norm(a.categorySlug) || "produce") === (norm(b.categorySlug) || "produce") &&
    specsKey(a.specs) === specsKey(b.specs)
  );
}
// Same details in any key order; listings from before details existed
// have none, and match each other.
function specsKey(specs: unknown): string {
  if (!specs || typeof specs !== "object") return "";
  const o = specs as Record<string, unknown>;
  return Object.keys(o).filter((k) => o[k] != null && o[k] !== "").sort().map((k) => `${k}=${norm(o[k])}`).join("|");
}

// Before creating a listing: is the same one already for sale?
export async function findExistingDuplicate(farmerId: number, l: {
  cropName: string; variety?: string | null; quantity: number; quantityUnit?: string; packSize?: number; expectedPrice: number; location: string;
  categorySlug?: string; specs?: Record<string, unknown>;
}): Promise<any | null> {
  const rows: any[] = await listings
    .find({ farmerId, cropName: l.cropName, expectedPrice: l.expectedPrice, quantity: l.quantity, status: { $in: FOR_SALE } })
    .sort({ createdAt: 1 })
    .lean();
  return rows.find((r) => sameListing(r, l)) || null;
}

// Removes duplicate listings that already exist, for one account or for
// everyone. In each group of duplicates it keeps the one with open orders,
// else the one with a photo, else the first posted. A listing with open
// orders is never removed. Returns how many were removed.
export async function removeDuplicateListings(farmerId?: number): Promise<number> {
  const match: any = { status: { $in: FOR_SALE } };
  if (farmerId != null) match.farmerId = farmerId;
  // Cheap first pass in the database: same account, crop, amount and price.
  const groups: any[] = await listings.aggregate([
    { $match: match },
    { $group: { _id: { f: "$farmerId", c: "$cropName", q: "$quantity", p: "$expectedPrice" }, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
  ]);
  let removed = 0;
  for (const g of groups) {
    const rows: any[] = await listings
      .find({ farmerId: g._id.f, cropName: g._id.c, quantity: g._id.q, expectedPrice: g._id.p, status: { $in: FOR_SALE } })
      .sort({ createdAt: 1 })
      .lean();
    const openCounts = new Map<number, number>();
    for (const r of rows) {
      openCounts.set(r.id, await orders.countDocuments({ listingId: r.id, status: { $in: ["pending", "confirmed", "in_transit"] } }));
    }
    const left = [...rows];
    while (left.length > 1) {
      const head = left.shift()!;
      const same = [head, ...left.filter((r) => sameListing(r, head))];
      for (const r of same.slice(1)) left.splice(left.indexOf(r), 1);
      if (same.length < 2) continue;
      const score = (r: any) => (openCounts.get(r.id)! > 0 ? 4 : 0) + (r.images?.length ? 2 : 0) + (r.status === "active" ? 1 : 0);
      const keep = [...same].sort((a, b) => score(b) - score(a) || +new Date(a.createdAt) - +new Date(b.createdAt))[0];
      for (const r of same) {
        if (r.id === keep.id || openCounts.get(r.id)! > 0) continue;
        await listings.updateOne(
          { id: r.id, status: { $in: FOR_SALE } },
          { $set: { status: "removed", removedAt: new Date(), removedReason: `duplicate of #${keep.id}` } },
        );
        removed++;
      }
    }
  }
  if (removed) console.log(`[listings] removed ${removed} duplicate listing(s)${farmerId != null ? ` for farmer #${farmerId}` : ""}`);
  return removed;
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
