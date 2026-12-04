// Shared "phone number = identity" helper. Used by the WhatsApp bot and by
// public web endpoints (like the Sell form) that have no login system to
// rely on — both find-or-create the same farmer record by phone.
import { users, nextSeq } from "@db/schema";

export async function findOrCreateFarmerByPhone(phone: string, name?: string, userType?: string): Promise<any> {
  const type = userType && ["farmer", "buyer", "aggregator"].includes(userType) ? userType : undefined;
  let user: any = await users.findOne({ phone }).lean();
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
