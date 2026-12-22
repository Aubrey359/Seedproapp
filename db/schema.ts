// MongoDB / Mongoose model layer for Shamba Sokoni.
// Mongoose is loaded via createRequire so it resolves correctly inside Vite's
// SSR module context (same pattern used elsewhere in this codebase).
import { createRequire } from "module";

const require = createRequire(process.cwd() + "/package.json");
const mongoose = require("mongoose");
const { Schema } = mongoose;

// Re-register-safe model factory (Vite HMR re-imports this module repeatedly).
function model(name: string, schema: any) {
  return mongoose.models[name] || mongoose.model(name, schema);
}

// ─── Auto-increment numeric ids ───
// Documents keep a numeric `id` so the existing numeric foreign keys
// (farmerId, cropId, …) and z.number() tRPC inputs work unchanged.
const counterSchema = new Schema({
  _id: String,
  seq: { type: Number, default: 0 },
});
export const counters = model("Counter", counterSchema);

export async function nextSeq(name: string): Promise<number> {
  const doc = await counters.findByIdAndUpdate(
    name,
    { $inc: { seq: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  return doc.seq as number;
}

// Strip Mongo internals so API responses look like the old SQL rows.
const toJSON = {
  virtuals: false,
  versionKey: false,
  transform(_doc: any, ret: any) {
    delete ret._id;
    return ret;
  },
};

// .lean() skips document construction entirely, so the toJSON transform above
// never runs on lean() reads. Routes that return lean() results directly (not
// hand-mapped to a plain object) should pass them through this first.
export function omitMongo<T>(doc: T): T {
  if (Array.isArray(doc)) return doc.map(omitMongo) as any;
  if (doc && typeof doc === "object") {
    const { _id, __v, ...rest } = doc as any;
    return rest;
  }
  return doc;
}

// ─── Users ───
const userSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    unionId: { type: String, required: true, unique: true },
    name: String,
    email: String,
    avatar: String, // URL of the profile picture (Google's, or /api/avatar/<id> for an uploaded one)
    // An uploaded profile picture (small JPEG data URL). Never sent with the
    // user record; served on its own at /api/avatar/<id>.
    avatarImage: { type: String, select: false },
    avatarRemoved: Boolean, // they removed their photo: don't re-add Google's at next sign-in
    role: { type: String, enum: ["user", "admin"], default: "user" },
    // "business" = an agrovet, shop or co-op with a business profile (see businesses).
    userType: { type: String, enum: ["farmer", "buyer", "aggregator", "business"], default: "farmer" },
    // Set once they pick Farmer / Buyer / Business after their first sign-in.
    userTypeChosenAt: Date,
    phone: String,
    location: String,
    ward: String,
    // Facts Zao has learned across all of this user's conversations
    // (county, crops, livestock…), so a new chat starts already knowing them.
    zaoProfile: Schema.Types.Mixed,
    // Language the site is shown in for this user (chosen at sign-in).
    preferredLang: { type: String, enum: ["en", "sw"] },
    bio: String,
    verified: { type: Boolean, default: false },
    // When the seller agreed to the Seller Terms, and which version.
    sellerTermsAcceptedAt: Date,
    sellerTermsVersion: String,
    premium: { type: Boolean, default: false },
    // Set on a successful premium payment (+30 days); checked alongside
    // `premium` so a lapsed subscription doesn't keep perks forever without
    // needing a cron job to flip the flag back — reads just check both.
    premiumExpiresAt: Date,
    rating: { type: Number, default: 0 },
    reviewCount: { type: Number, default: 0 },
    lastSignInAt: { type: Date, default: Date.now },
    // A farmer's overall plot size, set once in their account rather than
    // retyped per crop — My Farm prefills a new planting's size from this.
    // Auto-computed from farmBoundary when one exists; still editable by
    // hand for farmers who skip mapping.
    farmSizeAcres: Number,
    // Polygon traced either by tapping corners on a map or walking the
    // perimeter with GPS — ordered so the points can be redrawn as a
    // closed shape. Null/absent until a farmer completes farm setup.
    farmBoundary: [{ lat: Number, lng: Number, _id: false }],
    // Cached Premium "AI Recommendations" output (distinct from the free
    // Uliza Zao chat) — one slot per farmer, not a history, refreshed at
    // most hourly to bound Claude API cost.
    lastRecommendation: String,
    // Comma-joined list of what they were growing when this was generated
    // (display context) — not necessarily the one crop the advice focuses
    // on, since that's whatever Claude judged most timely.
    lastRecommendationCropName: String,
    lastRecommendationAt: Date,
    // Listing ids this user has favorited (farmers browsing other farmers'
    // produce, or buyers) — toggled from the heart icon on a product card.
    // Feeds AI Recommendations and the Uliza Zao chat with a "what they
    // like" signal beyond just what they're currently growing.
    favoriteListingIds: { type: [Number], default: [] },
    // Most-recent-first Shop search terms, capped and deduped — a
    // lightweight "what they're currently looking for" signal alongside
    // favorites, also fed to the AI.
    recentSearches: { type: [String], default: [] },
  },
  { timestamps: true, toJSON },
);
export const users = model("User", userSchema);

// ─── OTP codes (phone sign-in) ───
// Short-lived codes texted to a farmer/buyer over WhatsApp to prove phone
// ownership. The TTL index below lets MongoDB delete expired codes itself.
// `code` stores a SHA-256 hash, never the plaintext digits. `attempts` caps
// brute-force guesses against a single code.
const otpCodeSchema = new Schema(
  {
    phone: { type: String, required: true, unique: true, index: true },
    code: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);
otpCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const otpCodes = model("OtpCode", otpCodeSchema);

// ─── Site settings ───
// Singleton doc (key:"main") holding the handful of storefront text/links an
// admin should be able to change without a code deploy — hero copy, social
// links, footer text. The public site fetches this once and overlays it onto
// the hardcoded defaults already baked into index.html.
const siteSettingsSchema = new Schema(
  {
    key: { type: String, default: "main", unique: true },
    heroHeadline: String,
    heroSubtext: String,
    whatsappNumber: String,
    instagramUrl: String,
    xUrl: String,
    facebookUrl: String,
    footerTagline: String,
    footerAddress: String,
    // Unset (null/0) means Premium isn't for sale yet — the frontend shows
    // "coming soon" instead of a buy button rather than charging a
    // fabricated price. Set here once the real price is decided.
    premiumMonthlyPriceKes: Number,
  },
  { timestamps: true },
);
export const siteSettings = model("SiteSettings", siteSettingsSchema);

// Extra admins added from the admin panel (Admins section) by an owner — an
// email on ADMIN_EMAILS in Render or the ADMIN_KEY holder. They sign in to
// the admin panel with Google using this email.
const adminAccessSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    addedBy: String,
  },
  { timestamps: true },
);
export const adminAccess = model("AdminAccess", adminAccessSchema);

// ─── Crops ───
const cropSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    name: { type: String, required: true },
    category: { type: String, enum: ["vegetables", "grains", "cash_crops", "fruits", "legumes"] },
    icon: String,
    image: String,
    description: String,
    growingPeriod: Number,
    typicalYield: String,
  },
  { timestamps: true, toJSON },
);
export const crops = model("Crop", cropSchema);

// ─── Listings ───
const listingSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    farmerId: { type: Number, required: true },
    cropId: { type: Number, required: true },
    cropName: { type: String, required: true },
    // Type / specification within the crop, e.g. "Green maize" vs "Dry maize".
    variety: String,
    // quantity = how many units the farmer has (e.g. 500 cobs); quantityUnit
    // = what they sell by (kg, cob, bunch, crate...). expectedPrice is the
    // price for packSize units: "KSh 50 for 3 cobs" = price 50, packSize 3.
    // Buyers order whole packs.
    quantity: { type: Number, required: true },
    quantityUnit: { type: String, default: "kg" },
    packSize: { type: Number, default: 1 },
    location: { type: String, required: true },
    harvestDate: Date,
    expectedPrice: { type: Number, required: true },
    currency: { type: String, default: "KES" },
    description: String,
    images: { type: [String], default: [] },
    // "pending" = waiting for admin review (seller not verified yet); "rejected" = turned down;
    // "removed" = the seller deleted it (kept so past orders still show what was bought).
    status: { type: String, enum: ["active", "pending", "rejected", "sold", "reserved", "expired", "removed"], default: "active" },
    // What kind of product this is (see api/lib/listing-categories.ts).
    // Listings from before categories existed are filed under "produce".
    categorySlug: { type: String, index: true },
    subcategorySlug: String,
    title: String,          // optional title shown instead of "crop (variety)"
    // Category-specific details, checked against the category's fields,
    // e.g. { condition: "Fresh" } or { age: "8 months", grafted: "yes" }.
    specs: { type: Schema.Types.Mixed },
    minOrder: Number,       // smallest order, in priced units (packs)
    subCounty: String,
    ward: String,
    exactLocation: String,
    removedAt: Date,
    removedReason: String, // e.g. "duplicate of #12" when removed automatically
    // Business listings: farmerId is the business owner; these say which
    // business and branch it belongs to and which staff member posted it.
    businessId: { type: Number, index: true },
    branchId: Number,
    createdBy: Number,
    views: { type: Number, default: 0 }, // different people who opened it
  },
  { timestamps: true, toJSON },
);
export const listings = model("Listing", listingSchema);

// One row per person (or browser) per listing per day they opened it, so
// sellers see real interest: unique views in total and this week.
const listingViewSchema = new Schema(
  {
    listingId: { type: Number, required: true, index: true },
    viewerKey: { type: String, required: true },
    day: { type: String, required: true }, // YYYY-MM-DD
  },
  { timestamps: true },
);
listingViewSchema.index({ listingId: 1, viewerKey: 1, day: 1 }, { unique: true });
export const listingViews = model("ListingView", listingViewSchema);

// "Tell me when <crop> is listed near me." Location is rounded to about
// 1 km before it is stored.
const cropAlertSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    userId: { type: Number, required: true, index: true },
    crop: { type: String, required: true },   // as typed, e.g. "Avocado"
    cropKey: { type: String, required: true, index: true }, // lower-case
    county: String,
    lat: Number,
    lng: Number,
    radiusKm: { type: Number, default: 25 }, // 0 = anywhere in Kenya
    active: { type: Boolean, default: true },
    lastSentAt: Date,
    sentCount: { type: Number, default: 0 },
  },
  { timestamps: true, toJSON },
);
export const cropAlerts = model("CropAlert", cropAlertSchema);

// ─── Marketplace search log ───
// One row per normalised search phrase that found real listings, so the
// search box can show genuinely popular searches (guests included).
const searchLogSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, index: true }, // normalised phrase
    text: { type: String, required: true },                            // as typed (last seen)
    count: { type: Number, default: 0 },
    lastAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true, toJSON },
);
export const searchLogs = model("SearchLog", searchLogSchema);

// ─── Listing categories (what can be sold, and what the Sell form asks) ───
// One document per main category. Seeded from DEFAULT_CATEGORIES in
// api/lib/listing-categories.ts; admins can edit them and add new ones.
const listingCategorySchema = new Schema(
  {
    slug: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    def: { type: Schema.Types.Mixed, required: true }, // the full CategoryDef
    order: { type: Number, default: 99 },
    active: { type: Boolean, default: true },
    catalogueVersion: Number, // last built-in product list merged in
  },
  { timestamps: true, toJSON },
);
export const listingCategories = model("ListingCategory", listingCategorySchema);

// ─── Orders ───
const orderSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    listingId: { type: Number, required: true },
    buyerId: { type: Number, required: true },
    farmerId: { type: Number, required: true },
    quantity: { type: Number, required: true },
    price: { type: Number, required: true },
    totalAmount: { type: Number, required: true },
    deliveryMethod: { type: String, enum: ["pickup", "delivery"], default: "pickup" },
    notes: String,
    status: { type: String, enum: ["pending", "confirmed", "in_transit", "delivered", "cancelled"], default: "pending" },
    // ── Payment hold ──
    // Buyers pay Shamba Sokoni, not the farmer. The money is held until the
    // buyer confirms delivery (or 24 hours pass after the farmer marks it
    // delivered without a complaint); then the team pays the farmer and
    // records it here. An open dispute on the order pauses the payout.
    reviewAskedAt: Date,     // buyer was asked to rate the seller
    paidAt: Date,            // payment provider confirmed the buyer's payment
    farmerAlertedAt: Date,   // farmer was sent the "new paid order" WhatsApp/push
    deliveredAt: Date,       // farmer marked it delivered
    buyerConfirmedAt: Date,  // buyer confirmed they received it
    payoutPaidAt: Date,      // team sent the money to the farmer
    payoutRef: String,       // e.g. M-Pesa transaction code of the payout
    payoutNote: String,
    refundedAt: Date,        // team refunded the buyer instead
  },
  { timestamps: true, toJSON },
);
export const orders = model("Order", orderSchema);

// ─── Business accounts (agrovets, shops, co-ops…) ───
// One business per owner account. The profile is printed at the top of
// every receipt and invoice and shown on the business's shop page.
const businessSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    ownerId: { type: Number, required: true, unique: true, index: true },
    name: { type: String, required: true },
    bizType: { type: String, enum: ["agrovet", "shop", "coop", "processor", "transport", "other"], default: "agrovet" },
    kraPin: String,
    vatRegistered: { type: Boolean, default: false },
    phone: String,
    email: String,
    address: String,
    county: String,
    town: String,
    logo: String,            // small image data URL
    receiptFooter: String,   // e.g. "Goods once sold are not returnable"
  },
  { timestamps: true, toJSON },
);
export const businesses = model("Business", businessSchema);

// Branches (outlets) of a business.
const branchSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    businessId: { type: Number, required: true, index: true },
    name: { type: String, required: true },
    county: String,
    town: String,
    address: String,
    phone: String,
    isMain: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, toJSON },
);
export const branches = model("Branch", branchSchema);

// Staff invited by the owner, by Google email. userId is filled in when
// the invited person signs in with that email.
const businessStaffSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    businessId: { type: Number, required: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    userId: { type: Number, index: true },
    name: String,
    role: { type: String, enum: ["manager", "sales", "stock"], required: true },
    branchId: Number,        // empty = all branches
    status: { type: String, enum: ["invited", "active"], default: "invited" },
    invitedBy: Number,
    joinedAt: Date,
  },
  { timestamps: true, toJSON },
);
businessStaffSchema.index({ businessId: 1, email: 1 }, { unique: true });
businessStaffSchema.index({ email: 1, status: 1 });
export const businessStaff = model("BusinessStaff", businessStaffSchema);

// ─── Market Prices ───
const marketPriceSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    cropId: { type: Number, required: true },
    cropName: { type: String, required: true },
    town: { type: String, required: true },
    wholesalePrice: { type: Number, required: true },
    retailPrice: { type: Number, required: true },
    currency: { type: String, default: "KES" },
    trend: { type: String, enum: ["up", "down", "stable"], default: "stable" },
    trendPercent: { type: Number, default: 0 },
    priceDate: { type: String, required: true },
    // Where the admin got the price, e.g. "Called trader at Wakulima".
    source: String,
  },
  { timestamps: true, toJSON },
);
export const marketPrices = model("MarketPrice", marketPriceSchema);

// ─── Ratings ───
const ratingSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    reviewerId: { type: Number, required: true },
    revieweeId: { type: Number, required: true },
    orderId: Number,
    rating: { type: Number, required: true },
    review: String,
    tags: { type: [String], default: [] },
  },
  { timestamps: true, toJSON },
);
export const ratings = model("Rating", ratingSchema);

// ─── Plantings ───
// The missing anchor for "daily routine" guidance: cropGuides/spraySchedules
// only know day-offsets from a planting date, but until now there was no
// record anywhere of what an individual farmer actually planted, or when.
const plantingSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    farmerId: { type: Number, required: true },
    cropId: { type: Number, required: true },
    cropName: { type: String, required: true },
    variety: String,
    plantingDate: { type: Date, required: true },
    location: String,
    // Lets My Farm turn a per-acre fertilizer rate into "buy this many kg/
    // bags for your actual plot" instead of a generic per-acre figure.
    farmSizeAcres: Number,
    status: { type: String, enum: ["active", "harvested", "abandoned"], default: "active" },
    notes: String,
  },
  { timestamps: true, toJSON },
);
export const plantings = model("Planting", plantingSchema);

// ─── Crop Guides ───
const cropGuideSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    cropId: { type: Number, required: true },
    stage: { type: String, required: true },
    stageOrder: { type: Number, required: true },
    // Numeric day-since-planting range this stage covers — lets "My Farm"
    // look up a farmer's current stage by day count, not just display it.
    dayFrom: { type: Number, required: true },
    dayTo: Number, // open-ended (last stage) if omitted
    title: { type: String, required: true },
    description: { type: String, required: true },
    tasks: { type: [String], default: [] },
    tips: { type: [String], default: [] },
    warnings: { type: [String], default: [] },
  },
  { timestamps: true, toJSON },
);
export const cropGuides = model("CropGuide", cropGuideSchema);

// ─── Spray Schedules ───
const sprayScheduleSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    cropId: { type: Number, required: true },
    stage: { type: String, required: true },
    dayFrom: { type: Number, required: true },
    dayTo: Number,
    activityType: { type: String, enum: ["fertilizer", "pesticide", "fungicide", "herbicide", "irrigation", "pruning", "harvest"] },
    productName: String,
    dosage: String,
    // Structured rate for the fertilizer calculator (dosage above stays
    // free text for display). Deliberately left unset where the honest
    // agronomic answer is "depends on soil test / deficiency symptoms" —
    // never fabricated just to make every row calculable.
    ratePerAcreKg: Number,
    instructions: String,
    reminderSent: { type: Boolean, default: false },
  },
  { timestamps: true, toJSON },
);
export const spraySchedules = model("SpraySchedule", sprayScheduleSchema);

// ─── Diagnoses ───
const diagnosisSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    farmerId: { type: Number, required: true },
    cropId: Number,
    cropName: String,
    photoUrl: { type: String, required: true },
    photos: { type: [String], default: undefined }, // all photos of a Scan Plant check (up to 4)
    details: Schema.Types.Mixed,                     // what the farmer told us (age, symptoms…)
    report: Schema.Types.Mixed,                      // Zao's structured diagnosis report
    description: String,
    diagnosis: String,
    treatment: String,
    status: { type: String, enum: ["pending", "diagnosed", "resolved"], default: "pending" },
  },
  { timestamps: true, toJSON },
);
export const diagnoses = model("Diagnosis", diagnosisSchema);

// ─── Advisory Messages ───
const advisoryMessageSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    userId: { type: Number, required: true },
    cropId: Number,
    // Which Zao conversation this belongs to (web chat). Absent on WhatsApp
    // log rows and on web messages from before conversations existed.
    conversationId: { type: Number, index: true },
    direction: { type: String, enum: ["incoming", "outgoing"], required: true },
    content: { type: String, required: true },
    messageType: { type: String, enum: ["text", "image", "quick_reply", "product_card", "guide"], default: "text" },
    metadata: Schema.Types.Mixed,
  },
  { timestamps: true, toJSON },
);
export const advisoryMessages = model("AdvisoryMessage", advisoryMessageSchema);

// ─── Zao chat conversations (one farmer can keep several threads) ───
const chatConversationSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    userId: { type: Number, required: true, index: true },
    title: { type: String, default: "" },
    titleSetByUser: { type: Boolean, default: false },
    lang: { type: String, enum: ["en", "sw"], default: "en" },
    // What Zao has learned in this conversation (county, crops, problems…)
    memory: Schema.Types.Mixed,
    messageCount: { type: Number, default: 0 },
    lastMessageAt: Date,
    legacy: Boolean, // holds web messages from before conversations existed
    // The reply currently being generated; an older generation (stopped or
    // superseded by Regenerate) must not save over it.
    activeGen: String,
  },
  { timestamps: true, toJSON },
);
export const chatConversations = model("ChatConversation", chatConversationSchema);

// ─── Zones ───
const zoneSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    name: { type: String, required: true },
    aggregatorId: { type: Number, required: true },
    towns: { type: [String], default: [] },
    description: String,
    active: { type: Boolean, default: true },
  },
  { timestamps: true, toJSON },
);
export const zones = model("Zone", zoneSchema);

// ─── Announcements (Blog page content: fertilizer ads + agricultural
// events, admin-managed — replaced the old hardcoded external-blog-link
// cards, which weren't actually about ads or events at all) ───
const announcementSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    type: { type: String, enum: ["ad", "event"], required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    imageUrl: String,
    // Ads only
    sponsorName: String,
    ctaLabel: String,
    ctaUrl: String,
    // Events only — a farmer's view only ever shows events that are still
    // upcoming (or undated/evergreen); past ones quietly drop off.
    eventDate: Date,
    eventLocation: String,
    active: { type: Boolean, default: true },
  },
  { timestamps: true, toJSON },
);
export const announcements = model("Announcement", announcementSchema);

// ─── Advertising requests (Blog page "Subscribe to advertise" form) ───
// A company asking to advertise its farm products. The team calls them,
// agrees a price, and once paid adds their ad in Admin → Ads & Events.
const adRequestSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    company: { type: String, required: true },
    phone: { type: String, required: true },
    products: String,
    status: { type: String, enum: ["new", "contacted", "done"], default: "new" },
  },
  { timestamps: true, toJSON },
);
export const adRequests = model("AdRequest", adRequestSchema);

// ─── Farmer Posts (public "Farmer Updates" feed on the Farmer Next Door
// page — any signed-in user can post; optionally linked to one of their own
// listings, in which case posting also applies the real quantity/status
// change to that listing rather than just describing it in text) ───
const farmerPostSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    farmerId: { type: Number, required: true },
    content: { type: String, required: true },
    // A compressed photo attached to the update (data URL), same pattern
    // as chat photos — optional, so plain-text posts are unaffected.
    imageUrl: String,
    // Snapshotted at post time so the feed still reads sensibly even if the
    // listing is later deleted or changes further.
    listingId: Number,
    cropName: String,
    updateType: { type: String, enum: ["note", "restocked", "sold_out"], default: "note" },
    // How many different people have seen it in the feed (see postViews).
    viewCount: { type: Number, default: 0 },
  },
  { timestamps: true, toJSON },
);
export const farmerPosts = model("FarmerPost", farmerPostSchema);

// One row per (post, viewer), so each person counts once. viewerKey is
// "u:<userId>" when signed in, else "d:<random id kept on their device>"
// (not linked to who they are).
const postViewSchema = new Schema(
  {
    postId: { type: Number, required: true },
    viewerKey: { type: String, required: true },
  },
  { timestamps: true },
);
postViewSchema.index({ postId: 1, viewerKey: 1 }, { unique: true });
export const postViews = model("PostView", postViewSchema);

// ─── Phone (web push) notifications ───
// One row per phone/browser that turned notifications on. userId is set
// when they were signed in (needed for "new order" notices to a farmer).
const pushSubscriptionSchema = new Schema(
  {
    endpoint: { type: String, required: true, unique: true },
    keys: { p256dh: { type: String, required: true }, auth: { type: String, required: true } },
    userId: { type: Number, index: true },
    feed: { type: Boolean, default: true },   // new Farmer Updates posts
    orders: { type: Boolean, default: true }, // new orders on my listings
    lastError: String,
  },
  { timestamps: true },
);
export const pushSubscriptions = model("PushSubscription", pushSubscriptionSchema);

// The key pair that signs our push messages (VAPID). Made once, on first
// use, and kept here so it survives restarts. Never sent to browsers
// except the public half.
const pushKeysSchema = new Schema(
  { name: { type: String, required: true, unique: true }, publicKey: String, privateKey: String },
  { timestamps: true },
);
export const pushKeys = model("PushKeys", pushKeysSchema);

// ─── Price Alerts ───
const priceAlertSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    userId: { type: Number, required: true },
    cropName: { type: String, required: true },
    town: String,
    condition: { type: String, enum: ["above", "below"], required: true },
    targetPrice: { type: Number, required: true },
    notificationMethod: { type: String, enum: ["whatsapp", "sms", "in_app"], default: "in_app" },
    active: { type: Boolean, default: true },
    triggered: { type: Boolean, default: false },
    sendingAt: Date,        // held for a few minutes while a message is going out
    reachedAt: Date,        // when the price first met the target
    reachedPrice: Number,
  },
  { timestamps: true, toJSON },
);
export const priceAlerts = model("PriceAlert", priceAlertSchema);

// ─── M-Pesa Payments ───
const mpesaPaymentSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    orderIds: { type: [Number], default: [] },
    checkoutRequestId: { type: String, unique: true, sparse: true },
    merchantRequestId: String,
    phone: { type: String, required: true },
    amount: { type: Number, required: true },
    accountRef: String,
    // Distinguishes a produce-order checkout from a premium-subscription
    // charge — the M-Pesa callback needs this to know whether to confirm
    // orders or activate premium on success.
    purpose: { type: String, enum: ["order", "premium"], default: "order" },
    farmerId: Number, // set only for purpose:"premium"
    status: { type: String, enum: ["pending", "completed", "failed", "cancelled"], default: "pending" },
    mpesaReceiptNumber: String,
    transactionDate: String,
    resultCode: Number,
    resultDesc: String,
    rawCallback: Schema.Types.Mixed,
  },
  { timestamps: true, toJSON },
);
export const mpesaPayments = model("MpesaPayment", mpesaPaymentSchema);

// ─── PayPal Payments (USD — PayPal does not support KES) ───
const paypalPaymentSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    orderIds: { type: [Number], default: [] },
    paypalOrderId: { type: String, unique: true, sparse: true },
    amountKes: { type: Number, required: true },
    amountUsd: { type: Number, required: true },
    status: { type: String, enum: ["pending", "completed", "failed", "cancelled"], default: "pending" },
    payerEmail: String,
    captureId: String,
    rawCapture: Schema.Types.Mixed,
  },
  { timestamps: true, toJSON },
);
export const paypalPayments = model("PaypalPayment", paypalPaymentSchema);

// ─── Pesapal Payments (KES — aggregates M-Pesa/Airtel Money/card) ───
const pesapalPaymentSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    orderIds: { type: [Number], default: [] },
    orderTrackingId: { type: String, unique: true, sparse: true },
    merchantReference: String,
    amount: { type: Number, required: true },
    status: { type: String, enum: ["pending", "completed", "failed", "cancelled"], default: "pending" },
    paymentMethod: String,
    confirmationCode: String,
    rawStatus: Schema.Types.Mixed,
  },
  { timestamps: true, toJSON },
);
export const pesapalPayments = model("PesapalPayment", pesapalPaymentSchema);

// ─── WhatsApp bot sessions (one per phone; tracks conversation state) ───
const botSessionSchema = new Schema(
  {
    phone: { type: String, required: true, unique: true, index: true },
    userId: Number,
    step: { type: String, default: "idle" },
    draft: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, toJSON },
);
export const botSessions = model("BotSession", botSessionSchema);

// ─── Disputes ───
const disputeSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    raisedBy: { type: Number, required: true },
    listingId: Number,
    orderId: Number,
    source: { type: String, enum: ["web", "whatsapp", "admin"], default: "web" },
    reason: { type: String, required: true },
    status: { type: String, enum: ["open", "resolved", "rejected"], default: "open" },
    resolution: String,
  },
  { timestamps: true, toJSON },
);
export const disputes = model("Dispute", disputeSchema);

// ─── Seller verification requests ───
// A farmer asks to be verified from My Account. Only the last 4 digits of
// their ID number are kept, so a data leak can't expose full ID numbers.
const verificationRequestSchema = new Schema(
  {
    id: { type: Number, unique: true, index: true },
    userId: { type: Number, required: true, index: true },
    fullName: { type: String, required: true },
    county: { type: String, required: true },
    area: String,                       // ward / village
    idLast4: { type: String, required: true },
    farmPhoto: { type: String, required: true }, // compressed data URL
    farmDescription: String,            // what they grow, farm size
    referenceName: { type: String, required: true },
    referenceRole: { type: String, required: true }, // chief, co-op, extension officer...
    referencePhone: { type: String, required: true },
    status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
    adminNote: String,                  // shown to the farmer if rejected
    reviewedAt: Date,
  },
  { timestamps: true, toJSON },
);
export const verificationRequests = model("VerificationRequest", verificationRequestSchema);

// ─── Types used across the API ───
export interface User {
  id: number;
  unionId: string;
  name?: string | null;
  email?: string | null;
  avatar?: string | null;
  role: "user" | "admin";
  userType: "farmer" | "buyer" | "aggregator" | "business";
  userTypeChosenAt?: Date | null;
  phone?: string | null;
  location?: string | null;
  ward?: string | null;
  bio?: string | null;
  verified?: boolean;
  premium?: boolean;
  premiumExpiresAt?: Date | null;
  rating?: number;
  reviewCount?: number;
  lastSignInAt?: Date;
  farmSizeAcres?: number | null;
  farmBoundary?: { lat: number; lng: number }[] | null;
  lastRecommendation?: string | null;
  lastRecommendationCropName?: string | null;
  lastRecommendationAt?: Date | null;
  favoriteListingIds?: number[];
  recentSearches?: string[];
  zaoProfile?: Record<string, unknown> | null;
  preferredLang?: "en" | "sw" | null;
}

export interface InsertUser {
  unionId: string;
  name?: string | null;
  avatar?: string | null;
  role?: "user" | "admin";
  userType?: "farmer" | "buyer" | "aggregator" | "business";
  lastSignInAt?: Date;
}

export { mongoose };
