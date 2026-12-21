// Admin dashboard REST API (separate from the tRPC app).
// Every route is gated by the x-admin-key header (env.adminKey).
import { isWhatsAppConfigured } from "./whatsapp/send";
import { isAdminRequest, adminRole, extraAdminEmails, invalidateExtraAdmins, MAX_EXTRA_ADMINS } from "./lib/admin-auth";
import { Hono } from "hono";
import { env } from "./lib/env";
import { connectDb } from "./lib/db";
import {
  mongoose,
  users,
  listings,
  orders,
  mpesaPayments,
  marketPrices,
  advisoryMessages,
  disputes,
  siteSettings,
  crops,
  cropGuides,
  spraySchedules,
  announcements,
  adRequests,
  farmerPosts,
  verificationRequests,
  nextSeq,
  omitMongo,
} from "@db/schema";
import { checkAndFirePriceAlerts } from "./prices-router";
import { activatePendingListingsOf } from "./lib/listing-review";
import { alertBuyersOfListing } from "./whatsapp/notify";
import { removeDuplicateListings } from "./lib/my-listings";
import { z } from "zod";
import { listingCategories, adminAccess } from "@db/schema";
import { getCategories, invalidateCategoryCache } from "./lib/categories-store";
import { DEFAULT_CATEGORIES, UNITS } from "./lib/listing-categories";
import { payoutState, openDisputeOrderIds } from "./lib/payouts";

const SETTINGS_FIELDS = [
  "heroHeadline", "heroSubtext", "whatsappNumber",
  "instagramUrl", "xUrl", "facebookUrl",
  "footerTagline", "footerAddress", "premiumMonthlyPriceKes",
] as const;

const admin = new Hono();

// ── Auth + DB readiness ──────────────────────────────────────
admin.use("*", async (c, next) => {
  if (!(await isAdminRequest(c.req.raw.headers, c.req.query("key")))) {
    return c.json({ error: "Unauthorized — invalid admin key or not an admin account" }, 401);
  }
  await connectDb();
  await next();
});

const dbReady = () => mongoose.connection?.readyState === 1;
// Wrap a handler so a missing DB returns a clean flag instead of a 500.
function guard(handler: (c: any) => Promise<Response>) {
  return async (c: any) => {
    if (!dbReady()) return c.json({ dbConnected: false });
    try {
      return await handler(c);
    } catch (err: any) {
      return c.json({ dbConnected: true, error: String(err?.message ?? err) }, 500);
    }
  };
}

// ── Integration status (no secrets — just shape/presence, so it's safe to
// check whether a given server actually has real credentials loaded rather
// than silently defaulting to sandbox/simulator mode). Auth is already
// handled by the admin.use("*", ...) middleware above. ───────────────────
admin.get("/integrations-status", (c) => {
  const at = env.africastalking;
  return c.json({
    africastalking: {
      env: at.env,
      isProduction: at.env === "production",
      usernameSet: !!at.username,
      apiKeySet: !!at.apiKey,
      apiKeyLength: at.apiKey ? at.apiKey.length : 0,
      senderId: at.senderId || null,
    },
    whatsapp: {
      provider: env.whatsapp.provider || null,
      configured: isWhatsAppConfigured(),
      otpTemplate: env.whatsapp.otpTemplate || null,
    },
  });
});

// Actually sends, but returns Africa's Talking's real response instead of
// swallowing it like sendSms() does in production — lets us see the exact
// rejection reason without server log access. Never echoes the API key.
admin.post("/test-sms", async (c) => {
  const { phone, message } = await c.req.json();
  if (!phone) return c.json({ error: "phone is required" }, 400);

  const at = env.africastalking;
  if (!at.username || !at.apiKey) {
    return c.json({ error: "Africa's Talking is not configured (missing username/apiKey)" }, 400);
  }

  const digits = String(phone).replace(/[^\d+]/g, "");
  const to = digits.startsWith("+254") ? digits
    : digits.startsWith("254") ? "+" + digits
    : digits.startsWith("0") ? "+254" + digits.slice(1)
    : digits.startsWith("+") ? digits : "+" + digits;

  const base = at.env === "production" ? "https://api.africastalking.com" : "https://api.sandbox.africastalking.com";
  const form = new URLSearchParams({ username: at.username, to, message: message || "Shamba Sokoni test message" });
  if (at.senderId) form.set("from", at.senderId);

  const res = await fetch(`${base}/version1/messaging`, {
    method: "POST",
    headers: { apiKey: at.apiKey, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const responseBody = await res.text();

  return c.json({
    request: { base, username: at.username, to, senderId: at.senderId || null },
    httpStatus: res.status,
    responseBody,
  });
});

// ── Overview stats ───────────────────────────────────────────
admin.get(
  "/overview",
  guard(async (c) => {
    const [
      farmers, buyers, verified,
      activeListings, totalListings,
      pendingOrders, totalOrders,
      paidAgg, pendingPayments,
      msgCount, convoUsers, openDisputes, pendingListings, pendingVerifications,
    ] = await Promise.all([
      users.countDocuments({ userType: "farmer" }),
      users.countDocuments({ userType: "buyer" }),
      users.countDocuments({ verified: true }),
      listings.countDocuments({ status: "active" }),
      listings.countDocuments({}),
      orders.countDocuments({ status: "pending" }),
      orders.countDocuments({}),
      mpesaPayments.aggregate([
        { $match: { status: "completed" } },
        { $group: { _id: null, sum: { $sum: "$amount" }, n: { $sum: 1 } } },
      ]),
      mpesaPayments.countDocuments({ status: "pending" }),
      advisoryMessages.countDocuments({}),
      advisoryMessages.distinct("userId"),
      disputes.countDocuments({ status: "open" }),
      listings.countDocuments({ status: "pending" }),
      verificationRequests.countDocuments({ status: "pending" }),
    ]);
    return c.json({
      dbConnected: true,
      stats: {
        farmers, buyers, verified,
        activeListings, totalListings,
        pendingOrders, totalOrders,
        revenue: paidAgg[0]?.sum ?? 0,
        completedPayments: paidAgg[0]?.n ?? 0,
        pendingPayments,
        messages: msgCount,
        conversations: convoUsers.length,
        openDisputes,
        pendingListings,
        pendingVerifications,
      },
    });
  }),
);

// ── Users / farmers ──────────────────────────────────────────
admin.get(
  "/users",
  guard(async (c) => {
    const rows = await users.find({}).sort({ createdAt: -1 }).limit(300).lean();
    return c.json({ dbConnected: true, users: omitMongo(rows) });
  }),
);

admin.post(
  "/users/verify",
  guard(async (c) => {
    const { id, verified } = await c.req.json();
    await users.updateOne({ id: Number(id) }, { $set: { verified: !!verified } });
    // Verifying a farmer publishes everything they had waiting for review.
    const published = verified ? await activatePendingListingsOf(Number(id)) : 0;
    return c.json({ dbConnected: true, ok: true, published });
  }),
);

admin.post(
  "/users/premium",
  guard(async (c) => {
    const { id, premium } = await c.req.json();
    const set: any = { premium: !!premium };
    if (premium) set.verified = true; // premium approval also confers verified status
    await users.updateOne({ id: Number(id) }, { $set: set });
    return c.json({ dbConnected: true, ok: true });
  }),
);

// Editable profile fields only — phone is deliberately excluded since it
// doubles as login identity (unionId is derived from it); changing it here
// would desync WhatsApp/OTP sign-in from the user record.
admin.post(
  "/users/details",
  guard(async (c) => {
    const { id, name, location, ward } = await c.req.json();
    const set: any = {};
    if (name != null) set.name = String(name).trim() || null;
    if (location != null) set.location = String(location).trim() || null;
    if (ward != null) set.ward = String(ward).trim() || null;
    await users.updateOne({ id: Number(id) }, { $set: set });
    return c.json({ dbConnected: true, ok: true });
  }),
);

// ── Listings ─────────────────────────────────────────────────
admin.get(
  "/listings",
  guard(async (c) => {
    const [pending, recent] = await Promise.all([
      listings.find({ status: "pending" }).sort({ createdAt: 1 }).lean(),
      listings.find({ status: { $ne: "pending" } }).sort({ createdAt: -1 }).limit(300).lean(),
    ]);
    const rows = omitMongo([...pending, ...recent]);
    const ids = [...new Set(rows.map((r: any) => r.farmerId))];
    const farmers = await users.find({ id: { $in: ids } }).lean();
    const byId = new Map(farmers.map((f: any) => [f.id, f]));
    return c.json({
      dbConnected: true,
      listings: rows.map((r: any) => {
        const f: any = byId.get(r.farmerId);
        return {
          ...r,
          farmerName: f?.name ?? null,
          farmerPhone: f?.phone ?? null,
          farmerEmail: f?.email ?? null,
          farmerVerified: !!f?.verified,
          farmerSince: f?.createdAt ?? null,
        };
      }),
    });
  }),
);

admin.post(
  "/listings/status",
  guard(async (c) => {
    const { id, status } = await c.req.json();
    if (!["active", "pending", "rejected", "sold", "reserved", "expired", "removed"].includes(status)) {
      return c.json({ error: "Unknown status" }, 400);
    }
    const before: any = await listings.findOneAndUpdate({ id: Number(id) }, { $set: { status } }).lean();
    // Approving a listing that was waiting for review tells interested buyers.
    if (before && before.status === "pending" && status === "active") {
      alertBuyersOfListing({ ...before, status }).catch(() => {});
    }
    return c.json({ dbConnected: true, ok: true });
  }),
);

admin.post(
  "/listings/dedupe",
  guard(async (c) => {
    const removed = await removeDuplicateListings();
    return c.json({ dbConnected: true, ok: true, removed });
  }),
);

// ── Admins ───────────────────────────────────────────────────
// Owners (ADMIN_EMAILS in Render, or the ADMIN_KEY holder) can give up to
// MAX_EXTRA_ADMINS more people admin access by email. Those admins sign in
// with Google and can use everything here except this list.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
admin.get(
  "/admins",
  guard(async (c) => {
    const me = await adminRole(c.req.raw.headers, c.req.query("key"));
    const rows: any[] = await adminAccess.find({}).sort({ createdAt: 1 }).lean();
    return c.json({
      dbConnected: true,
      canManage: me.role === "owner",
      you: me.email || null,
      max: MAX_EXTRA_ADMINS,
      admins: rows.map((r) => ({ email: r.email, addedBy: r.addedBy ?? null, addedAt: r.createdAt })),
    });
  }),
);
admin.post(
  "/admins/add",
  guard(async (c) => {
    const me = await adminRole(c.req.raw.headers, c.req.query("key"));
    if (me.role !== "owner") return c.json({ dbConnected: true, error: "Only the main admin can add admins." }, 403);
    const { email } = await c.req.json().catch(() => ({}));
    const e = String(email || "").trim().toLowerCase();
    if (!EMAIL_RE.test(e) || e.length > 200) return c.json({ dbConnected: true, error: "Enter a valid email address." }, 400);
    if (env.adminEmails.includes(e)) return c.json({ dbConnected: true, error: "That email is already a main admin." }, 400);
    const list = await extraAdminEmails();
    if (list.includes(e)) return c.json({ dbConnected: true, error: "That email is already an admin." }, 400);
    if (list.length >= MAX_EXTRA_ADMINS) return c.json({ dbConnected: true, error: `You can add up to ${MAX_EXTRA_ADMINS} admins. Remove one first.` }, 400);
    await adminAccess.create({ email: e, addedBy: me.email || "admin key" });
    invalidateExtraAdmins();
    return c.json({ dbConnected: true, ok: true });
  }),
);
admin.post(
  "/admins/remove",
  guard(async (c) => {
    const me = await adminRole(c.req.raw.headers, c.req.query("key"));
    if (me.role !== "owner") return c.json({ dbConnected: true, error: "Only the main admin can remove admins." }, 403);
    const { email } = await c.req.json().catch(() => ({}));
    await adminAccess.deleteOne({ email: String(email || "").trim().toLowerCase() });
    invalidateExtraAdmins();
    return c.json({ dbConnected: true, ok: true });
  }),
);

// ── Orders ───────────────────────────────────────────────────
admin.get(
  "/orders",
  guard(async (c) => {
    const rows: any[] = await orders.find({}).sort({ createdAt: -1 }).limit(300).lean();
    // Who bought and who sold, and what — so the team can see at a glance
    // (and search) who placed each order.
    const peopleIds = [...new Set(rows.flatMap((r) => [r.farmerId, r.buyerId]))];
    const listingIds = [...new Set(rows.map((r) => r.listingId))];
    const [people, ls] = (await Promise.all([
      users.find({ id: { $in: peopleIds } }, { id: 1, name: 1, phone: 1, email: 1, location: 1 }).lean(),
      listings.find({ id: { $in: listingIds } }, { id: 1, cropName: 1, quantityUnit: 1 }).lean(),
    ])) as [any[], any[]];
    const pBy = new Map(people.map((p) => [p.id, p]));
    const lBy = new Map(ls.map((l) => [l.id, l]));
    return c.json({
      dbConnected: true,
      orders: (omitMongo(rows) as any[]).map((o) => {
        const b: any = pBy.get(o.buyerId) || {};
        const f: any = pBy.get(o.farmerId) || {};
        const l: any = lBy.get(o.listingId) || {};
        return {
          ...o,
          cropName: l.cropName ?? null, unit: l.quantityUnit ?? null,
          buyerName: b.name ?? null, buyerPhone: b.phone ?? null, buyerEmail: b.email ?? null, buyerLocation: b.location ?? null,
          farmerName: f.name ?? null, farmerPhone: f.phone ?? null,
        };
      }),
    });
  }),
);

admin.post(
  "/orders/status",
  guard(async (c) => {
    const { id, status } = await c.req.json();
    const set: Record<string, unknown> = { status };
    if (status === "delivered") set.deliveredAt = new Date();
    await orders.updateOne({ id: Number(id) }, { $set: set });
    return c.json({ dbConnected: true, ok: true });
  }),
);

// ── Payments ─────────────────────────────────────────────────
admin.get(
  "/payments",
  guard(async (c) => {
    const rows = await mpesaPayments.find({}).sort({ createdAt: -1 }).limit(300).lean();
    return c.json({ dbConnected: true, payments: omitMongo(rows) });
  }),
);

// ── Disputes ─────────────────────────────────────────────────
admin.get(
  "/disputes",
  guard(async (c) => {
    const rows = omitMongo(await disputes.find({}).sort({ createdAt: -1 }).limit(300).lean());
    const ids = [...new Set(rows.map((r: any) => r.raisedBy))];
    const people = await users.find({ id: { $in: ids } }).lean();
    const byId = new Map(people.map((p: any) => [p.id, p]));
    return c.json({
      dbConnected: true,
      disputes: rows.map((r: any) => ({
        ...r,
        raisedByName: byId.get(r.raisedBy)?.name ?? null,
        raisedByPhone: byId.get(r.raisedBy)?.phone ?? null,
      })),
    });
  }),
);

admin.post(
  "/disputes/status",
  guard(async (c) => {
    const { id, status, resolution } = await c.req.json();
    const set: any = { status };
    if (resolution != null) set.resolution = resolution;
    await disputes.updateOne({ id: Number(id) }, { $set: set });
    return c.json({ dbConnected: true, ok: true });
  }),
);

// ── Site content (hero copy, social links, footer text) ──────
admin.get(
  "/settings",
  guard(async (c) => {
    const s: any = await siteSettings.findOne({ key: "main" }).lean();
    const settings: any = {};
    for (const f of SETTINGS_FIELDS) settings[f] = s?.[f] ?? "";
    return c.json({ dbConnected: true, settings });
  }),
);

admin.post(
  "/settings",
  guard(async (c) => {
    const body = await c.req.json();
    const set: any = {};
    for (const f of SETTINGS_FIELDS) {
      if (body[f] != null) set[f] = String(body[f]).trim();
    }
    await siteSettings.updateOne({ key: "main" }, { $set: set }, { upsert: true });
    return c.json({ dbConnected: true, ok: true });
  }),
);

// ── Seller verification requests ─────────────────────────────
admin.get(
  "/verifications",
  guard(async (c) => {
    const [pending, recent] = await Promise.all([
      verificationRequests.find({ status: "pending" }).sort({ id: 1 }).lean(),
      verificationRequests.find({ status: { $ne: "pending" } }).sort({ reviewedAt: -1 }).limit(100).lean(),
    ]);
    const rows: any[] = omitMongo([...pending, ...recent]);
    const ids = [...new Set(rows.map((r) => r.userId))];
    const people: any[] = await users.find({ id: { $in: ids } }).lean();
    const byId = new Map(people.map((p) => [p.id, p]));
    const counts: any[] = await listings.aggregate([
      { $match: { farmerId: { $in: ids } } },
      { $group: { _id: "$farmerId", total: { $sum: 1 }, waiting: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } } } },
    ]);
    const countBy = new Map(counts.map((x) => [x._id, x]));
    return c.json({
      dbConnected: true,
      requests: rows.map((r) => {
        const u: any = byId.get(r.userId) || {};
        const n: any = countBy.get(r.userId) || {};
        return {
          ...r,
          accountName: u.name ?? null, email: u.email ?? null, phone: u.phone ?? null,
          verified: !!u.verified, joined: u.createdAt ?? null,
          listingsTotal: n.total ?? 0, listingsWaiting: n.waiting ?? 0,
        };
      }),
    });
  }),
);

admin.post(
  "/verifications/review",
  guard(async (c) => {
    const { id, decision, note } = await c.req.json();
    if (decision !== "approved" && decision !== "rejected") return c.json({ error: "decision must be approved or rejected" }, 400);
    const r: any = await verificationRequests.findOne({ id: Number(id) }).lean();
    if (!r) return c.json({ error: "Request not found" }, 404);
    await verificationRequests.updateOne(
      { id: r.id },
      { $set: { status: decision, adminNote: String(note || "").trim().slice(0, 300) || undefined, reviewedAt: new Date() } },
    );
    let published = 0;
    if (decision === "approved") {
      await users.updateOne({ id: r.userId }, { $set: { verified: true } });
      published = await activatePendingListingsOf(r.userId);
    }
    return c.json({ dbConnected: true, ok: true, published });
  }),
);

// ── Farmer payouts (payment hold) ────────────────────────────
// Every paid order, with where its money is: held (waiting for delivery),
// due (buyer confirmed, or 24 hours after delivery with no complaint),
// paused (open dispute), paid out, or refunded.
admin.get(
  "/payouts",
  guard(async (c) => {
    const rows: any[] = await orders.find({ paidAt: { $ne: null } }).sort({ paidAt: -1 }).limit(500).lean();
    const disputed = await openDisputeOrderIds(rows.map((r) => r.id));
    const peopleIds = [...new Set(rows.flatMap((r) => [r.farmerId, r.buyerId]))];
    const listingIds = [...new Set(rows.map((r) => r.listingId))];
    const [people, ls] = await Promise.all([
      users.find({ id: { $in: peopleIds } }).lean(),
      listings.find({ id: { $in: listingIds } }, { id: 1, cropName: 1 }).lean(),
    ]);
    const pBy = new Map((people as any[]).map((p) => [p.id, p]));
    const lBy = new Map((ls as any[]).map((l) => [l.id, l]));
    return c.json({
      dbConnected: true,
      orders: rows.map((o) => {
        const f: any = pBy.get(o.farmerId) || {};
        const b: any = pBy.get(o.buyerId) || {};
        return {
          id: o.id, totalAmount: o.totalAmount, quantity: o.quantity, status: o.status,
          cropName: (lBy.get(o.listingId) as any)?.cropName ?? "Produce",
          farmerId: o.farmerId, farmerName: f.name ?? null, farmerPhone: f.phone ?? null,
          buyerName: b.name ?? null, buyerPhone: b.phone ?? null,
          paidAt: o.paidAt, deliveredAt: o.deliveredAt ?? null, buyerConfirmedAt: o.buyerConfirmedAt ?? null,
          payoutPaidAt: o.payoutPaidAt ?? null, payoutRef: o.payoutRef ?? null, payoutNote: o.payoutNote ?? null,
          refundedAt: o.refundedAt ?? null,
          state: payoutState(o, disputed),
        };
      }),
    });
  }),
);

admin.post(
  "/payouts/mark-paid",
  guard(async (c) => {
    const { orderIds, ref, note } = await c.req.json();
    const ids = (Array.isArray(orderIds) ? orderIds : []).map(Number).filter(Boolean);
    if (!ids.length) return c.json({ error: "No orders given" }, 400);
    if (!String(ref || "").trim()) return c.json({ error: "Enter the M-Pesa code (or other reference) of the payment to the farmer" }, 400);
    const rows: any[] = await orders.find({ id: { $in: ids } }).lean();
    const disputed = await openDisputeOrderIds(ids);
    const bad = rows.filter((o) => !["due", "held"].includes(payoutState(o, disputed)));
    if (bad.length || rows.length !== ids.length) {
      return c.json({ error: "Some orders can't be paid out (not paid by the buyer, under dispute, refunded or already paid out): #" + bad.map((o) => o.id).join(", #") }, 400);
    }
    await orders.updateMany(
      { id: { $in: ids } },
      { $set: { payoutPaidAt: new Date(), payoutRef: String(ref).trim().slice(0, 60), payoutNote: String(note || "").trim().slice(0, 300) || undefined } },
    );
    return c.json({ dbConnected: true, ok: true });
  }),
);

admin.post(
  "/payouts/refund",
  guard(async (c) => {
    const { orderId, ref, note } = await c.req.json();
    const o: any = await orders.findOne({ id: Number(orderId) }).lean();
    if (!o) return c.json({ error: "Order not found" }, 404);
    if (o.payoutPaidAt) return c.json({ error: "The farmer has already been paid for this order" }, 400);
    if (!o.paidAt) return c.json({ error: "This order was never paid" }, 400);
    await orders.updateOne(
      { id: o.id },
      { $set: { refundedAt: new Date(), status: "cancelled", payoutRef: String(ref || "").trim().slice(0, 60) || undefined, payoutNote: String(note || "").trim().slice(0, 300) || undefined } },
    );
    // Close any open dispute on the order: it has been settled by the refund.
    await disputes.updateMany({ orderId: o.id, status: "open" }, { $set: { status: "resolved", resolution: "Buyer refunded" } });
    return c.json({ dbConnected: true, ok: true });
  }),
);

// ── Market prices ────────────────────────────────────────────
// Prices are entered by hand from the markets (stored per kg). Each crop +
// market has one row per day; the trend is always worked out from the
// previous day's wholesale price for that crop at that market.
async function computeTrend(cropName: string, town: string, priceDate: string, wholesalePrice: number) {
  const prev: any = await marketPrices
    .findOne({ cropName, town, priceDate: { $lt: priceDate } })
    .sort({ priceDate: -1 })
    .lean();
  if (!prev?.wholesalePrice) return { trend: "stable" as const, trendPercent: 0 };
  const pct = Math.round(((wholesalePrice - prev.wholesalePrice) / prev.wholesalePrice) * 1000) / 10;
  return { trend: pct > 0 ? ("up" as const) : pct < 0 ? ("down" as const) : ("stable" as const), trendPercent: Math.abs(pct) };
}

admin.get(
  "/prices",
  guard(async (c) => {
    const rows = await marketPrices.find({}).sort({ priceDate: -1, town: 1, cropName: 1 }).limit(200).lean();
    const [cropNames, towns] = await Promise.all([crops.distinct("name"), marketPrices.distinct("town")]);
    return c.json({ dbConnected: true, prices: omitMongo(rows), crops: cropNames, towns });
  }),
);

admin.post(
  "/prices/add",
  guard(async (c) => {
    const body = await c.req.json();
    const cropName = String(body.cropName || "").trim();
    const town = String(body.town || "").trim();
    const wholesalePrice = Number(body.wholesalePrice);
    const retailPrice = Number(body.retailPrice);
    const priceDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.priceDate || ""))
      ? String(body.priceDate)
      : new Date().toISOString().split("T")[0];
    const source = String(body.source || "").trim().slice(0, 120) || "Shamba Sokoni team";
    if (!cropName || !town) return c.json({ error: "Crop and market are required" }, 400);
    if (!(wholesalePrice > 0) || !(retailPrice > 0)) return c.json({ error: "Enter wholesale and retail prices above 0" }, 400);

    const crop: any = await crops.findOne({ name: new RegExp(`^${cropName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") }).lean();
    const name = crop?.name || cropName;
    const trend = await computeTrend(name, town, priceDate, wholesalePrice);
    const set = { cropId: crop?.id ?? 0, cropName: name, town, wholesalePrice, retailPrice, priceDate, source, ...trend };

    const existing: any = await marketPrices.findOne({ cropName: name, town, priceDate }).lean();
    if (existing) {
      await marketPrices.updateOne({ id: existing.id }, { $set: set });
    } else {
      let id = await nextSeq("market_prices");
      // ids 1–60 belonged to the old seeded demo prices; never reuse them.
      while (id <= 60 || (await marketPrices.exists({ id }))) id = await nextSeq("market_prices");
      await marketPrices.create({ id, ...set });
    }
    checkAndFirePriceAlerts(name, wholesalePrice, retailPrice).catch(() => {});
    return c.json({ dbConnected: true, ok: true, updated: !!existing });
  }),
);

admin.post(
  "/prices",
  guard(async (c) => {
    const { id, wholesalePrice, retailPrice } = await c.req.json();
    const row: any = await marketPrices.findOne({ id: Number(id) }).lean();
    if (!row) return c.json({ error: "Price not found" }, 404);
    const set: any = {};
    if (wholesalePrice != null && Number(wholesalePrice) > 0) set.wholesalePrice = Number(wholesalePrice);
    if (retailPrice != null && Number(retailPrice) > 0) set.retailPrice = Number(retailPrice);
    Object.assign(set, await computeTrend(row.cropName, row.town, row.priceDate, set.wholesalePrice ?? row.wholesalePrice));
    const updated: any = await marketPrices.findOneAndUpdate({ id: row.id }, { $set: set }, { new: true }).lean();
    if (updated) {
      // Fire-and-forget, same convention as other notification sends —
      // a slow/failed SMS shouldn't hold up the admin's save.
      checkAndFirePriceAlerts(updated.cropName, updated.wholesalePrice, updated.retailPrice).catch(() => {});
    }
    return c.json({ dbConnected: true, ok: true });
  }),
);

admin.post(
  "/prices/delete",
  guard(async (c) => {
    const { id } = await c.req.json();
    await marketPrices.deleteOne({ id: Number(id) });
    return c.json({ dbConnected: true, ok: true });
  }),
);

// ── My Farm: crop guides + task schedules (only 4 of 12 crops are
// seeded with real content — this is how the team extends coverage to
// the rest without a code deploy) ────────────────────────────
admin.get(
  "/crop-guides",
  guard(async (c) => {
    const [cropRows, guideRows, scheduleRows] = await Promise.all([
      crops.find({}).sort({ name: 1 }).lean(),
      cropGuides.find({}).sort({ cropId: 1, stageOrder: 1 }).lean(),
      spraySchedules.find({}).sort({ cropId: 1, dayFrom: 1 }).lean(),
    ]);
    return c.json({
      dbConnected: true,
      crops: omitMongo(cropRows),
      guides: omitMongo(guideRows),
      schedules: omitMongo(scheduleRows),
    });
  }),
);

admin.post(
  "/crop-guides/save",
  guard(async (c) => {
    const body = await c.req.json();
    const toLines = (s: any) => String(s ?? "").split("\n").map((x: string) => x.trim()).filter(Boolean);
    const set = {
      cropId: Number(body.cropId),
      stage: String(body.stage ?? "").trim(),
      stageOrder: Number(body.stageOrder),
      dayFrom: Number(body.dayFrom),
      dayTo: body.dayTo === "" || body.dayTo == null ? undefined : Number(body.dayTo),
      title: String(body.title ?? "").trim(),
      description: String(body.description ?? "").trim(),
      tasks: toLines(body.tasks),
      tips: toLines(body.tips),
      warnings: toLines(body.warnings),
    };
    if (body.id) {
      await cropGuides.updateOne({ id: Number(body.id) }, { $set: set });
    } else {
      const id = await nextSeq("crop_guides");
      await cropGuides.create({ id, ...set });
    }
    return c.json({ dbConnected: true, ok: true });
  }),
);

admin.post(
  "/crop-guides/delete",
  guard(async (c) => {
    const { id } = await c.req.json();
    await cropGuides.deleteOne({ id: Number(id) });
    return c.json({ dbConnected: true, ok: true });
  }),
);

admin.post(
  "/spray-schedules/save",
  guard(async (c) => {
    const body = await c.req.json();
    const set = {
      cropId: Number(body.cropId),
      stage: String(body.stage ?? "").trim(),
      dayFrom: Number(body.dayFrom),
      dayTo: Number(body.dayTo),
      activityType: body.activityType,
      productName: body.productName ? String(body.productName).trim() : undefined,
      dosage: body.dosage ? String(body.dosage).trim() : undefined,
      // Structured rate for the fertilizer calculator — distinct from the
      // free-text dosage above. Left unset (not zero) when blank, since
      // "no rate" and "zero kg/acre" mean very different things here.
      ratePerAcreKg: body.ratePerAcreKg === "" || body.ratePerAcreKg == null ? undefined : Number(body.ratePerAcreKg),
      instructions: String(body.instructions ?? "").trim(),
    };
    if (body.id) {
      await spraySchedules.updateOne({ id: Number(body.id) }, { $set: set });
    } else {
      const id = await nextSeq("spray_schedules");
      await spraySchedules.create({ id, ...set });
    }
    return c.json({ dbConnected: true, ok: true });
  }),
);

admin.post(
  "/spray-schedules/delete",
  guard(async (c) => {
    const { id } = await c.req.json();
    await spraySchedules.deleteOne({ id: Number(id) });
    return c.json({ dbConnected: true, ok: true });
  }),
);

// ── Blog page: fertilizer ads + agricultural events ───────────
// The admin view intentionally shows everything (including inactive/past
// entries) so they can be re-activated or cleaned up — only the public
// announcements.list query hides inactive entries and past events.
admin.get(
  "/announcements",
  guard(async (c) => {
    const rows = await announcements.find({}).sort({ createdAt: -1 }).lean();
    return c.json({ dbConnected: true, announcements: omitMongo(rows) });
  }),
);

admin.post(
  "/announcements/save",
  guard(async (c) => {
    const body = await c.req.json();
    const set: any = {
      type: body.type === "event" ? "event" : "ad",
      title: String(body.title ?? "").trim(),
      description: String(body.description ?? "").trim(),
      imageUrl: body.imageUrl ? String(body.imageUrl).trim() : undefined,
      sponsorName: body.sponsorName ? String(body.sponsorName).trim() : undefined,
      ctaLabel: body.ctaLabel ? String(body.ctaLabel).trim() : undefined,
      ctaUrl: body.ctaUrl ? String(body.ctaUrl).trim() : undefined,
      eventDate: body.eventDate ? new Date(body.eventDate) : undefined,
      eventLocation: body.eventLocation ? String(body.eventLocation).trim() : undefined,
      active: body.active !== "false" && body.active !== false,
    };
    if (body.id) {
      await announcements.updateOne({ id: Number(body.id) }, { $set: set });
    } else {
      const id = await nextSeq("announcements");
      await announcements.create({ id, ...set });
    }
    return c.json({ dbConnected: true, ok: true });
  }),
);

// ── Listing categories (what can be sold, and what the Sell form asks) ──
const slugRe = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const txt = (max: number) => z.string().trim().max(max);
const fieldSchema = z.object({
  key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,30}$/, "Field keys are letters and numbers, e.g. bagWeight"),
  label: txt(80).min(1),
  type: z.enum(["text", "number", "select", "yesno", "textarea", "date"]),
  options: z.array(txt(60).min(1)).max(40).optional(),
  required: z.boolean().optional(),
  placeholder: txt(80).optional(),
  hint: txt(160).optional(),
  suffix: txt(20).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  onlyFor: z.array(z.string().regex(slugRe)).max(60).optional(),
  notFor: z.array(z.string().regex(slugRe)).max(60).optional(),
  showIf: z.object({ key: z.string().max(31), values: z.array(txt(60)).max(20) }).optional(),
  optional: z.boolean().optional(),
  filter: z.boolean().optional(),
  card: z.boolean().optional(),
  yesLabel: txt(40).optional(),
}).refine((f) => f.type !== "select" || (f.options && f.options.length > 0), { message: "A select field needs options" });
const unitName = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9 .\-/()]{0,19}$/, "Unit names are short, e.g. 50 kg bag");
const categorySchema = z.object({
  slug: z.string().regex(slugRe, "Slug: lowercase letters, numbers and dashes"),
  name: txt(60).min(2),
  short: txt(80).optional(),
  icon: z.string().regex(/^[a-z0-9-]{1,30}$/).optional(),
  order: z.number().int().min(0).max(999).optional(),
  active: z.boolean().optional(),
  productLabel: txt(40).optional(),
  productPlaceholder: txt(60).optional(),
  variety: z.object({ label: txt(40).min(1), placeholder: txt(60).optional() }).nullable().optional(),
  units: z.array(unitName).min(1).max(30),
  customUnit: z.boolean().optional(),
  packPricing: z.boolean().optional(),
  minOrder: z.boolean().optional(),
  quantityLabel: txt(80).optional(),
  priceLabel: txt(60).optional(),
  unitLabel: txt(40).optional(),
  descriptionPlaceholder: txt(160).optional(),
  subcategories: z.array(z.object({
    slug: z.string().regex(slugRe),
    name: txt(60).min(1),
    products: z.array(txt(60).min(1)).max(80).optional(),
    units: z.array(unitName).max(30).optional(),
    defaults: z.record(z.string().max(31), txt(60)).optional(),
  })).min(1).max(60),
  fields: z.array(fieldSchema).max(40),
}).superRefine((c, ctx) => {
  const subs = c.subcategories.map((s) => s.slug);
  if (new Set(subs).size !== subs.length) ctx.addIssue({ code: "custom", message: "Two subcategories have the same slug" });
  const keys = c.fields.map((f) => f.key);
  if (new Set(keys).size !== keys.length) ctx.addIssue({ code: "custom", message: "Two fields have the same key" });
});

admin.get(
  "/listing-categories",
  guard(async (c) => {
    const rows = await getCategories(true);
    const counts: any[] = await listings.aggregate([
      { $match: { status: { $ne: "removed" } } },
      { $group: { _id: "$categorySlug", n: { $sum: 1 } } },
    ]);
    return c.json({
      dbConnected: true,
      categories: rows,
      units: UNITS,
      defaults: DEFAULT_CATEGORIES.map((d) => d.slug),
      counts: Object.fromEntries(counts.map((x) => [x._id || "produce", x.n])),
    });
  }),
);

admin.post(
  "/listing-categories/save",
  guard(async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = categorySchema.safeParse(body);
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      return c.json({ error: `${i.path.join(".") || "category"}: ${i.message}` }, 400);
    }
    const def = parsed.data;
    await listingCategories.updateOne(
      { slug: def.slug },
      { $set: { slug: def.slug, name: def.name, def, order: def.order ?? 99, active: def.active !== false } },
      { upsert: true },
    );
    invalidateCategoryCache();
    return c.json({ dbConnected: true, ok: true });
  }),
);

// Puts a built-in category back to how it ships (undoes admin edits).
admin.post(
  "/listing-categories/reset",
  guard(async (c) => {
    const { slug } = await c.req.json();
    const d = DEFAULT_CATEGORIES.find((x) => x.slug === slug);
    if (!d) return c.json({ error: "Only built-in categories can be reset" }, 400);
    await listingCategories.updateOne({ slug }, { $set: { name: d.name, def: d, order: d.order ?? 99, active: true } }, { upsert: true });
    invalidateCategoryCache();
    return c.json({ dbConnected: true, ok: true });
  }),
);

// "Subscribe to advertise" requests from the Blog page.
admin.get(
  "/ad-requests",
  guard(async (c) => {
    const rows = await adRequests.find({}).sort({ createdAt: -1 }).limit(200).lean();
    return c.json({ dbConnected: true, requests: omitMongo(rows) });
  }),
);

admin.post(
  "/ad-requests/status",
  guard(async (c) => {
    const { id, status } = await c.req.json();
    if (status === "delete") await adRequests.deleteOne({ id: Number(id) });
    else if (["new", "contacted", "done"].includes(status)) await adRequests.updateOne({ id: Number(id) }, { $set: { status } });
    else return c.json({ error: "Bad status" }, 400);
    return c.json({ dbConnected: true, ok: true });
  }),
);

admin.post(
  "/announcements/delete",
  guard(async (c) => {
    const { id } = await c.req.json();
    await announcements.deleteOne({ id: Number(id) });
    return c.json({ dbConnected: true, ok: true });
  }),
);

// Farmer Updates feed — moderation only (view + delete). Posts are
// farmer-authored, not admin-authored, so there's no save/edit endpoint.
admin.get(
  "/farmer-posts",
  guard(async (c) => {
    const rows = await farmerPosts.find({}).sort({ createdAt: -1 }).limit(200).lean();
    const farmerIds = [...new Set(rows.map((r: any) => r.farmerId))];
    const farmerRows = farmerIds.length ? await users.find({ id: { $in: farmerIds } }).lean() : [];
    const farmerMap = new Map(farmerRows.map((f: any) => [f.id, f]));
    const enriched = rows.map((r: any) => ({ ...r, farmerName: farmerMap.get(r.farmerId)?.name ?? "Farmer" }));
    return c.json({ dbConnected: true, posts: omitMongo(enriched) });
  }),
);

admin.post(
  "/farmer-posts/delete",
  guard(async (c) => {
    const { id } = await c.req.json();
    await farmerPosts.deleteOne({ id: Number(id) });
    return c.json({ dbConnected: true, ok: true });
  }),
);

// ── WhatsApp bot: conversations + status ─────────────────────
admin.get(
  "/whatsapp",
  guard(async (c) => {
    // Group advisory messages (the WhatsApp-style chat model) by user.
    const convos = await advisoryMessages.aggregate([
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: "$userId",
          messages: { $sum: 1 },
          lastMessage: { $first: "$content" },
          lastAt: { $first: "$createdAt" },
        },
      },
      { $sort: { lastAt: -1 } },
      { $limit: 100 },
    ]);
    const ids = convos.map((x: any) => x._id);
    const people = await users.find({ id: { $in: ids } }).lean();
    const byId = new Map(people.map((p: any) => [p.id, p]));
    return c.json({
      dbConnected: true,
      bot: {
        // The WhatsApp Business API channel is not wired yet — surfaced so the
        // dashboard shows status. Set WHATSAPP_* env vars when the bot is built.
        provider: env_get("WHATSAPP_PROVIDER") || null,
        connected: !!env_get("WHATSAPP_TOKEN"),
        number: env_get("WHATSAPP_NUMBER") || null,
      },
      conversations: convos.map((x: any) => ({
        userId: x._id,
        name: byId.get(x._id)?.name ?? null,
        phone: byId.get(x._id)?.phone ?? null,
        messages: x.messages,
        lastMessage: x.lastMessage,
        lastAt: x.lastAt,
      })),
    });
  }),
);

admin.get(
  "/whatsapp/messages",
  guard(async (c) => {
    const userId = Number(c.req.query("userId"));
    const rows = await advisoryMessages
      .find({ userId })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();
    return c.json({ dbConnected: true, messages: omitMongo(rows) });
  }),
);

function env_get(name: string): string {
  return process.env[name] ?? "";
}

export default admin;
