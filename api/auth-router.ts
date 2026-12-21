import * as cookie from "hono/utils/cookie";
import { createHash } from "crypto";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { Session } from "@contracts/constants";
import { getSessionCookieOptions } from "./lib/cookies";
import { createRouter, authedQuery, publicQuery } from "./middleware";
import { isAdminEmail } from "./lib/admin-auth";
import { otpCodes, users, mpesaPayments, siteSettings, nextSeq } from "@db/schema";
import { findOrCreateFarmerByPhone, normalizeKenyanPhone, isKenyanMobile } from "./lib/identity";
import { sendWhatsAppOtp, sendSmsDetailed, isWhatsAppConfigured } from "./whatsapp/send";
import { signSessionToken } from "./kimi/session";
import { stkPush, normalizePhone as normalizeMpesaPhone } from "./lib/mpesa";
import { polygonAcres } from "./lib/geo";
import { verifyGoogleIdToken } from "./lib/google";
import { env } from "./lib/env";
import { hasAcceptedSellerTerms } from "./lib/seller-terms";
import { reverseGeocode, insideKenya } from "./lib/kenya-location";
import { checkRateLimit } from "./lib/rate-limit";
import { isSafeImageDataUrl } from "./lib/avatar";
import { claimStaffInvites, membershipsOf } from "./lib/business";

const OTP_TTL_MS = 5 * 60 * 1000;
// Matches the resend countdown shown in the sign-in UI — keep these in sync.
const OTP_RESEND_COOLDOWN_MS = 25 * 1000;
const OTP_MAX_ATTEMPTS = 5;

function hashCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

const normalizePhone = normalizeKenyanPhone;

function setSessionCookie(ctx: { req: Request; resHeaders: Headers }, token: string, maxAgeSeconds: number) {
  const opts = getSessionCookieOptions(ctx.req.headers);
  ctx.resHeaders.append(
    "set-cookie",
    cookie.serialize(Session.cookieName, token, {
      httpOnly: opts.httpOnly,
      path: opts.path,
      sameSite: opts.sameSite?.toLowerCase() as "lax" | "none",
      secure: opts.secure,
      maxAge: maxAgeSeconds,
    }),
  );
}

export const authRouter = createRouter({
  // isAdmin lets the site show an "Admin Panel" link in My Account, only for
  // role-admin users or emails on ADMIN_EMAILS (set in Render, not the repo).
  me: authedQuery.query(async (opts) => {
    const u: any = opts.ctx.user;
    const email = typeof u?.email === "string" ? u.email.toLowerCase() : "";
    const isAdmin = u?.role === "admin" || (!!email && (await isAdminEmail(email)));
    return { ...u, isAdmin, sellerTermsAccepted: hasAcceptedSellerTerms(u) };
  }),

  // The businesses this account owns or works for (for the Sell form and
  // menus); the Business page loads the full details with business.mine.
  myBusinesses: authedQuery.query(async ({ ctx }) => {
    const mems = await membershipsOf(ctx.user.id);
    return mems.map((m) => ({ id: m.business.id, name: m.business.name, role: m.role, branchId: m.branchId }));
  }),

  // Which ways of receiving a login code actually work on this server, so the
  // sign-in screen only offers WhatsApp once a real provider is connected.
  // googleClientId is public by design (Google's button needs it in the page).
  otpChannels: publicQuery.query(() => ({
    sms: true,
    whatsapp: isWhatsAppConfigured(),
    googleClientId: env.googleClientId || null,
  })),

  // "Sign in with Google" — no SMS needed, so it works for Safaricom users
  // while the SMS sender ID is pending. Accounts are keyed by Google's stable
  // user id; an existing account with the same verified email is reused.
  googleSignIn: publicQuery
    .input(z.object({ credential: z.string().min(20), userType: z.enum(["farmer", "buyer", "aggregator"]).optional() }))
    .mutation(async ({ input, ctx }) => {
      if (!env.googleClientId) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Google sign-in isn't set up yet." });
      }
      const profile = await verifyGoogleIdToken(input.credential);
      if (!profile) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Google sign-in failed. Please try again." });
      }

      const unionId = "google_" + profile.sub;
      let user: any = await users.findOne({ unionId }).lean();
      if (!user && profile.email && profile.emailVerified) {
        user = await users.findOne({ email: profile.email }).lean();
      }
      const isNew = !user;
      if (!user) {
        const id = await nextSeq("users");
        const created = await users.create({
          id,
          unionId,
          email: profile.email,
          name: profile.name,
          avatar: profile.picture,
          userType: input.userType || "farmer",
        });
        user = created.toObject();
      } else {
        // Fill in anything the account is missing, never overwrite.
        const updates: Record<string, unknown> = {};
        if (!user.name && profile.name) updates.name = profile.name;
        if (!user.email && profile.email && profile.emailVerified) updates.email = profile.email;
        if (!user.avatar && !user.avatarRemoved && profile.picture) updates.avatar = profile.picture;
        if (Object.keys(updates).length) await users.updateOne({ id: user.id }, { $set: updates });
      }

      // Invited as staff of a business with this email? Join it now.
      const joined = await claimStaffInvites({ id: user.id, email: user.email ?? (profile.emailVerified ? profile.email : null), name: user.name ?? profile.name })
        .catch(() => 0);

      const token = await signSessionToken({ unionId: user.unionId, clientId: "shamba-web" });
      setSessionCookie(ctx, token, Session.maxAgeMs / 1000);
      return {
        id: user.id, name: user.name ?? profile.name ?? null, email: user.email ?? profile.email ?? null,
        isNew, joinedBusinesses: joined,
        // New accounts pick Farmer / Buyer / Business next.
        needsAccountType: isNew && !joined,
      };
    }),

  requestOtp: publicQuery
    .input(z.object({ phone: z.string().min(9), channel: z.enum(["whatsapp", "sms"]).default("whatsapp") }))
    .mutation(async ({ input }) => {
      // Phone/SMS sign-in is switched off: Google is the only way in.
      throw new TRPCError({ code: "FORBIDDEN", message: "Phone sign-in is no longer available. Please sign in with Google." });
      const phone = normalizePhone(input.phone);
      const existing: any = await otpCodes.findOne({ phone }).lean();
      if (existing?.createdAt && Date.now() - new Date(existing.createdAt).getTime() < OTP_RESEND_COOLDOWN_MS) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Please wait a moment before requesting another code" });
      }
      const code = String(Math.floor(100000 + Math.random() * 900000));
      await otpCodes.findOneAndUpdate(
        { phone },
        { phone, code: hashCode(code), attempts: 0, expiresAt: new Date(Date.now() + OTP_TTL_MS) },
        { upsert: true },
      );
      const message = `Your Shamba Sokoni verification code is ${code}. It expires in 5 minutes.`;
      let smsFailReason: string | undefined;
      const send = async (channel: "sms" | "whatsapp") => {
        if (channel === "whatsapp") return sendWhatsAppOtp(phone, code, message);
        const r = await sendSmsDetailed(phone, message);
        if (!r.ok) smsFailReason = r.reason;
        return r.ok;
      };

      // Try the channel the user picked; if the provider rejects it (e.g.
      // Africa's Talking refusing a Safaricom number), fall back to the other
      // one when it's available. Only report "sent" when something was accepted.
      let channel = input.channel === "whatsapp" && !isWhatsAppConfigured() ? "sms" : input.channel;
      let sent = await send(channel);
      const other = channel === "sms" ? "whatsapp" : "sms";
      if (!sent && (other === "sms" || isWhatsAppConfigured())) {
        sent = await send(other);
        if (sent) channel = other;
      }
      if (!sent) {
        // Clear the code so the resend cooldown doesn't block an immediate retry.
        await otpCodes.deleteOne({ phone });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: smsFailReason
            ? `We couldn't send your code by SMS (${smsFailReason}). Please try again in a moment.`
            : "We couldn't send your code right now. Please check the number and try again in a moment.",
        });
      }
      return { sent: true, channel, fellBack: channel !== input.channel };
    }),

  verifyOtp: publicQuery
    .input(z.object({ phone: z.string().min(9), code: z.string().min(4).max(8), name: z.string().optional(), userType: z.enum(["farmer", "buyer", "aggregator"]).optional() }))
    .mutation(async ({ input, ctx }) => {
      const phone = normalizePhone(input.phone);
      const record: any = await otpCodes.findOne({ phone }).lean();
      if (!record || new Date(record.expiresAt) < new Date()) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "That code is invalid or has expired" });
      }
      if (record.attempts >= OTP_MAX_ATTEMPTS) {
        await otpCodes.deleteMany({ phone });
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many attempts. Please request a new code." });
      }
      if (hashCode(input.code) !== record.code) {
        await otpCodes.updateOne({ phone }, { $inc: { attempts: 1 } });
        throw new TRPCError({ code: "BAD_REQUEST", message: "That code is invalid or has expired" });
      }
      await otpCodes.deleteMany({ phone });

      const user = await findOrCreateFarmerByPhone(phone, input.name, input.userType);
      const token = await signSessionToken({ unionId: user.unionId, clientId: "shamba-web" });
      setSessionCookie(ctx, token, Session.maxAgeMs / 1000);

      return { id: user.id, name: user.name ?? null, phone: user.phone };
    }),

  logout: authedQuery.mutation(async ({ ctx }) => {
    setSessionCookie(ctx, "", 0);
    return { success: true };
  }),

  // The WhatsApp number buyers and farmers use to reach this person. Google
  // sign-in gives no phone number, so it's asked for after sign-in and can
  // be changed in My Account. Not verified by code (SMS can't reach
  // Safaricom yet), same as the number typed into the Sell form.
  updatePhone: authedQuery
    .input(z.object({ phone: z.string().min(9).max(20) }))
    .mutation(async ({ ctx, input }) => {
      const phone = normalizeKenyanPhone(input.phone);
      if (!isKenyanMobile(phone)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid Kenyan mobile number, e.g. 0712 345 678" });
      }
      await users.updateOne({ id: ctx.user.id }, { $set: { phone } });
      return { phone };
    }),

  // Profile picture: the browser crops and shrinks the photo to a small
  // square JPEG first. null removes it.
  updateAvatar: authedQuery
    .input(z.object({ image: z.string().max(400_000).nullable() }))
    .mutation(async ({ ctx, input }) => {
      if (!checkRateLimit(`avatar:${ctx.user.id}`, 20, 60 * 60 * 1000)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many photo changes. Please try again later." });
      }
      if (input.image === null) {
        await users.updateOne({ id: ctx.user.id }, { $set: { avatar: null, avatarRemoved: true }, $unset: { avatarImage: 1 } });
        return { avatar: null };
      }
      if (!isSafeImageDataUrl(input.image)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Please choose a JPEG, PNG or WebP photo." });
      }
      const avatar = `/api/avatar/${ctx.user.id}?v=${Date.now()}`;
      await users.updateOne({ id: ctx.user.id }, { $set: { avatar, avatarImage: input.image, avatarRemoved: false } });
      return { avatar };
    }),

  // "Use my location": the browser sends GPS coordinates (only after the
  // person allows it); we save just the county and area they fall in.
  setLocationFromCoords: authedQuery
    .input(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }))
    .mutation(async ({ ctx, input }) => {
      if (!checkRateLimit(`geo:${ctx.user.id}`, 10, 60 * 60 * 1000)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Please wait a little before trying again." });
      }
      if (!insideKenya(input.lat, input.lng)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Your location seems to be outside Kenya. Please choose your county instead." });
      }
      let found: { county: string | null; area: string | null };
      try {
        found = await reverseGeocode(input.lat, input.lng);
      } catch {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Couldn't look up your location right now. Please choose your county instead." });
      }
      if (!found.county) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Couldn't work out your county from your location. Please choose it instead." });
      }
      const set: Record<string, string> = { location: found.county };
      if (found.area) set.ward = found.area;
      await users.updateOne({ id: ctx.user.id }, { $set: set });
      return { county: found.county, area: found.area };
    }),

  // A farmer's general plot size, separate from planting.updateFarmSize
  // (which corrects the size on one specific planting). Set here once in
  // their account, then used to prefill new plantings.
  // The language the site is shown in (English or Kiswahili), chosen at
  // sign-in or on My Account, so it follows the user to every device.
  // Chosen after the first sign-in: Farmer, Buyer or Business. Business
  // accounts then fill in their business profile (business.saveProfile).
  setUserType: authedQuery
    .input(z.object({ userType: z.enum(["farmer", "buyer", "business"]) }))
    .mutation(async ({ ctx, input }) => {
      // A business account stays one while it has a business profile.
      const own = (await membershipsOf(ctx.user.id)).some((m) => m.role === "owner");
      const userType = own ? "business" : input.userType === "business" ? (ctx.user.userType || "farmer") : input.userType;
      await users.updateOne({ id: ctx.user.id }, { $set: { userType, userTypeChosenAt: new Date() } });
      return { userType, needsBusinessProfile: input.userType === "business" && !own };
    }),

  setLanguage: authedQuery
    .input(z.object({ lang: z.enum(["en", "sw"]) }))
    .mutation(async ({ ctx, input }) => {
      await users.updateOne({ id: ctx.user.id }, { $set: { preferredLang: input.lang } });
      return { success: true };
    }),

  updateFarmSize: authedQuery
    .input(z.object({ farmSizeAcres: z.number().positive().max(10_000) }))
    .mutation(async ({ ctx, input }) => {
      await users.updateOne({ id: ctx.user.id }, { $set: { farmSizeAcres: input.farmSizeAcres } });
      return { success: true };
    }),

  // Saves a farm boundary traced either by tapping corners on a map or
  // walking the perimeter with GPS, and derives acreage from it — replaces
  // whatever farmSizeAcres was set manually, same as a real survey would.
  updateFarmBoundary: authedQuery
    .input(z.object({
      points: z.array(z.object({ lat: z.number(), lng: z.number() })).min(3),
    }))
    .mutation(async ({ ctx, input }) => {
      const acres = polygonAcres(input.points);
      if (acres <= 0 || acres > 10_000) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "That shape doesn't look like a valid farm boundary — please try tracing it again." });
      }
      await users.updateOne(
        { id: ctx.user.id },
        { $set: { farmBoundary: input.points, farmSizeAcres: acres } },
      );
      return { success: true, acres };
    }),

  // Starts an M-Pesa STK push for a Premium subscription. The price is
  // never trusted from the client — it's read from the admin-configured
  // setting, and checkout is refused outright if that hasn't been set yet
  // rather than falling back to a made-up number.
  startPremiumCheckout: authedQuery
    .input(z.object({ phone: z.string().min(9) }))
    .mutation(async ({ ctx, input }) => {
      const settings: any = await siteSettings.findOne({ key: "main" }).lean();
      const price = settings?.premiumMonthlyPriceKes;
      if (!price || price <= 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Premium isn't available for purchase yet — check back soon." });
      }

      const result = await stkPush({
        phone: input.phone,
        amount: price,
        accountRef: "ShambaPremium",
        description: "Shamba Premium",
      });

      const paymentId = await nextSeq("mpesa_payments");
      await mpesaPayments.create({
        id: paymentId,
        checkoutRequestId: result.checkoutRequestId,
        merchantRequestId: result.merchantRequestId,
        phone: normalizeMpesaPhone(input.phone),
        amount: price,
        accountRef: "ShambaPremium",
        purpose: "premium",
        farmerId: ctx.user.id,
        status: "pending",
      });

      return { checkoutRequestId: result.checkoutRequestId, customerMessage: result.customerMessage };
    }),
});
