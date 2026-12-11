// WhatsApp conversation state machine for Shamba Sokoni.
// Stateless per call: loads the farmer (by phone) + their session from MongoDB,
// processes one message, persists the new state, and returns the reply text.
import {
  listings,
  orders,
  marketPrices,
  advisoryMessages,
  botSessions,
  crops,
  disputes,
  users,
  nextSeq,
} from "@db/schema";
import { findOrCreateFarmerByPhone } from "../lib/identity";
import { alertBuyersOfListing } from "./notify";
import { initialListingStatus } from "../lib/listing-review";
import { hasAcceptedSellerTerms, recordSellerTermsAcceptance } from "../lib/seller-terms";
import { generateAdvisoryResponse } from "../advisory-router";
import { sellerRemoveListing, sellerSetStatus, findExistingDuplicate } from "../lib/my-listings";
import { produceSubFor } from "../lib/listing-categories";
import { displayName, parsePrice, priceForText, qtyText, unitIn, unitName, varietiesFor } from "../lib/selling-units";

function titleCase(s: string): string {
  return s.trim().replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}
function numIn(s: string): number {
  const m = s.replace(/[, ]/g, "").match(/\d+/);
  return m ? parseInt(m[0], 10) : 0;
}
function plural(n: number, unit: string): string {
  return qtyText(n, unit);
}
// "KES 50 per kg" or "KES 50 for 3 cobs".
function priceText(price: number, unit: string, packSize = 1): string {
  return `KES ${price.toLocaleString()} ${packSize > 1 ? "for" : "per"} ${priceForText(unit, packSize)}`;
}
// After the crop: ask what type/specification it is (Green maize, Hass...).
function askTypeText(cropName: string): string {
  const opts = varietiesFor(cropName);
  return (
    `Great — selling *${cropName}*. What type is it?\n` +
    (opts.length
      ? opts.map((o, i) => `${i + 1}. ${o}`).join("\n") + `\n\nReply a number, type your own, or *SKIP*.`
      : `Type the variety or grade (e.g. Grade 1, Organic), or reply *SKIP*.`)
  );
}
const QTY_PROMPT =
  `How much do you have? Say the number and how you sell it, e.g. *200 kg*, *600 cobs*, *50 crates*, *30 bunches*, *20 gunia* or *100 pieces*.`;

async function logMsg(userId: number, direction: "incoming" | "outgoing", content: string) {
  // Convention matches the admin tab: "outgoing" = farmer's message, "incoming" = bot reply.
  await advisoryMessages.create({
    id: await nextSeq("advisory_messages"),
    userId,
    direction,
    content,
    messageType: "text",
  });
}

function menu(user: any): string {
  const hi = user?.name ? `, ${user.name}` : "";
  return (
    `👋 Welcome to Shamba Sokoni${hi}!\n\nReply with:\n` +
    `• *SELL* — list produce for sale\n` +
    `• *PRICES* — today's market prices\n` +
    `• *MY LISTINGS* — your listings\n` +
    `• *SOLD 12* / *DELETE 12* — mark listing #12 sold, or remove it\n` +
    `• *MY SALES* — your sales summary\n` +
    `• *LOCATION <town>* — set your area, e.g. LOCATION Nakuru\n` +
    `• *HELP* — show this menu`
  );
}

// Default fallback when a farmer has no location on file yet, or their
// location doesn't match one of the towns we actually have price data for.
const DEFAULT_PRICE_TOWN = "Nairobi";

async function pricesReply(msg: string, user: any): Promise<string> {
  const crop = msg.replace(/^price[s]?/i, "").trim();
  if (crop) {
    const rows = await marketPrices.find({ cropName: new RegExp(crop, "i") }).limit(6).lean();
    if (!rows.length) return `No prices found for "${crop}". Reply PRICES for a summary.`;
    return (
      `📈 ${(rows[0] as any).cropName} prices (KES/kg):\n` +
      rows.map((r: any) => `• ${r.town}: ${r.wholesalePrice} wholesale · ${r.retailPrice} retail`).join("\n")
    );
  }

  // Adapt to the farmer's own location when we have data for it, rather
  // than always showing Nairobi regardless of where they actually farm.
  let town = DEFAULT_PRICE_TOWN;
  let usingFallback = true;
  if (user?.location) {
    const hasLocalPrices = await marketPrices.exists({ town: new RegExp(`^${user.location}$`, "i") });
    if (hasLocalPrices) { town = user.location; usingFallback = false; }
  }

  const rows = await marketPrices.find({ town: new RegExp(`^${town}$`, "i") }).limit(10).lean();
  if (!rows.length) return "Market prices are not available yet.";
  const header = usingFallback && user?.location
    ? `📈 Today in ${town} (KES/kg wholesale) — no price data for ${user.location} yet:`
    : usingFallback
      ? `📈 Today in ${town} (KES/kg wholesale) — reply *LOCATION <your town>* to personalize this:`
      : `📈 Today in ${town} (KES/kg wholesale):`;
  return (
    `${header}\n` +
    rows.map((r: any) => `• ${r.cropName}: ${r.wholesalePrice}`).join("\n") +
    `\n\nReply *PRICES <crop>* for one crop, e.g. PRICES TOMATO.`
  );
}

async function myListingsReply(user: any): Promise<string> {
  const rows = await listings.find({ farmerId: user.id, status: { $ne: "removed" } }).sort({ createdAt: -1 }).limit(10).lean();
  if (!rows.length) return "You have no listings yet. Reply *SELL* to create one.";
  return (
    "🌾 Your listings:\n" +
    rows
      .map((l: any) => `• #${l.id} ${displayName(l.cropName, l.variety)} — ${plural(l.quantity, l.quantityUnit || "kg")}, ${priceText(l.expectedPrice, l.quantityUnit || "kg", l.packSize || 1)} (${l.status})`)
      .join("\n") +
    `\n\nPosted one by mistake? Reply *DELETE* and its number, e.g. *DELETE ${(rows[0] as any).id}*. ` +
    `Sold out? Reply *SOLD ${(rows[0] as any).id}*. To change price or amount, use My Account on shambasokoni.com.`
  );
}

async function mySalesReply(user: any): Promise<string> {
  const allOrders = await orders.find({ farmerId: user.id }).lean();
  if (!allOrders.length) {
    return (
      "📊 You haven't made any sales yet. Reply *SELL* to post your first listing " +
      "and start reaching buyers across Kenya!"
    );
  }
  const delivered = allOrders.filter((o: any) => o.status === "delivered");
  const counted = allOrders.filter((o: any) =>
    ["confirmed", "in_transit", "delivered"].includes(o.status),
  );
  const totalRevenue = counted.reduce((sum: number, o: any) => sum + (o.totalAmount || 0), 0);
  const since = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
    : "you joined";

  return (
    `📊 *Your Sales Summary*\n\n` +
    `Since ${since}:\n` +
    `• Total orders: ${allOrders.length}\n` +
    `• Delivered: ${delivered.length}\n` +
    `• Total sales value: KES ${totalRevenue.toLocaleString()}\n\n` +
    `Reply *MY LISTINGS* to see active listings, or *SELL* to list more.`
  );
}

async function setSession(phone: string, step: string, draft: any) {
  await botSessions.updateOne({ phone }, { $set: { step, draft } });
}

// The "please confirm" message, shown once the photo is in.
function confirmText(user: any, draft: any): string {
  return (
    `Please confirm your listing:\n\n` +
    `📦 ${plural(draft.quantity, draft.quantityUnit)} of *${displayName(draft.cropName, draft.variety)}*\n` +
    `📍 ${draft.location}\n` +
    `💰 ${priceText(draft.expectedPrice, draft.quantityUnit, draft.packSize)}\n` +
    `📷 Photo attached\n\n` +
    (hasAcceptedSellerTerms(user)
      ? `Reply *YES* to publish, or *CANCEL* to discard.`
      : `By replying *YES* you agree to our Seller Terms: you are responsible for your produce and your orders, and Shamba Sokoni is not liable for them. Read them at shambasokoni.com/terms.html#sellers\n\n` +
        `Reply *YES* to agree and publish, or *CANCEL* to discard.`)
  );
}
const PHOTO_UNREADABLE =
  "Sorry, I couldn't open that photo. Please send it again as a normal photo (JPG or PNG), not as a document.";

// `photo`: undefined = a text message; a data URL = the farmer sent a photo
// we could read; null = they sent one we couldn't (wrong type, too big).
async function route(user: any, session: any, msg: string, photo?: string | null): Promise<string> {
  const lower = msg.toLowerCase().trim();
  const step = session.step || "idle";
  const draft = session.draft || {};

  if (lower === "cancel" || lower === "stop") {
    await setSession(session.phone, "idle", {});
    return "Cancelled. Reply *SELL* to list produce, *PRICES* for prices, or *HELP*.";
  }

  // A photo that arrives before we ask for it.
  if (photo !== undefined && step !== "ask_photo" && step !== "confirm") {
    if (photo === null) return PHOTO_UNREADABLE;
    return step === "idle"
      ? "📷 Nice photo! To sell produce, reply *SELL* first. I'll ask for the photo at the end."
      : "📷 Thanks! I'll ask for the photo in a moment. Please answer the question above first.";
  }

  // ── Sell flow ──
  if (step === "ask_crop") {
    draft.cropName = titleCase(msg);
    await setSession(session.phone, "ask_type", draft);
    return askTypeText(draft.cropName);
  }
  if (step === "ask_type") {
    const opts = varietiesFor(draft.cropName);
    const pick = /^\d+$/.test(lower) ? opts[parseInt(lower, 10) - 1] : undefined;
    if (/^\d+$/.test(lower) && !pick) return `Please reply a number from 1 to ${opts.length}, type your own, or *SKIP*.`;
    draft.variety = ["skip", "no", "none", "hapana", "-"].includes(lower) ? null : (pick || msg.trim().slice(0, 40));
    await setSession(session.phone, "ask_qty", draft);
    return (draft.variety ? `*${displayName(draft.cropName, draft.variety)}* 👍 ` : "") + QTY_PROMPT;
  }
  if (step === "ask_qty") {
    const n = numIn(msg);
    if (!n) return "Please send a number, e.g. *200 kg*, *600 cobs* or *50 crates*.";
    draft.quantity = n;
    draft.quantityUnit = unitIn(msg);
    await setSession(session.phone, "ask_location", draft);
    return `Got it — ${plural(n, draft.quantityUnit)}. Where are you? (county or town, e.g. Kandara)`;
  }
  if (step === "ask_location") {
    draft.location = titleCase(msg);
    await setSession(session.phone, "ask_price", draft);
    const u = draft.quantityUnit;
    return (
      `Location: ${draft.location}. What's your price in KES?\n` +
      `• Send *80* for KES 80 per ${u}\n` +
      (u === "kg" ? "" : `• Or *3 for 50* if you sell 3 ${unitName(u, 3)} for KES 50`)
    ).trim();
  }
  if (step === "ask_price") {
    const parsed = parsePrice(msg);
    if (!parsed || parsed.packSize > 1000) return "Please send a price in KES, e.g. *1800*, or *3 for 50*.";
    const p = parsed.price;
    draft.expectedPrice = p;
    draft.packSize = parsed.packSize;
    await setSession(session.phone, "ask_photo", draft);
    return (
      `${priceText(p, draft.quantityUnit, draft.packSize)} 👍\n\n` +
      `Now send a *photo* of your ${displayName(draft.cropName, draft.variety)} 📷\n` +
      `A clear picture of the real produce. Buyers don't buy without seeing it, so every listing needs one.`
    );
  }
  if (step === "ask_photo") {
    if (photo === null) return PHOTO_UNREADABLE;
    if (!photo) {
      return "Please send a *photo* of your produce: tap 📎 or 📷 in WhatsApp and pick a picture. Listings can't be posted without one.\n\nReply *CANCEL* to stop.";
    }
    draft.image = photo;
    await setSession(session.phone, "confirm", draft);
    return confirmText(user, draft);
  }
  if (step === "confirm") {
    if (photo === null) return PHOTO_UNREADABLE;
    if (photo) {
      draft.image = photo;
      await setSession(session.phone, "confirm", draft);
      return "📷 Photo changed.\n\n" + confirmText(user, draft);
    }
    if ((lower === "yes" || lower === "y") && !draft.image) {
      await setSession(session.phone, "ask_photo", draft);
      return "One more thing: send a *photo* of your produce 📷 before we publish.";
    }
    if (lower === "yes" || lower === "y") {
      const dup = await findExistingDuplicate(user.id, draft);
      if (dup) {
        await setSession(session.phone, "idle", {});
        return `You already have this listing (#${dup.id}), so I didn't post it again. Reply *MY LISTINGS* to see it, or *SELL* to list something different.`;
      }
      if (!hasAcceptedSellerTerms(user)) await recordSellerTermsAcceptance(user.id);
      const crop: any = await crops.findOne({ name: draft.cropName }).lean();
      const id = await nextSeq("listings");
      const newListing = {
        id,
        farmerId: user.id,
        cropId: crop?.id ?? 1,
        cropName: draft.cropName,
        quantity: draft.quantity,
        quantityUnit: draft.quantityUnit,
        location: draft.location,
        expectedPrice: draft.expectedPrice,
        variety: draft.variety || undefined,
        packSize: draft.packSize || 1,
        images: [draft.image],
        categorySlug: "produce",
        subcategorySlug: produceSubFor(draft.cropName),
        status: initialListingStatus(user),
      };
      await listings.create(newListing);
      await setSession(session.phone, "idle", {});
      // A farmer's location doesn't change listing-to-listing — piggyback
      // on whatever they enter here so PRICES can adapt to them
      // automatically over time, same as the website's Sell form does.
      await users.updateOne({ id: user.id }, { $set: { location: draft.location } });
      // Fire-and-forget: don't make the farmer wait on however many buyers get notified.
      if (newListing.status === "pending") {
        return (
          `Thanks! Your *${displayName(draft.cropName, draft.variety)}* listing (ref #${id}) has been received. ` +
          `Our team checks new sellers before their produce goes live — we'll publish it once you're verified.\n\n` +
          `Reply *MY LISTINGS* to view, or *SELL* to add another.`
        );
      }
      alertBuyersOfListing(newListing).catch(() => {});
      return (
        `✅ Listed! Your *${displayName(draft.cropName, draft.variety)}* is now live on Shamba Sokoni (ref #${id}). ` +
        `Buyers across Kenya can see it.\n\nReply *MY LISTINGS* to view, or *SELL* to add another.`
      );
    }
    return "Reply *YES* to publish, or *CANCEL* to discard.";
  }

  // ── Idle: top-level commands ──
  if (lower.startsWith("sell")) {
    const rest = msg.replace(/^sell/i, "").trim();
    if (rest) {
      const d = { cropName: titleCase(rest) };
      await setSession(session.phone, "ask_type", d);
      return askTypeText(d.cropName);
    }
    await setSession(session.phone, "ask_crop", {});
    return "What are you selling? (e.g. Tomatoes, Maize, Avocado)";
  }
  if (lower.startsWith("price")) return pricesReply(msg, user);
  if (lower.includes("my listing") || lower === "listings") return myListingsReply(user);
  {
    // "DELETE 12", "remove #12", "futa 12" / "SOLD 12", "imeuzwa 12"
    const m = lower.match(/^(delete|remove|futa|ondoa|sold|imeuzwa|available|unsold)\s*#?\s*(\d+)$/);
    if (m) {
      const id = parseInt(m[2], 10);
      if (["delete", "remove", "futa", "ondoa"].includes(m[1])) {
        const err = await sellerRemoveListing(user.id, id);
        return err ? `${err}` : `🗑️ Listing #${id} removed. Buyers can no longer see it.\n\nReply *MY LISTINGS* to see the rest.`;
      }
      const to = m[1] === "available" || m[1] === "unsold" ? "active" : "sold";
      const err = await sellerSetStatus(user.id, id, to);
      return err
        ? `${err}`
        : to === "sold"
          ? `✅ Listing #${id} marked as sold. Reply *AVAILABLE ${id}* if you have more again.`
          : `✅ Listing #${id} is back on sale.`;
    }
  }
  if (lower.includes("my sales") || lower === "sales" || lower === "analytics") return mySalesReply(user);
  if (lower.startsWith("location")) {
    const town = titleCase(msg.replace(/^location/i, "").trim());
    if (!town) return "Please tell me your town after LOCATION, e.g. *LOCATION Nakuru*.";
    await users.updateOne({ id: user.id }, { $set: { location: town } });
    return `📍 Location set to *${town}*. Reply *PRICES* to see prices for your area.`;
  }
  if (lower.startsWith("dispute")) {
    const reason = msg.replace(/^dispute/i, "").trim();
    if (!reason) {
      return "Please describe the issue after DISPUTE, e.g. *DISPUTE buyer did not pay for my tomatoes*.";
    }
    const id = await nextSeq("disputes");
    await disputes.create({ id, raisedBy: user.id, source: "whatsapp", reason, status: "open" });
    return `📮 Dispute #${id} received. Our team will review it and get back to you.\n\nReply *HELP* for other options.`;
  }
  if (["help", "menu", "hi", "hello", "start", "habari"].indexOf(lower) >= 0) return menu(user);

  // Anything else: treat it as a farming question via the same advisory
  // engine that powers the in-app chat, so WhatsApp gets real crop advice
  // instead of always bouncing back to the main menu.
  const advice = generateAdvisoryResponse(msg);
  let out = advice.content;
  if (advice.metadata?.quickReplies) out += `\n\nReply with: ${advice.metadata.quickReplies.join(", ")}`;
  else if (advice.metadata?.actions) out += `\n\n(${advice.metadata.actions.join(" · ")})`;
  return out;
}

// Entry point: process one inbound message from `phone`, return the reply text.
// `photo` as in route(): undefined for a plain text message.
export async function handleMessage(phone: string, text: string, photo?: string | null): Promise<string> {
  const msg = (text || "").trim();

  // Find or create the farmer by phone (the WhatsApp number is their identity).
  const user = await findOrCreateFarmerByPhone(phone);

  let session: any = await botSessions.findOne({ phone });
  if (!session) session = await botSessions.create({ phone, userId: user.id, step: "idle", draft: {} });

  await logMsg(user.id, "outgoing", photo !== undefined ? `[photo]${msg ? " " + msg : ""}` : msg); // farmer's inbound message
  const reply = await route(user, session, msg, photo);
  await logMsg(user.id, "incoming", reply); // bot's reply
  return reply;
}
