// Shared "phone number = identity" helper. Used by the WhatsApp bot and by
// public web endpoints (like the Sell form) that have no login system to
// rely on — both find-or-create the same farmer record by phone.
import { users, nextSeq } from "@db/schema";

export async function findOrCreateFarmerByPhone(phone: string, name?: string, userType?: string): Promise<any> {
  const type = userType && ["farmer", "buyer", "aggregator", "business"].includes(userType) ? userType : undefined;
  // Oldest account first: a number can also be saved on a Google account
  // (as its WhatsApp contact), and that must never redirect the original
  // phone-based account's future listings or bot messages elsewhere.
  let user: any = await users.findOne({ phone }).sort({ id: 1 }).lean();
  if (!user) {
    const id = await nextSeq("users");
    const created = await users.create({
      id,
      unionId: "wa_" + phone,
      phone,
      name: name || null,
      userType: type || "farmer",
    });
    user = created.toObject();
  } else {
    const updates: Record<string, unknown> = {};
    if (name && !user.name) updates.name = name;
    if (type && user.userType !== type) updates.userType = type;
    if (Object.keys(updates).length) {
      await users.updateOne({ phone }, { $set: updates });
      Object.assign(user, updates);
    }
  }
  return user;
}

// Kenyan numbers arrive as 0712…, 254712…, +254712… or 712… — normalise to
// +254… so they're stored one way and are a valid WhatsApp address.
export function normalizeKenyanPhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+254")) return digits;
  if (digits.startsWith("254")) return "+" + digits;
  if (digits.startsWith("0")) return "+254" + digits.slice(1);
  if (/^[17]\d{8}$/.test(digits)) return "+254" + digits;
  return digits.startsWith("+") ? digits : "+" + digits;
}

export const isKenyanMobile = (phone: string) => /^\+254[17]\d{8}$/.test(phone);
