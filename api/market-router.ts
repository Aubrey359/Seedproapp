import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, publicQuery, authedQuery } from "./middleware";
import { listings, orders, crops, users, ratings, disputes, nextSeq, omitMongo, mpesaPayments, paypalPayments, pesapalPayments } from "@db/schema";
import { CURRENCY } from "@contracts/kenya";
import { normalizeKenyanPhone, isKenyanMobile } from "./lib/identity";
import { alertBuyersOfListing } from "./whatsapp/notify";
import { isPremiumActive } from "./lib/premium";
import { initialListingStatus } from "./lib/listing-review";
import { requireSellerTerms } from "./lib/seller-terms";
import { payoutState, openDisputeOrderIds, maybeAutoVerifyFarmer } from "./lib/payouts";
import { checkRateLimit } from "./lib/rate-limit";
import { isSafeImageDataUrl } from "./lib/avatar";
import { findExistingDuplicate, removeDuplicateListings, sellerSetStatus, sellerRemoveListing } from "./lib/my-listings";
import { UNITS, validateListingInput, ListingInputError, produceSubFor, unitPlural } from "./lib/listing-categories";
import { getCategories, getCategory } from "./lib/categories-store";

// Per-user limits so one account can't flood the marketplace.
// Every listing needs one real photo of the produce (a small JPEG/PNG/WebP
// the browser has already shrunk). Buyers don't trust listings without one.
const listingPhotos = z
  .array(
    z.string().refine((s) => isSafeImageDataUrl(s), { message: "Photo must be a JPG, PNG or WebP under ~300 KB" }),
  )
  .min(1, { message: "Please add a photo of what you're selling" })
  .max(6, { message: "You can add up to 6 photos" });

// The category-specific parts of a listing, shared by create and edit.
const categoryFields = {
  categorySlug: z.string().trim().max(40).optional(),
  subcategorySlug: z.string().trim().max(40).optional(),
  title: z.string().trim().max(80).optional(),
  specs: z.record(z.string().max(40), z.union([z.string().max(500), z.number()])).optional(),
  minOrder: z.number().int().min(1).max(1_000_000).nullable().optional(),
  subCounty: z.string().trim().max(60).optional(),
  ward: z.string().trim().max(60).optional(),
  exactLocation: z.string().trim().max(120).optional(),
};

// Checks the category, unit and specs against the category's record and
// returns the cleaned fields to store. Old clients that send no category
// are treated as farm produce, as before.
async function categoryPartsFor(input: {
  categorySlug?: string; subcategorySlug?: string; cropName: string; quantityUnit: string; packSize?: number;
  minOrder?: number | null; specs?: Record<string, unknown>; variety?: string | null;
}) {
  if (!input.categorySlug) {
    return {
      categorySlug: "produce", subcategorySlug: produceSubFor(input.cropName), specs: {},
      quantityUnit: input.quantityUnit, packSize: input.packSize ?? 1, minOrder: null as number | null, variety: input.variety || undefined,
    };
  }
  const cat = await getCategory(input.categorySlug);
  if (!cat || cat.active === false) throw new TRPCError({ code: "BAD_REQUEST", message: "Please choose what you're selling from the list." });
  try {
    const v = validateListingInput(cat, input);
    return { categorySlug: cat.slug, ...v, variety: cat.variety ? (input.variety || undefined) : undefined };
  } catch (e) {
    if (e instanceof ListingInputError) throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
    throw e;
  }
}

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").slice(0, 60);
}

function checkMinOrder(listing: any, quantity: number) {
  const min = Number(listing.minOrder) || 1;
  if (quantity < min) {
    const what = listing.title || listing.cropName;
    const unit = (listing.packSize ?? 1) > 1 ? `packs of ${listing.packSize}` : unitPlural(listing.quantityUnit || "kg", min);
    throw new TRPCError({ code: "BAD_REQUEST", message: `The minimum order for ${what} is ${min} ${unit}.` });
  }
}

// Phone notification to the farmer when someone orders their produce.
function limit(key: string, max: number, windowMs: number, what: string) {
  if (!checkRateLimit(key, max, windowMs)) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Too many ${what} in a short time. Please wait a while and try again.` });
  }
}

// Farmers earn the verified-seller badge automatically once buyers have
// confirmed enough real deliveries (see lib/payouts.ts).

// Attach farmer info to a listing row (replaces the old SQL leftJoin on users).
function withFarmer(r: any, f: any, extra: "card" | "detail") {
  const base = {
    id: r.id,
    farmerId: r.farmerId,
    cropId: r.cropId,
    cropName: r.cropName,
    variety: r.variety ?? null,
    quantity: r.quantity,
    quantityUnit: r.quantityUnit,
    packSize: r.packSize ?? 1,
    location: r.location,
    harvestDate: r.harvestDate ?? null,
    expectedPrice: r.expectedPrice,
    currency: r.currency,
    description: r.description ?? null,
    images: r.images ?? [],
    status: r.status,
    categorySlug: r.categorySlug || "produce",
    subcategorySlug: r.subcategorySlug || null,
    title: r.title || null,
    specs: r.specs || {},
    minOrder: r.minOrder || null,
    subCounty: r.subCounty || null,
    ward: r.ward || null,
    exactLocation: r.exactLocation || null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    farmerName: f?.name ?? null,
    farmerRating: f?.rating ?? null,
    farmerVerified: f?.verified ?? null,
    farmerPremium: f?.premium ?? null,
  };
  // farmerPhone is on cards too so the 💬 button can open WhatsApp straight
  // to the seller. It is the same number /farmers and farmerProfile already
  // return publicly for the "Message" button.
  return extra === "card"
    ? { ...base, farmerAvatar: f?.avatar ?? null, farmerPhone: f?.phone ?? null }
    : { ...base, farmerPhone: f?.phone ?? null };
}

export const marketRouter = createRouter({
  // What can be sold: categories (with their fields and units) for the
  // Sell form, Shop filters and product cards.
  categories: publicQuery.query(async () => ({ categories: await getCategories(), units: UNITS })),

  // ─── Listings ───
  list: publicQuery
    .input(
      z
        .object({
          cropType: z.string().optional(),
          location: z.string().optional(),
          category: z.string().optional(),
          subcategory: z.string().optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const filter: any = { status: "active" };
      if (input?.cropType && input.cropType !== "all") filter.cropName = input.cropType;
      if (input?.location) filter.location = { $regex: escapeRegex(input.location), $options: "i" };
      if (input?.category && input.category !== "all") {
        filter.categorySlug = input.category === "produce" ? { $in: ["produce", null] } : input.category;
      }
      if (input?.subcategory) filter.subcategorySlug = input.subcategory;
      if (input?.search) {
        const q = { $regex: escapeRegex(input.search), $options: "i" };
        filter.$or = [{ cropName: q }, { variety: q }, { title: q }, { location: q }, { description: q }];
      }

      const rows = await listings.find(filter).sort({ createdAt: -1 }).lean();
      const farmerIds = [...new Set(rows.map((r: any) => r.farmerId))];
      const farmers = await users.find({ id: { $in: farmerIds } }).lean();
      const byId = new Map(farmers.map((f: any) => [f.id, f]));
      const favSet = new Set(ctx.user?.favoriteListingIds ?? []);
      const withFarmers = rows.map((r: any) => ({ ...withFarmer(r, byId.get(r.farmerId), "card"), isFavorited: favSet.has(r.id) }));

      // Verified sellers first, then premium within each group. Array.sort
      // is stable, so listings keep their newest-first order within a tier.
      const rank = (x: any) => (x.farmerVerified ? 2 : 0) + (x.farmerPremium ? 1 : 0);
      return withFarmers.sort((a: any, b: any) => rank(b) - rank(a));
    }),

  getById: publicQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const r: any = await listings.findOne({ id: input.id }).lean();
      if (!r) return null;
      // Listings waiting for review (or rejected) are only visible to their seller; removed ones to nobody.
      if (r.status === "removed") return null;
      if ((r.status === "pending" || r.status === "rejected") && ctx.user?.id !== r.farmerId) return null;
      const f: any = await users.findOne({ id: r.farmerId }).lean();
      return withFarmer(r, f, "detail");
    }),

  // "Farmer Next Door" — real verified farmers with real listing counts (via
  // aggregation, not a hardcoded number), for a homepage discovery section.
  // Sorting by the buyer's chosen location happens client-side, same as the
  // Shop page's "near me" sort — no separate server-side geo logic to keep
  // in sync with it.
  // Real numbers for the homepage stats strip — counted from the database,
  // never hard-coded. "Traded" is money actually received for orders.
  publicStats: publicQuery.query(async () => {
    const sumOf = async (model: any, field: string, match: Record<string, unknown>) => {
      const r = await model.aggregate([{ $match: match }, { $group: { _id: null, t: { $sum: "$" + field } } }]);
      return r[0]?.t ?? 0;
    };
    const [farmers, activeListings, counties, mpesa, paypal, pesapal] = await Promise.all([
      users.countDocuments({ userType: "farmer" }),
      listings.countDocuments({ status: "active" }),
      listings.distinct("location", { status: "active" }),
      sumOf(mpesaPayments, "amount", { status: "completed", purpose: "order" }),
      sumOf(paypalPayments, "amountKes", { status: "completed" }),
      sumOf(pesapalPayments, "amount", { status: "completed" }),
    ]);
    return {
      farmers,
      listings: activeListings,
      counties: counties.filter(Boolean).length,
      tradedKes: Math.round(mpesa + paypal + pesapal),
    };
  }),

  nearbyFarmers: publicQuery.query(async () => {
    const farmers = await users.find({ userType: "farmer", verified: true }).lean();
    const farmerIds = farmers.map((f: any) => f.id);
    const counts = await listings.aggregate([
      { $match: { farmerId: { $in: farmerIds }, status: "active" } },
      { $group: { _id: "$farmerId", n: { $sum: 1 } } },
    ]);
    const countMap = new Map(counts.map((c: any) => [c._id, c.n]));
    return farmers.map((f: any) => ({
      id: f.id,
      name: f.name,
      location: f.location,
      ward: f.ward ?? null,
      avatar: f.avatar ?? null,
      rating: f.rating ?? 0,
      reviewCount: f.reviewCount ?? 0,
      listingCount: countMap.get(f.id) ?? 0,
      phone: f.phone ?? null,
      premium: !!f.premium,
    }));
  }),

  // A farmer's own shop — their profile plus every active listing they
  // have, in the same shape market.list already returns (reuses
  // withFarmer) so the frontend can render these with its existing
  // product-card code unchanged. Not gated on `verified` like
  // nearbyFarmers — a brand-new farmer's listings already show in the
  // main Shop grid, so their shop page should be reachable too.
  farmerProfile: publicQuery
    .input(z.object({ farmerId: z.number() }))
    .query(async ({ ctx, input }) => {
      const farmer: any = await users.findOne({ id: input.farmerId }).lean();
      if (!farmer) return null;

      const rows = await listings
        .find({ farmerId: input.farmerId, status: "active" })
        .sort({ createdAt: -1 })
        .lean();
      const favSet = new Set(ctx.user?.favoriteListingIds ?? []);

      return {
        id: farmer.id,
        name: farmer.name ?? "Farmer",
        avatar: farmer.avatar ?? null,
        location: farmer.location ?? null,
        ward: farmer.ward ?? null,
        rating: farmer.rating ?? 0,
        reviewCount: farmer.reviewCount ?? 0,
        verified: !!farmer.verified,
        premium: !!farmer.premium,
        phone: farmer.phone ?? null,
        listings: rows.map((r: any) => ({ ...withFarmer(r, farmer, "card"), isFavorited: favSet.has(r.id) })),
      };
    }),

  create: authedQuery
    .input(
      z.object({
        cropName: z.string().min(1),
        quantity: z.number().positive(),
        quantityUnit: z.string().trim().min(1).max(20).default("kg"),
        packSize: z.number().int().min(1).max(1000).default(1),
        variety: z.string().trim().max(40).optional(),
        location: z.string().min(1),
        harvestDate: z.string().optional(),
        expectedPrice: z.number().positive(),
        currency: z.string().default(CURRENCY),
        description: z.string().optional(),
        images: listingPhotos,
        acceptSellerTerms: z.boolean().optional(),
        ...categoryFields,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      limit(`listing:${ctx.user.id}`, 10, 60 * 60 * 1000, "listings");
      await requireSellerTerms(ctx.user, input.acceptSellerTerms);
      const parts = await categoryPartsFor(input);
      const dup = await findExistingDuplicate(ctx.user.id, { ...input, ...parts });
      if (dup) return { id: dup.id, status: dup.status, duplicate: true };
      const crop: any = await crops.findOne({ name: input.cropName }).lean();
      const cropId = crop?.id ?? 1;
      const id = await nextSeq("listings");

      const newListing = {
        id,
        farmerId: ctx.user.id,
        cropId,
        cropName: input.cropName,
        variety: parts.variety,
        quantity: input.quantity,
        quantityUnit: parts.quantityUnit,
        packSize: parts.packSize,
        categorySlug: parts.categorySlug,
        subcategorySlug: parts.subcategorySlug,
        specs: parts.specs,
        minOrder: parts.minOrder ?? undefined,
        title: input.title || undefined,
        subCounty: input.subCounty || undefined,
        ward: input.ward || undefined,
        exactLocation: input.exactLocation || undefined,
        location: input.location,
        harvestDate: input.harvestDate ? new Date(input.harvestDate) : null,
        expectedPrice: input.expectedPrice,
        currency: input.currency,
        description: input.description ?? null,
        images: input.images ?? [],
        status: initialListingStatus(ctx.user),
      };
      await listings.create(newListing);
      if (newListing.status === "active") alertBuyersOfListing(newListing).catch(() => {});

      return { id, status: newListing.status };
    }),

  // Batch version of createOrder for cart checkout (which can span multiple
  // listings/farmers in one go). Price/farmerId are derived from the live
  // listing server-side — never trust cart totals from the client.
  createOrders: authedQuery
    .input(
      z.object({
        items: z
          .array(
            z.object({
              listingId: z.number(),
              quantity: z.number().positive(),
            }),
          )
          .min(1),
        deliveryMethod: z.enum(["pickup", "delivery"]).default("pickup"),
        notes: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      limit(`order:${ctx.user.id}`, 20, 60 * 60 * 1000, "orders");
      const orderIds: number[] = [];
      for (const item of input.items) {
        const listing: any = await listings.findOne({ id: item.listingId, status: "active" }).lean();
        if (!listing) continue; // stale cart entry (listing sold/removed) — skip, don't fail the whole checkout
        checkMinOrder(listing, item.quantity);

        const id = await nextSeq("orders");
        await orders.create({
          id,
          listingId: listing.id,
          buyerId: ctx.user.id,
          farmerId: listing.farmerId,
          quantity: item.quantity,
          price: listing.expectedPrice,
          totalAmount: listing.expectedPrice * item.quantity,
          deliveryMethod: input.deliveryMethod,
          notes: input.notes ?? null,
          status: "pending",
        });
        orderIds.push(id);
      }

      if (!orderIds.length) throw new Error("None of the items in your cart are available anymore");
      return { orderIds };
    }),

  // The website's Sell form. Selling needs a signed-in account (vetting):
  // anonymous listings are no longer accepted.
  createPublic: authedQuery
    .input(
      z.object({
        cropName: z.string().trim().min(1).max(60),
        quantity: z.number().positive().max(100_000_000),
        quantityUnit: z.string().trim().min(1).max(20).default("kg"),
        packSize: z.number().int().min(1).max(1000).default(1),
        variety: z.string().trim().max(40).optional(),
        location: z.string().trim().min(1).max(80),
        expectedPrice: z.number().positive().max(100_000_000),
        description: z.string().max(2000).optional(),
        farmerName: z.string().min(1),
        farmerPhone: z.string().min(9),
        images: listingPhotos,
        acceptSellerTerms: z.boolean().optional(),
        ...categoryFields,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Signed in (e.g. with Google)? File the listing under that account so
      // it shows in their My Account/orders, and use the number typed here as
      // their WhatsApp contact if they haven't saved one yet. Signed out, the
      // phone number identifies the farmer, as before.
      limit(`listing:${ctx.user.id}`, 10, 60 * 60 * 1000, "listings");
      const farmer: any = ctx.user;
      await requireSellerTerms(farmer, input.acceptSellerTerms);
      const updates: Record<string, unknown> = {};
      const typed = normalizeKenyanPhone(input.farmerPhone);
      if (!isKenyanMobile(typed)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid Kenyan mobile number, e.g. 0712 345 678" });
      }
      if (!farmer.phone) updates.phone = typed;
      if (!farmer.name && input.farmerName.trim()) updates.name = input.farmerName.trim();
      if (farmer.userType !== "farmer") updates.userType = "farmer";
      if (Object.keys(updates).length) await users.updateOne({ id: farmer.id }, { $set: updates });
      const parts = await categoryPartsFor(input);
      // Already have this exact listing for sale? Don't post it again.
      const dup = await findExistingDuplicate(farmer.id, { ...input, ...parts });
      if (dup) return { id: dup.id, status: dup.status, duplicate: true };
      const crop: any = await crops.findOne({ name: input.cropName }).lean();
      const id = await nextSeq("listings");

      const newListing = {
        id,
        farmerId: farmer.id,
        cropId: crop?.id ?? (parts.categorySlug === "produce" ? 1 : 0),
        cropName: input.cropName,
        variety: parts.variety,
        quantity: input.quantity,
        quantityUnit: parts.quantityUnit,
        packSize: parts.packSize,
        categorySlug: parts.categorySlug,
        subcategorySlug: parts.subcategorySlug,
        specs: parts.specs,
        minOrder: parts.minOrder ?? undefined,
        title: input.title || undefined,
        subCounty: input.subCounty || undefined,
        ward: input.ward || undefined,
        exactLocation: input.exactLocation || undefined,
        location: input.location,
        expectedPrice: input.expectedPrice,
        currency: CURRENCY,
        description: input.description ?? null,
        images: input.images ?? [],
        status: initialListingStatus(farmer),
      };
      await listings.create(newListing);
      if (newListing.status === "active") alertBuyersOfListing(newListing).catch(() => {});

      // A farmer's location/ward don't change listing-to-listing, and
      // there's no separate profile-edit screen on the website yet —
      // piggyback on whatever they enter here so Farmer Next Door's ward
      // filter and the WhatsApp bot's PRICES command (which now adapts to
      // a farmer's own location) have real data to work with.
      const locationUpdate: Record<string, string> = { location: input.location.trim() };
      if (input.ward && input.ward.trim()) locationUpdate.ward = input.ward.trim();
      await users.updateOne({ id: farmer.id }, { $set: locationUpdate });

      return { id, status: newListing.status };
    }),

  // "Report this listing" — lands in the admin Disputes list. Needs a
  // signed-in account so reports can't be spammed anonymously.
  reportListing: authedQuery
    .input(z.object({
      listingId: z.number(),
      reason: z.enum(["scam", "wrong_info", "bad_quality", "no_response", "other"]),
      details: z.string().max(500).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      limit(`report:${ctx.user.id}`, 5, 60 * 60 * 1000, "reports");
      const listing: any = await listings.findOne({ id: input.listingId }).lean();
      if (!listing) throw new TRPCError({ code: "NOT_FOUND", message: "That listing no longer exists" });
      const labels: Record<string, string> = {
        scam: "Looks like a scam",
        wrong_info: "Wrong price, quantity or location",
        bad_quality: "Poor quality or not as described",
        no_response: "Seller doesn't respond",
        other: "Other",
      };
      const details = input.details?.trim();
      const id = await nextSeq("disputes");
      await disputes.create({
        id,
        raisedBy: ctx.user.id,
        listingId: listing.id,
        source: "web",
        reason: `Report on listing #${listing.id} (${listing.cropName}): ${labels[input.reason]}${details ? ` — ${details}` : ""}`,
        status: "open",
      });
      return { id };
    }),

  myListings: authedQuery.query(async ({ ctx }) => {
    await removeDuplicateListings(ctx.user.id);
    return omitMongo(
      await listings.find({ farmerId: ctx.user.id, status: { $ne: "removed" } }).sort({ createdAt: -1 }).lean(),
    );
  }),

  // ─── A seller fixing their own listings ───
  updateMyListing: authedQuery
    .input(
      z.object({
        id: z.number(),
        cropName: z.string().trim().min(1).max(60).optional(),
        quantity: z.number().positive().max(100_000_000).optional(),
        quantityUnit: z.string().trim().min(1).max(20).optional(),
        packSize: z.number().int().min(1).max(1000).optional(),
        variety: z.string().trim().max(40).nullable().optional(),
        expectedPrice: z.number().positive().max(100_000_000).optional(),
        location: z.string().trim().min(1).max(80).optional(),
        description: z.string().max(2000).nullable().optional(),
        images: listingPhotos.optional(),
        ...categoryFields,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      limit(`listing-edit:${ctx.user.id}`, 60, 60 * 60 * 1000, "edits");
      const l: any = await listings.findOne({ id: input.id, farmerId: ctx.user.id }).lean();
      if (!l || l.status === "removed") throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found" });
      if (l.status === "rejected") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This listing was turned down by our team, so it can't be edited. Post a new one instead." });
      }
      const { id, ...fields } = input;
      const set: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fields)) if (v !== undefined) set[k] = v === "" ? null : v;
      // A change to the category, unit or details is checked against the
      // category, merged with what the listing already has.
      const touchesCategory = ["categorySlug", "subcategorySlug", "specs", "quantityUnit", "packSize", "minOrder", "variety"]
        .some((k) => (input as any)[k] !== undefined);
      if (touchesCategory && (input.categorySlug || l.categorySlug)) {
        const parts = await categoryPartsFor({
          categorySlug: input.categorySlug ?? l.categorySlug ?? "produce",
          subcategorySlug: input.subcategorySlug ?? l.subcategorySlug ?? produceSubFor(l.cropName),
          cropName: input.cropName ?? l.cropName,
          quantityUnit: input.quantityUnit ?? l.quantityUnit ?? "kg",
          packSize: input.packSize ?? l.packSize ?? 1,
          minOrder: input.minOrder !== undefined ? input.minOrder : l.minOrder,
          // Only the quick edit (price/amount/photo) leaves specs out: keep the
          // stored ones, without re-checking fields added to the category since.
          specs: input.specs ?? l.specs ?? {},
          variety: input.variety !== undefined ? input.variety : l.variety,
        }).catch((e) => {
          if (input.specs === undefined && e instanceof TRPCError && /fill in|choose a valid/.test(e.message)) return null;
          throw e;
        });
        if (parts) {
          Object.assign(set, {
            categorySlug: parts.categorySlug, subcategorySlug: parts.subcategorySlug, specs: parts.specs,
            quantityUnit: parts.quantityUnit, packSize: parts.packSize, minOrder: parts.minOrder, variety: parts.variety ?? null,
          });
        }
      }
      if (Object.keys(set).length) await listings.updateOne({ id, farmerId: ctx.user.id }, { $set: set });
      await removeDuplicateListings(ctx.user.id); // an edit can make two listings the same
      return { ok: true };
    }),

  setMyListingStatus: authedQuery
    .input(z.object({ id: z.number(), status: z.enum(["sold", "active"]) }))
    .mutation(async ({ ctx, input }) => {
      const err = await sellerSetStatus(ctx.user.id, input.id, input.status);
      if (err) throw new TRPCError({ code: "BAD_REQUEST", message: err });
      return { ok: true, status: input.status };
    }),

  deleteMyListing: authedQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const err = await sellerRemoveListing(ctx.user.id, input.id);
      if (err) throw new TRPCError({ code: "BAD_REQUEST", message: err });
      return { ok: true };
    }),

  // ─── Orders ───
  createOrder: authedQuery
    .input(
      z.object({
        listingId: z.number(),
        quantity: z.number().positive(),
        price: z.number().positive().optional(), // ignored: the listing's price is used
        deliveryMethod: z.enum(["pickup", "delivery"]).default("pickup"),
        notes: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      limit(`order:${ctx.user.id}`, 20, 60 * 60 * 1000, "orders");
      const listing: any = await listings.findOne({ id: input.listingId, status: "active" }).lean();
      if (!listing) throw new Error("This listing isn't available");
      checkMinOrder(listing, input.quantity);

      // The price always comes from the listing, never from the browser.
      const id = await nextSeq("orders");
      await orders.create({
        id,
        listingId: input.listingId,
        buyerId: ctx.user.id,
        farmerId: listing.farmerId,
        quantity: input.quantity,
        price: listing.expectedPrice,
        totalAmount: input.quantity * listing.expectedPrice,
        deliveryMethod: input.deliveryMethod,
        notes: input.notes ?? null,
        status: "pending",
      });

      return { id };
    }),

  // Enriched for the "My Orders" tracker UI — crop name/photo and the
  // counterparty's name/phone, not just raw listingId/buyerId/farmerId
  // numbers, so the frontend can render a real order list in one round trip.
  myOrders: authedQuery.query(async ({ ctx }) => {
    const rows = await orders
      .find({ $or: [{ buyerId: ctx.user.id }, { farmerId: ctx.user.id }] })
      .sort({ createdAt: -1 })
      .lean();
    if (!rows.length) return [];

    const listingIds = [...new Set(rows.map((r: any) => r.listingId))];
    const partyIds = [...new Set(rows.flatMap((r: any) => [r.buyerId, r.farmerId]))];
    const orderIds = rows.map((r: any) => r.id);
    const [listingRows, partyRows, myReviews] = await Promise.all([
      listings.find({ id: { $in: listingIds } }).lean(),
      users.find({ id: { $in: partyIds } }).lean(),
      ratings.find({ reviewerId: ctx.user.id, orderId: { $in: orderIds } }).lean(),
    ]);
    const listingMap = new Map(listingRows.map((l: any) => [l.id, l]));
    const userMap = new Map(partyRows.map((u: any) => [u.id, u]));
    const reviewedOrderIds = new Set((myReviews as any[]).map((r) => r.orderId));
    const disputed = await openDisputeOrderIds(orderIds);

    return rows.map((r: any) => {
      const listing: any = listingMap.get(r.listingId);
      const isFarmer = r.farmerId === ctx.user.id;
      const counterpartyId = isFarmer ? r.buyerId : r.farmerId;
      const counterparty: any = userMap.get(counterpartyId);
      return {
        id: r.id,
        role: isFarmer ? "farmer" : "buyer",
        cropName: listing?.cropName ?? "Produce",
        cropImage: listing?.images?.[0] ?? null,
        quantity: r.quantity,
        quantityUnit: listing?.quantityUnit ?? "kg",
        packSize: listing?.packSize ?? 1,
        variety: listing?.variety ?? null,
        totalAmount: r.totalAmount,
        deliveryMethod: r.deliveryMethod,
        status: r.status,
        counterpartyId,
        counterpartyName: counterparty?.name ?? "Unknown",
        counterpartyPhone: counterparty?.phone ?? null,
        hasReviewed: reviewedOrderIds.has(r.id),
        createdAt: r.createdAt,
        paid: !!r.paidAt,
        payoutState: payoutState(r, disputed),
        payoutPaidAt: r.payoutPaidAt ?? null,
        payoutRef: r.payoutRef ?? null,
        buyerConfirmed: !!r.buyerConfirmedAt,
        hasOpenProblem: disputed.has(r.id),
      };
    });
  }),

  updateOrderStatus: authedQuery
    .input(
      z.object({
        orderId: z.number(),
        status: z.enum(["pending", "confirmed", "in_transit", "delivered", "cancelled"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const existing: any = await orders.findOne({ id: input.orderId }).lean();
      if (!existing) throw new Error("Order not found");
      if (existing.farmerId !== ctx.user.id) {
        throw new Error("Only the seller can update this order's status");
      }
      // Money is held for paid orders, so the seller can't cancel or undo
      // them; the team handles that (and any refund).
      if (existing.paidAt && (input.status === "cancelled" || input.status === "pending")) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This order is paid. Contact Shamba Sokoni to cancel it so the buyer can be refunded." });
      }
      if (existing.status === "delivered" || existing.status === "cancelled") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This order is already " + existing.status + "." });
      }

      const set: Record<string, unknown> = { status: input.status };
      if (input.status === "delivered") set.deliveredAt = new Date();
      await orders.updateOne({ id: input.orderId }, { $set: set });

      return { success: true };
    }),

  // Buyer confirms they received the produce: releases the held payment
  // so the team can pay the farmer.
  confirmReceived: authedQuery
    .input(z.object({ orderId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const o: any = await orders.findOne({ id: input.orderId }).lean();
      if (!o || o.buyerId !== ctx.user.id) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found" });
      if (o.status === "cancelled") throw new TRPCError({ code: "BAD_REQUEST", message: "This order was cancelled." });
      if (o.buyerConfirmedAt) return { success: true };
      if (o.status === "pending") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "You can confirm once the seller has accepted and sent your order." });
      }
      const now = new Date();
      await orders.updateOne(
        { id: o.id },
        { $set: { buyerConfirmedAt: now, status: "delivered", deliveredAt: o.deliveredAt ?? now } },
      );
      await maybeAutoVerifyFarmer(o.farmerId);
      return { success: true };
    }),

  // Buyer reports a problem with an order (not delivered, spoiled, wrong
  // item...). Creates a dispute for the team and pauses the farmer's payout.
  reportOrderProblem: authedQuery
    .input(z.object({ orderId: z.number(), details: z.string().min(5, "Tell us what went wrong").max(800) }))
    .mutation(async ({ ctx, input }) => {
      limit(`report:${ctx.user.id}`, 5, 60 * 60 * 1000, "reports");
      const o: any = await orders.findOne({ id: input.orderId }).lean();
      if (!o || o.buyerId !== ctx.user.id) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found" });
      if (o.payoutPaidAt) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "The seller has already been paid for this order. Message us on WhatsApp and we'll help." });
      }
      const open = await disputes.findOne({ orderId: o.id, status: "open" }).lean();
      if (open) return { id: (open as any).id };
      const id = await nextSeq("disputes");
      await disputes.create({
        id,
        raisedBy: ctx.user.id,
        orderId: o.id,
        listingId: o.listingId,
        source: "web",
        reason: `Problem with order #${o.id} (KSh ${Number(o.totalAmount).toLocaleString()}): ${input.details.trim()}`,
        status: "open",
      });
      return { id };
    }),

  // ─── Farm Analytics (Premium) ───
  // Built entirely from a farmer's own existing listings/orders — no new
  // tracking needed. Server-enforced (not just hidden in the UI) so a
  // non-premium farmer can't reach it by calling the endpoint directly.
  myAnalytics: authedQuery.query(async ({ ctx }) => {
    if (!isPremiumActive(ctx.user)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Farm Analytics is a Premium feature" });
    }

    const farmerId = ctx.user.id;
    const [allListings, farmerOrders] = await Promise.all([
      listings.find({ farmerId, status: { $ne: "removed" } }).lean(),
      orders.find({ farmerId }).lean(),
    ]);

    const deliveredOrders = (farmerOrders as any[]).filter((o) => o.status === "delivered");
    const totalRevenue = deliveredOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);

    const statusCounts: Record<string, number> = {};
    for (const o of farmerOrders as any[]) statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;

    // Last 6 calendar months of delivered-order revenue, oldest first, so
    // the frontend can render a simple bar trend with no charting library.
    const now = new Date();
    const monthlyRevenue = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
      const revenue = deliveredOrders
        .filter((o) => {
          const od = new Date(o.createdAt);
          return od.getFullYear() === d.getFullYear() && od.getMonth() === d.getMonth();
        })
        .reduce((sum, o) => sum + (o.totalAmount || 0), 0);
      return { label: d.toLocaleDateString("en-GB", { month: "short" }), revenue };
    });

    return {
      totalListings: allListings.length,
      activeListings: (allListings as any[]).filter((l) => l.status === "active").length,
      soldListings: (allListings as any[]).filter((l) => l.status === "sold").length,
      totalOrders: farmerOrders.length,
      totalRevenue,
      statusCounts,
      monthlyRevenue,
    };
  }),

  // Toggles a listing in/out of the signed-in user's favorites — works for
  // both farmers (browsing other farmers' produce) and buyers. Favorites
  // feed AI Recommendations and the Uliza Zao chat as a "what they like"
  // signal, separate from what a farmer happens to be growing themselves.
  toggleFavorite: authedQuery
    .input(z.object({ listingId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const already = (ctx.user.favoriteListingIds ?? []).includes(input.listingId);
      await users.updateOne(
        { id: ctx.user.id },
        already
          ? { $pull: { favoriteListingIds: input.listingId } }
          : { $addToSet: { favoriteListingIds: input.listingId } },
      );
      return { favorited: !already };
    }),

  myFavorites: authedQuery.query(async ({ ctx }) => {
    const ids = ctx.user.favoriteListingIds ?? [];
    if (!ids.length) return [];
    const rows = await listings.find({ id: { $in: ids }, status: "active" }).sort({ createdAt: -1 }).lean();
    const farmerIds = [...new Set(rows.map((r: any) => r.farmerId))];
    const farmers = await users.find({ id: { $in: farmerIds } }).lean();
    const byId = new Map(farmers.map((f: any) => [f.id, f]));
    return rows.map((r: any) => ({ ...withFarmer(r, byId.get(r.farmerId), "card"), isFavorited: true }));
  }),
});
