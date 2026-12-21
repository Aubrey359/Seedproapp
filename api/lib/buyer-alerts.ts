import { orders, listings, users, cropAlerts } from "@db/schema";
import { sendPush } from "./push";
import { sendWhatsApp } from "../whatsapp/send";
import { displayName } from "./selling-units";
import { countyPoint, kmBetween, sameCounty } from "./county-centers";

const SITE = "https://shambasokoni.com";

// ── Review requests ──────────────────────────────────────────
// Once an order is delivered, ask the buyer (once) to rate the seller:
// a phone notification and a WhatsApp message with a link straight to
// the rating form. Real reviews from real orders build trust fast.
export async function askBuyerForReview(orderId: number): Promise<void> {
  const claim = await orders.findOneAndUpdate(
    { id: orderId, status: "delivered", reviewAskedAt: { $exists: false } },
    { $set: { reviewAskedAt: new Date() } },
  ).lean() as any;
  if (!claim) return;
  const [listing, buyer, seller]: any[] = await Promise.all([
    listings.findOne({ id: claim.listingId }).lean(),
    users.findOne({ id: claim.buyerId }, { id: 1, phone: 1, name: 1 }).lean(),
    users.findOne({ id: claim.farmerId }, { id: 1, name: 1 }).lean(),
  ]);
  const what = listing ? displayName(listing.cropName || "your order", listing.variety) : "your order";
  const who = seller?.name || "the seller";
  const link = `${SITE}/?open=rate&order=${claim.id}`;

  sendPush(
    { userId: claim.buyerId },
    { title: `How was your ${what}?`, body: `Rate ${who} — it takes 10 seconds and helps other buyers.`, url: `/?open=rate&order=${claim.id}`, tag: `rate-${claim.id}` },
  ).catch(() => {});

  if (buyer?.phone) {
    sendWhatsApp(
      buyer.phone,
      `⭐ How was your ${what} from ${who}?\n\nPlease rate them — it takes 10 seconds and helps other buyers choose good farmers:\n${link}`,
    ).catch(() => {});
  }
}

// ── Crop alerts ──────────────────────────────────────────────
// When a listing goes live, tell everyone with a matching crop alert whose
// chosen distance covers the listing's county.
function words(s: string): string {
  return ` ${String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
}

// "avocado" matches "Avocado (Hass)", "avocados", "hass avocado seedlings".
export function cropMatches(alertKey: string, listing: any): boolean {
  const hay = words([listing.cropName, listing.variety, listing.title].filter(Boolean).join(" "));
  const k = words(alertKey).trim();
  if (!k) return false;
  if (hay.includes(` ${k} `) || hay.includes(` ${k}s `) || hay.includes(` ${k}es `)) return true;
  const singular = k.replace(/(es|s)$/, "");
  return singular.length >= 3 && hay.includes(` ${singular}`);
}

export function alertCovers(a: any, listing: any): boolean {
  if (!a.radiusKm) return true;
  if (sameCounty(a.county, listing.location)) return true;
  const from = a.lat != null && a.lng != null ? { lat: a.lat, lng: a.lng } : countyPoint(a.county);
  const to = countyPoint(listing.location);
  if (!from || !to) return false;
  // The listing's place is only known to county level, so allow for the
  // county's size rather than miss a farmer just over the line.
  return kmBetween(from, to) <= a.radiusKm + 15;
}

export async function notifyCropAlerts(listing: any): Promise<number> {
  if (!listing || listing.status !== "active") return 0;
  const all: any[] = await cropAlerts.find({ active: true, userId: { $ne: listing.farmerId } }).lean();
  const hits = all.filter((a) => cropMatches(a.cropKey, listing) && alertCovers(a, listing));
  if (!hits.length) return 0;

  // One message per person, even if two of their alerts match.
  const byUser = new Map<number, any>();
  for (const a of hits) if (!byUser.has(a.userId)) byUser.set(a.userId, a);
  const people: any[] = await users.find({ id: { $in: [...byUser.keys()] } }, { id: 1, phone: 1 }).lean();
  const phoneOf = new Map(people.map((u) => [u.id, u.phone]));

  const name = displayName(listing.cropName || "produce", listing.variety);
  const price = `KSh ${Number(listing.expectedPrice || 0).toLocaleString()}`;
  const link = `${SITE}/l/${listing.id}`;

  await Promise.allSettled([...byUser].map(async ([userId, a]) => {
    await cropAlerts.updateOne({ id: a.id }, { $set: { lastSentAt: new Date() }, $inc: { sentCount: 1 } });
    await sendPush(
      { userId },
      { title: `${name} listed near you`, body: `${price} in ${listing.location}. Tap to see it.`, url: `/l/${listing.id}`, tag: `alert-${listing.id}` },
    ).catch(() => 0);
    const phone = phoneOf.get(userId);
    if (phone) {
      await sendWhatsApp(phone, `🔔 Your alert: *${name}* was just listed in ${listing.location} for ${price}.\n\nSee it: ${link}\n\n(Manage alerts in the Shop on shambasokoni.com.)`).catch(() => false);
    }
  }));
  return byUser.size;
}
