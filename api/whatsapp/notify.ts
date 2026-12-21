// Notify registered buyers when a new listing goes live.
// Runs from both the WhatsApp SELL flow and the website's Sell form, so a
// listing "alerts buyers" no matter which channel created it.
import { users } from "@db/schema";
import { sendWhatsApp } from "./send";
import { displayName, priceForText, qtyText } from "../lib/selling-units";
import { notifyCropAlerts } from "../lib/buyer-alerts";

export async function alertBuyersOfListing(listing: {
  cropName: string;
  quantity: number;
  quantityUnit: string;
  location: string;
  expectedPrice: number;
  variety?: string | null;
  packSize?: number | null;
}): Promise<void> {
  // People who asked to hear about this crop near them.
  notifyCropAlerts(listing).catch((err) => console.error("[crop-alerts]", err));
  const buyers: any[] = await users.find({ userType: "buyer", phone: { $ne: null } }).lean();
  if (!buyers.length) return;

  const text =
    `🆕 New listing on Shamba Sokoni!\n\n` +
    `${qtyText(listing.quantity, listing.quantityUnit)} of *${displayName(listing.cropName, listing.variety)}*\n` +
    `📍 ${listing.location}\n` +
    `💰 KES ${listing.expectedPrice.toLocaleString()} ${(listing.packSize || 1) > 1 ? "for" : "per"} ${priceForText(listing.quantityUnit, listing.packSize || 1)}\n\n` +
    `Reply *PRICES ${listing.cropName.toUpperCase()}* to compare, or contact the farmer via the app.`;

  // Send in parallel; a single failed send shouldn't block the others.
  await Promise.allSettled(buyers.map((b) => sendWhatsApp(b.phone, text)));
}
