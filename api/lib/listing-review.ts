import { listings } from "@db/schema";
import { alertBuyersOfListing } from "../whatsapp/notify";

// Vetting: a listing from a farmer the team hasn't verified waits as
// "pending" until an admin approves it. Verified farmers go live at once.
export function initialListingStatus(user: any): "active" | "pending" {
  return user?.verified ? "active" : "pending";
}

// Called when a farmer becomes verified (by an admin or automatically after
// enough delivered orders): everything they had waiting goes live.
export async function activatePendingListingsOf(farmerId: number): Promise<number> {
  const rows: any[] = await listings.find({ farmerId, status: "pending" }).lean();
  if (!rows.length) return 0;
  await listings.updateMany({ farmerId, status: "pending" }, { $set: { status: "active" } });
  for (const r of rows) alertBuyersOfListing(r).catch(() => {});
  return rows.length;
}
