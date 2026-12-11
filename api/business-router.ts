// Business accounts: profile & tax details, staff & roles, branches, and
// receipts/invoices for orders. See api/lib/business.ts for the roles.
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, authedQuery } from "./middleware";
import { businesses, branches, businessStaff, users, orders, listings, nextSeq } from "@db/schema";
import { isSafeImageDataUrl } from "./lib/avatar";
import { normalizeKenyanPhone, isKenyanMobile } from "./lib/identity";
import { checkRateLimit } from "./lib/rate-limit";
import {
  can, membershipsOf, membershipIn, claimStaffInvites, branchesOf, publicBusiness, userNames,
  sellerIdsFor, ROLE_PERMS, type BizPerm, type StaffRole,
} from "./lib/business";

const KRA_PIN = /^[AP]\d{9}[A-Z]$/;
const str = (max: number) => z.string().trim().max(max);

function cleanPhone(raw: string | undefined | null): string | undefined {
  const v = (raw || "").trim();
  if (!v) return undefined;
  const p = normalizeKenyanPhone(v);
  if (!/^\+254\d{9}$/.test(p)) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid Kenyan phone number, e.g. 0712 345 678" });
  return p;
}

function limit(key: string, max: number, what: string) {
  if (!checkRateLimit(key, max, 60 * 60 * 1000)) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Too many ${what} in a short time. Please wait a while and try again.` });
  }
}

// The caller's membership in a business, if their role has the permission.
async function requirePerm(userId: number, businessId: number, perm: BizPerm) {
  const m = await membershipIn(userId, businessId);
  if (!m) throw new TRPCError({ code: "NOT_FOUND", message: "Business not found" });
  if (!can(m.role, perm)) throw new TRPCError({ code: "FORBIDDEN", message: "Your role in this business can't do that. Ask the owner." });
  return m;
}

async function checkBranch(businessId: number, branchId: number | null | undefined) {
  if (branchId == null) return;
  const b: any = await branches.findOne({ id: branchId, businessId, active: { $ne: false } }).lean();
  if (!b) throw new TRPCError({ code: "BAD_REQUEST", message: "That branch doesn't exist" });
}

const profileInput = z.object({
  name: str(80).min(2, "Enter the business name"),
  bizType: z.enum(["agrovet", "shop", "coop", "processor", "transport", "other"]).default("agrovet"),
  kraPin: str(20).optional(),
  vatRegistered: z.boolean().optional(),
  phone: str(20).optional(),
  email: str(120).optional(),
  address: str(160).optional(),
  county: str(40).optional(),
  town: str(60).optional(),
  logo: z.string().refine((s) => s === "" || isSafeImageDataUrl(s, 150_000), "Logo must be a JPG, PNG or WebP under ~150 KB").nullable().optional(),
  receiptFooter: str(200).optional(),
});

const branchInput = z.object({
  name: str(60).min(2, "Enter the branch name"),
  county: str(40).optional(),
  town: str(60).optional(),
  address: str(160).optional(),
  phone: str(20).optional(),
});

function branchOut(b: any) {
  return { id: b.id, name: b.name, county: b.county || null, town: b.town || null, address: b.address || null, phone: b.phone || null, isMain: !!b.isMain };
}

export const businessRouter = createRouter({
  // Everything the Business page needs: the businesses this user belongs
  // to, their role in each, and (for each) branches and, if allowed, staff.
  mine: authedQuery.query(async ({ ctx }) => {
    await claimStaffInvites(ctx.user as any);
    const mems = await membershipsOf(ctx.user.id);
    const out = [];
    for (const m of mems) {
      const b = m.business;
      const branchRows = await branchesOf(b.id);
      let staff: any[] | null = null;
      if (can(m.role, "staff") || m.role === "manager") {
        const rows: any[] = await businessStaff.find({ businessId: b.id }).sort({ id: 1 }).lean();
        const owner: any = (await userNames([b.ownerId])).get(b.ownerId);
        staff = [
          { id: 0, email: owner?.email || null, name: owner?.name || null, role: "owner", status: "active", branchId: null, isOwner: true },
          ...rows.map((s) => ({ id: s.id, email: s.email, name: s.name || null, role: s.role, status: s.status, branchId: s.branchId ?? null, isOwner: false })),
        ];
      }
      out.push({
        role: m.role,
        perms: ROLE_PERMS[m.role],
        branchId: m.branchId,
        business: {
          id: b.id, name: b.name, bizType: b.bizType || "other", kraPin: b.kraPin || "", vatRegistered: !!b.vatRegistered,
          phone: b.phone || "", email: b.email || "", address: b.address || "", county: b.county || "", town: b.town || "",
          logo: b.logo || "", receiptFooter: b.receiptFooter || "", ownerId: b.ownerId,
        },
        branches: branchRows.map(branchOut),
        staff,
      });
    }
    return { userType: ctx.user.userType, memberships: out };
  }),

  // Create (first time) or update the business profile. Creating one makes
  // this account a business account with a main branch.
  saveProfile: authedQuery.input(profileInput).mutation(async ({ ctx, input }) => {
    limit(`biz-profile:${ctx.user.id}`, 60, "changes");
    const kraPin = (input.kraPin || "").toUpperCase().replace(/\s/g, "");
    if (kraPin && !KRA_PIN.test(kraPin)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "A KRA PIN looks like P051234567X (a letter, 9 digits, a letter)." });
    }
    const email = (input.email || "").toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid email address" });
    const set: Record<string, unknown> = {
      name: input.name,
      bizType: input.bizType,
      kraPin: kraPin || null,
      vatRegistered: !!input.vatRegistered && !!kraPin,
      phone: cleanPhone(input.phone) ?? null,
      email: email || null,
      address: input.address || null,
      county: input.county || null,
      town: input.town || null,
      receiptFooter: input.receiptFooter || null,
    };
    if (input.logo !== undefined) set.logo = input.logo || null;

    const existing: any = await businesses.findOne({ ownerId: ctx.user.id }).lean();
    if (existing) {
      await businesses.updateOne({ id: existing.id }, { $set: set });
      return { id: existing.id, created: false };
    }
    // Someone who is already staff elsewhere can still open their own business.
    const id = await nextSeq("businesses");
    await businesses.create({ id, ownerId: ctx.user.id, ...set });
    const branchId = await nextSeq("branches");
    await branches.create({
      id: branchId, businessId: id, name: "Main branch", isMain: true,
      county: input.county || undefined, town: input.town || undefined, address: input.address || undefined,
      phone: (set.phone as string) || undefined,
    });
    const userSet: Record<string, unknown> = { userType: "business", userTypeChosenAt: new Date() };
    if (!(ctx.user as any).phone && set.phone && isKenyanMobile(set.phone as string)) userSet.phone = set.phone;
    if (!(ctx.user as any).location && input.county) userSet.location = input.county;
    await users.updateOne({ id: ctx.user.id }, { $set: userSet });
    // Listings this owner already has become the business's.
    await listings.updateMany({ farmerId: ctx.user.id, businessId: { $exists: false } }, { $set: { businessId: id, branchId } });
    return { id, created: true };
  }),

  // ─── Branches ───
  addBranch: authedQuery.input(branchInput.extend({ businessId: z.number() })).mutation(async ({ ctx, input }) => {
    limit(`biz-branch:${ctx.user.id}`, 60, "changes");
    await requirePerm(ctx.user.id, input.businessId, "branches");
    const count = await branches.countDocuments({ businessId: input.businessId, active: { $ne: false } });
    if (count >= 50) throw new TRPCError({ code: "BAD_REQUEST", message: "A business can have up to 50 branches." });
    const id = await nextSeq("branches");
    const { businessId, ...rest } = input;
    await branches.create({ id, businessId, ...rest, phone: cleanPhone(input.phone), isMain: count === 0 });
    return { id };
  }),

  updateBranch: authedQuery.input(branchInput.extend({ businessId: z.number(), id: z.number() })).mutation(async ({ ctx, input }) => {
    await requirePerm(ctx.user.id, input.businessId, "branches");
    const { businessId, id, ...rest } = input;
    const r = await branches.updateOne(
      { id, businessId, active: { $ne: false } },
      { $set: { ...rest, phone: cleanPhone(input.phone) ?? null } },
    );
    if (!r.matchedCount) throw new TRPCError({ code: "NOT_FOUND", message: "Branch not found" });
    return { ok: true };
  }),

  removeBranch: authedQuery.input(z.object({ businessId: z.number(), id: z.number() })).mutation(async ({ ctx, input }) => {
    await requirePerm(ctx.user.id, input.businessId, "branches");
    const b: any = await branches.findOne({ id: input.id, businessId: input.businessId, active: { $ne: false } }).lean();
    if (!b) throw new TRPCError({ code: "NOT_FOUND", message: "Branch not found" });
    if (b.isMain) throw new TRPCError({ code: "BAD_REQUEST", message: "The main branch can't be removed. Rename it instead." });
    // Kept (inactive) so old receipts still show where a sale was made.
    await branches.updateOne({ id: b.id }, { $set: { active: false } });
    await businessStaff.updateMany({ businessId: input.businessId, branchId: b.id }, { $unset: { branchId: 1 } });
    const main: any = await branches.findOne({ businessId: input.businessId, isMain: true }).lean();
    await listings.updateMany({ businessId: input.businessId, branchId: b.id }, main ? { $set: { branchId: main.id } } : { $unset: { branchId: 1 } });
    return { ok: true };
  }),

  // ─── Staff & roles ───
  inviteStaff: authedQuery
    .input(z.object({
      businessId: z.number(),
      email: z.string().trim().toLowerCase().email("Enter the person's Google (Gmail) address"),
      name: str(60).optional(),
      role: z.enum(["manager", "sales", "stock"]),
      branchId: z.number().nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      limit(`biz-staff:${ctx.user.id}`, 40, "invites");
      const m = await requirePerm(ctx.user.id, input.businessId, "staff");
      await checkBranch(input.businessId, input.branchId);
      const owner: any = await users.findOne({ id: m.business.ownerId }).lean();
      if (owner?.email && owner.email.toLowerCase() === input.email) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "That's the owner's own email." });
      }
      const count = await businessStaff.countDocuments({ businessId: input.businessId });
      if (count >= 100) throw new TRPCError({ code: "BAD_REQUEST", message: "A business can have up to 100 staff." });
      if (await businessStaff.findOne({ businessId: input.businessId, email: input.email }).lean()) {
        throw new TRPCError({ code: "CONFLICT", message: "That person is already on your staff list." });
      }
      const id = await nextSeq("businessStaff");
      await businessStaff.create({
        id, businessId: input.businessId, email: input.email, name: input.name || undefined,
        role: input.role, branchId: input.branchId ?? undefined, status: "invited", invitedBy: ctx.user.id,
      });
      // Already has an account? They join straight away.
      const existing: any = await users.findOne({ email: input.email }).lean();
      if (existing) await claimStaffInvites(existing);
      const row: any = await businessStaff.findOne({ id }).lean();
      return { id, status: row?.status || "invited" };
    }),

  updateStaff: authedQuery
    .input(z.object({
      businessId: z.number(), id: z.number(),
      role: z.enum(["manager", "sales", "stock"]).optional(),
      branchId: z.number().nullable().optional(),
      name: str(60).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      await requirePerm(ctx.user.id, input.businessId, "staff");
      await checkBranch(input.businessId, input.branchId);
      const set: Record<string, unknown> = {};
      const unset: Record<string, 1> = {};
      if (input.role) set.role = input.role;
      if (input.name !== undefined) set.name = input.name || null;
      if (input.branchId === null) unset.branchId = 1;
      else if (input.branchId !== undefined) set.branchId = input.branchId;
      const upd: any = {};
      if (Object.keys(set).length) upd.$set = set;
      if (Object.keys(unset).length) upd.$unset = unset;
      if (!Object.keys(upd).length) return { ok: true };
      const r = await businessStaff.updateOne({ id: input.id, businessId: input.businessId }, upd);
      if (!r.matchedCount) throw new TRPCError({ code: "NOT_FOUND", message: "Staff member not found" });
      return { ok: true };
    }),

  removeStaff: authedQuery.input(z.object({ businessId: z.number(), id: z.number() })).mutation(async ({ ctx, input }) => {
    await requirePerm(ctx.user.id, input.businessId, "staff");
    const r = await businessStaff.deleteOne({ id: input.id, businessId: input.businessId });
    if (!r.deletedCount) throw new TRPCError({ code: "NOT_FOUND", message: "Staff member not found" });
    return { ok: true };
  }),

  // A staff member leaving a business they were added to.
  leave: authedQuery.input(z.object({ businessId: z.number() })).mutation(async ({ ctx, input }) => {
    await businessStaff.deleteOne({ businessId: input.businessId, userId: ctx.user.id });
    return { ok: true };
  }),

  // ─── Receipts & invoices ───
  // A printable receipt (paid) or invoice (not yet paid) for one order. The
  // buyer, the seller, and the seller's staff with the receipts role can
  // open it. The header is the business profile, or the seller's name.
  receipt: authedQuery.input(z.object({ orderId: z.number() })).query(async ({ ctx, input }) => {
    const o: any = await orders.findOne({ id: input.orderId }).lean();
    if (!o) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found" });
    const isBuyer = o.buyerId === ctx.user.id;
    if (!isBuyer) {
      const ids = await sellerIdsFor(ctx.user.id, "receipts");
      if (!ids.includes(o.farmerId)) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found" });
    }
    const [listing, people, biz] = await Promise.all([
      listings.findOne({ id: o.listingId }).lean() as Promise<any>,
      userNames([o.buyerId, o.farmerId]),
      businesses.findOne({ ownerId: o.farmerId }).lean() as Promise<any>,
    ]);
    const seller: any = people.get(o.farmerId);
    const buyer: any = people.get(o.buyerId);
    let branch: any = null;
    if (biz && listing?.branchId) branch = await branches.findOne({ id: listing.branchId, businessId: biz.id }).lean();
    const packSize = listing?.packSize ?? 1;
    const unit = listing?.quantityUnit || "kg";
    const itemName = listing?.title || (listing ? listing.cropName + (listing.variety ? ` (${listing.variety})` : "") : "Item");
    const paid = !!o.paidAt && !o.refundedAt;
    return {
      kind: paid ? "receipt" : "invoice",
      number: (paid ? "RCT-" : "INV-") + String(o.id).padStart(6, "0"),
      orderId: o.id,
      date: o.paidAt || o.createdAt,
      orderedAt: o.createdAt,
      status: o.status,
      paid,
      paidAt: o.paidAt || null,
      refunded: !!o.refundedAt,
      deliveryMethod: o.deliveryMethod,
      seller: biz
        ? {
            isBusiness: true, name: biz.name, kraPin: biz.kraPin || null, vatRegistered: !!biz.vatRegistered,
            phone: (branch?.phone || biz.phone) || seller?.phone || null, email: biz.email || null,
            address: [branch?.address || biz.address, branch?.town || biz.town, branch?.county || biz.county].filter(Boolean).join(", ") || null,
            branch: branch && !branch.isMain ? branch.name : null,
            logo: biz.logo || null, footer: biz.receiptFooter || null,
          }
        : {
            isBusiness: false, name: seller?.name || "Seller", kraPin: null, vatRegistered: false,
            phone: seller?.phone || null, email: null,
            address: [seller?.ward, seller?.location].filter(Boolean).join(", ") || null,
            branch: null, logo: null, footer: null,
          },
      buyer: { name: buyer?.name || "Buyer", phone: buyer?.phone || null },
      items: [{
        name: itemName,
        quantity: o.quantity,
        unitLabel: packSize > 1 ? `pack of ${packSize} ${unit}` : unit,
        unitPrice: o.price,
        total: o.totalAmount,
      }],
      subtotal: o.totalAmount,
      total: o.totalAmount,
      currency: listing?.currency || "KES",
      notes: o.notes || null,
    };
  }),
});

export type { StaffRole };
