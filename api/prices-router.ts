import { z } from "zod";
import { createRouter, publicQuery, authedQuery } from "./middleware";
import { marketPrices, priceAlerts, users, pushSubscriptions, nextSeq, omitMongo } from "@db/schema";
import { sendSms, sendWhatsApp, isSmsConfigured, isWhatsAppConfigured } from "./whatsapp/send";
import { sendPush } from "./lib/push";

// Checks active, not-yet-triggered alerts for one crop against its just-
// updated prices and texts anyone whose condition now matches. Called right
// after an admin updates today's price — that's the only place prices ever
// actually change in this app, so there's no need for a separate scheduled
// job to poll for changes. One-shot: a matched alert is marked triggered
// and deactivated rather than re-firing on every later update for the same
// crop (a farmer who wants to be notified again can just set a new one).
const SENDING_HOLD_MS = 5 * 60 * 1000;

// Tells one person their price was reached: phone notification and SMS, with
// WhatsApp when the SMS is refused. True only if something really went out.
async function deliverPriceAlert(userId: number, title: string, body: string): Promise<boolean> {
  const user: any = await users.findOne({ id: userId }, { phone: 1 }).lean();
  const pushed = await sendPush({ userId }, { title, body, url: "/#prices", tag: "price-alert" }).catch(() => 0);
  let texted = false;
  if (user?.phone) {
    const text = `Shamba Sokoni: ${body} Check Live Prices on shambasokoni.com.`;
    if (isSmsConfigured()) texted = await sendSms(user.phone, text).catch(() => false);
    if (!texted && isWhatsAppConfigured()) texted = await sendWhatsApp(user.phone, text).catch(() => false);
  }
  return pushed > 0 || texted;
}

// Runs whenever a price is saved. An alert only counts as sent once a message
// has gone out; if none could be, it stays on and is tried again with the
// next price that meets the target.
export async function checkAndFirePriceAlerts(cropName: string, wholesalePrice: number, retailPrice: number): Promise<void> {
  const candidates = await priceAlerts.find({ cropName, active: true, triggered: false }).lean();
  for (const alert of candidates as any[]) {
    const above = alert.condition === "above";
    const matches = above
      ? wholesalePrice >= alert.targetPrice || retailPrice >= alert.targetPrice
      : wholesalePrice <= alert.targetPrice || retailPrice <= alert.targetPrice;
    if (!matches) continue;
    const price = above ? Math.max(wholesalePrice, retailPrice) : Math.min(wholesalePrice, retailPrice);

    // Hold the alert so two prices saved together can't message twice.
    const now = new Date();
    const held = await priceAlerts.findOneAndUpdate(
      {
        id: alert.id, active: true, triggered: false,
        $or: [{ sendingAt: null }, { sendingAt: { $lt: new Date(now.getTime() - SENDING_HOLD_MS) } }],
      },
      { $set: { sendingAt: now, reachedAt: now, reachedPrice: price } },
    ).lean();
    if (!held) continue;

    const sent = await deliverPriceAlert(
      alert.userId,
      `${cropName} price alert`,
      `${cropName} ${above ? "has gone above" : "has dropped below"} your target of KSh ${alert.targetPrice}. It is now KSh ${price}/kg.`,
    ).catch(() => false);
    await priceAlerts.updateOne(
      { id: alert.id },
      sent ? { $set: { triggered: true, active: false }, $unset: { sendingAt: 1 } } : { $unset: { sendingAt: 1 } },
    );
    if (!sent) console.warn(`[price-alert] could not reach user ${alert.userId}; alert ${alert.id} stays on`);
  }
}

// Prices older than this are hidden from the public site rather than shown
// as if they were current.
const FRESH_DAYS = 7;
function freshSince(): string {
  return new Date(Date.now() - FRESH_DAYS * 86400000).toISOString().split("T")[0];
}

export const pricesRouter = createRouter({
  // ─── Market Prices ───
  getByTown: publicQuery
    .input(z.object({ town: z.string() }))
    .query(async ({ input }) => {
      // Prices are updated by hand (no scheduled job), so requiring an
      // exact match to today's date would leave the page empty the moment
      // a day goes by without an admin update. Show whatever the most
      // recent priced day for this town actually is instead.
      const latest: any = await marketPrices
        .findOne({ town: input.town, priceDate: { $gte: freshSince() } })
        .sort({ priceDate: -1 })
        .lean();
      if (!latest) return [];
      return omitMongo(
        await marketPrices
          .find({ town: input.town, priceDate: latest.priceDate })
          .sort({ cropName: 1 })
          .lean(),
      );
    }),

  getTrends: publicQuery
    .input(
      z.object({
        cropName: z.string(),
        town: z.string(),
        days: z.number().default(7),
      }),
    )
    .query(async ({ input }) => {
      return omitMongo(
        await marketPrices
          .find({ cropName: input.cropName, town: input.town })
          .sort({ priceDate: -1 })
          .limit(input.days)
          .lean(),
      );
    }),

  getTowns: publicQuery.query(async () => {
    // Only markets with a price from the last week, busiest first.
    const rows = await marketPrices.aggregate([
      { $match: { priceDate: { $gte: freshSince() } } },
      { $group: { _id: "$town", n: { $sum: 1 } } },
      { $sort: { n: -1, _id: 1 } },
    ]);
    return rows.map((r: any) => r._id as string);
  }),

  // ─── Price Alerts ───
  createAlert: authedQuery
    .input(
      z.object({
        cropName: z.string(),
        town: z.string().optional(),
        condition: z.enum(["above", "below"]),
        targetPrice: z.number().positive(),
        notificationMethod: z.enum(["whatsapp", "sms", "in_app"]).default("in_app"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const id = await nextSeq("price_alerts");
      await priceAlerts.create({
        id,
        userId: ctx.user.id,
        cropName: input.cropName,
        town: input.town ?? null,
        condition: input.condition,
        targetPrice: input.targetPrice,
        notificationMethod: input.notificationMethod,
        active: true,
        triggered: false,
      });
      // Lets the page ask for a number when there is no way to tell them.
      const [me, push] = await Promise.all([
        users.findOne({ id: ctx.user.id }, { phone: 1 }).lean() as any,
        pushSubscriptions.exists({ userId: ctx.user.id }),
      ]);
      return { id, reachable: !!me?.phone || !!push };
    }),

  getMyAlerts: authedQuery.query(async ({ ctx }) => {
    return omitMongo(await priceAlerts.find({ userId: ctx.user.id }).sort({ createdAt: -1 }).lean());
  }),

  deleteAlert: authedQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await priceAlerts.deleteOne({ id: input.id, userId: ctx.user.id });
      return { success: true };
    }),
});
