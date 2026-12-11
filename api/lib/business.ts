// Business accounts: an agrovet, shop or co-op with a profile (printed on
// receipts), branches and staff. The owner's own account is the seller of
// record (listing.farmerId / order.farmerId = owner id), so every existing
// seller feature keeps working; staff act on the owner's listings and
// orders according to their role.
import { businesses, businessStaff, branches, users } from "@db/schema";

export type StaffRole = "owner" | "manager" | "sales" | "stock";
export type BizPerm = "profile" | "staff" | "branches" | "listings" | "orders" | "receipts";

// What each role may do. The owner can do everything.
export const ROLE_PERMS: Record<StaffRole, BizPerm[]> = {
  owner: ["profile", "staff", "branches", "listings", "orders", "receipts"],
  manager: ["branches", "listings", "orders", "receipts"],
  sales: ["orders", "receipts"],
  stock: ["listings"],
};

export const ROLE_LABELS: Record<StaffRole, string> = {
  owner: "Owner",
  manager: "Manager",
  sales: "Sales",
  stock: "Stock",
};

export function can(role: StaffRole | null | undefined, perm: BizPerm): boolean {
  return !!role && ROLE_PERMS[role].includes(perm);
}

export interface Membership {
  business: any;
  role: StaffRole;
  branchId: number | null;
}

// Every business this user belongs to: their own (as owner) and any they
// were added to as staff.
export async function membershipsOf(userId: number): Promise<Membership[]> {
  const [own, staffRows] = await Promise.all([
    businesses.findOne({ ownerId: userId }).lean(),
    businessStaff.find({ userId, status: "active" }).lean(),
  ]);
  const out: Membership[] = [];
  if (own) out.push({ business: own, role: "owner", branchId: null });
  if (staffRows.length) {
    const bizRows = await businesses.find({ id: { $in: staffRows.map((s: any) => s.businessId) } }).lean();
    const byId = new Map(bizRows.map((b: any) => [b.id, b]));
    for (const s of staffRows as any[]) {
      const b = byId.get(s.businessId);
      if (b && (b as any).ownerId !== userId) out.push({ business: b, role: s.role, branchId: s.branchId ?? null });
    }
  }
  return out;
}

export async function membershipIn(userId: number, businessId: number): Promise<Membership | null> {
  const all = await membershipsOf(userId);
  return all.find((m) => m.business.id === businessId) || null;
}

// The seller accounts this user may act for with a permission: their own
// account plus the owners of businesses where their role allows it.
export async function sellerIdsFor(userId: number, perm: BizPerm): Promise<number[]> {
  const ids = new Set<number>([userId]);
  for (const m of await membershipsOf(userId)) if (can(m.role, perm)) ids.add(m.business.ownerId);
  return [...ids];
}

// Staff invited by email join automatically once they sign in with it.
export async function claimStaffInvites(user: { id: number; email?: string | null; name?: string | null }): Promise<number> {
  const email = (user.email || "").trim().toLowerCase();
  if (!email) return 0;
  const pending: any[] = await businessStaff.find({ email, status: "invited" }).lean();
  let n = 0;
  for (const s of pending) {
    const biz: any = await businesses.findOne({ id: s.businessId }).lean();
    if (!biz || biz.ownerId === user.id) continue; // an owner can't be their own staff
    await businessStaff.updateOne(
      { id: s.id, status: "invited" },
      { $set: { userId: user.id, status: "active", joinedAt: new Date(), name: s.name || user.name || undefined } },
    );
    n++;
  }
  return n;
}

// Business profiles for a set of seller (owner) ids, for showing the
// business name on listings and shop pages.
export async function businessesByOwner(ownerIds: number[]): Promise<Map<number, any>> {
  if (!ownerIds.length) return new Map();
  const rows = await businesses.find({ ownerId: { $in: ownerIds } }).lean();
  return new Map(rows.map((b: any) => [b.ownerId, b]));
}

// The public part of a business profile (no staff, no internal ids).
export function publicBusiness(b: any, branchRows: any[] = []) {
  if (!b) return null;
  return {
    id: b.id,
    name: b.name,
    bizType: b.bizType || "other",
    kraPin: b.kraPin || null,
    phone: b.phone || null,
    email: b.email || null,
    address: b.address || null,
    county: b.county || null,
    town: b.town || null,
    logo: b.logo || null,
    branches: branchRows
      .filter((r) => r.active !== false)
      .map((r) => ({ id: r.id, name: r.name, county: r.county || null, town: r.town || null, address: r.address || null, phone: r.phone || null, isMain: !!r.isMain })),
  };
}

export async function branchesOf(businessId: number): Promise<any[]> {
  return branches.find({ businessId, active: { $ne: false } }).sort({ isMain: -1, id: 1 }).lean();
}

export async function userNames(ids: number[]): Promise<Map<number, any>> {
  if (!ids.length) return new Map();
  const rows = await users.find({ id: { $in: ids } }).lean();
  return new Map(rows.map((u: any) => [u.id, u]));
}
