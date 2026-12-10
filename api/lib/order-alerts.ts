import { orders, listings, users } from "@db/schema";
import { sendWhatsApp, sendWhatsAppTemplate } from "../whatsapp/send";
import { sendPush } from "./push";
import { qtyText, displayName } from "./selling-units";
import { env } from "./env";

// Tells farmers about orders the moment the buyer's payment is confirmed
// (M-Pesa, PayPal or Pesapal): a WhatsApp message to the phone on their
// account, plus a phone notification if they turned those on.
//
// Alerting on payment rather than on checkout means abandoned checkouts never
// ping anyone. Each order is claimed with farmerAlertedAt first, so the
// PayPal/Pesapal return page and the provider's own callback can't both
// alert for the same order.
export async function notifyFarmersOfPaidOrders(orderIds: number[]): Promise<void> {
  if (!orderIds?.length) return;
  const stamp = new Date();
  const claim = await orders.updateMany(
    { id: { $in: orderIds }, status: "confirmed", farmerAlertedAt: { $exists: false } },
    { $set: { farmerAlertedAt: stamp } },
  );
  if (!claim.modifiedCount) return;

  const rows: any[] = await orders.find({ id: { $in: orderIds }, farmerAlertedAt: stamp }).lean();
  if (!rows.length) return;

  const listingIds = [...new Set(rows.map((o) => o.listingId))];
  const people = [...new Set(rows.flatMap((o) => [o.farmerId, o.buyerId]))];
  const [ls, us]: [any[], any[]] = await Promise.all([
    listings.find({ id: { $in: listingIds } }).lean() as any,
    users.find({ id: { $in: people } }, { id: 1, name: 1, phone: 1 }).lean() as any,
  ]);
  const listingById = new Map(ls.map((l) => [l.id, l]));
  const userById = new Map(us.map((u) => [u.id, u]));

  // One message per farmer, even when a buyer paid for several of their items at once.
  const byFarmer = new Map<number, any[]>();
  for (const o of rows) {
    if (!byFarmer.has(o.farmerId)) byFarmer.set(o.farmerId, []);
    byFarmer.get(o.farmerId)!.push(o);
  }

  await Promise.all([...byFarmer].map(async ([farmerId, list]) => {
    const farmer = userById.get(farmerId);
    const items = list.map((o) => {
      const l = listingById.get(o.listingId) || {};
      return {
        id: o.id,
        what: `${qtyText(o.quantity, l.quantityUnit || "kg")} of ${displayName(l.cropName || "produce", l.variety)}`,
        total: Number(o.totalAmount) || 0,
        delivery: o.deliveryMethod === "delivery" ? "Delivery" : "Pickup",
        buyer: userById.get(o.buyerId)?.name || "A buyer",
      };
    });
    const total = items.reduce((s, i) => s + i.total, 0);
    const buyer = items[0].buyer;
    const summary = items.map((i) => `${i.what} (#${i.id})`).join(", ");

    sendPush(
      { userId: farmerId, orders: true },
      {
        title: "New paid order 🎉",
        body: `${buyer} paid KES ${total.toLocaleString()} for ${summary}. Open My Orders to arrange ${items[0].delivery.toLowerCase()}.`,
        url: "/?open=orders",
        tag: `order-${items[0].id}`,
      },
    ).catch(() => {});

    if (!farmer?.phone) return;
    const lines = items.map((i) => `📦 ${i.what} — order #${i.id}\n💰 KES ${i.total.toLocaleString()} · ${i.delivery}`);
    const text =
      `🛒 New paid order!\n\n${lines.join("\n\n")}\n\n👤 Buyer: ${buyer}\n\n` +
      `The money is held safely by Shamba Sokoni and paid to you once the buyer confirms delivery.\n` +
      `Open My Orders on shambasokoni.com to see the details.`;

    // Outside the 24h chat window Meta only delivers approved templates.
    const tpl = env.whatsapp.orderTemplate;
    const sent = tpl
      ? await sendWhatsAppTemplate(farmer.phone, tpl, env.whatsapp.orderTemplateLang, [
          summary, `KES ${total.toLocaleString()}`, buyer,
        ])
      : false;
    if (!sent) await sendWhatsApp(farmer.phone, text);
  }));
}
