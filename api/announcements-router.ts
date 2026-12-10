import { z } from "zod";
import { createRouter, publicQuery } from "./middleware";
import { TRPCError } from "@trpc/server";
import { announcements, adRequests, nextSeq, omitMongo } from "@db/schema";
import { normalizeKenyanPhone, isKenyanMobile } from "./lib/identity";
import { checkRateLimit } from "./lib/rate-limit";
import { clientIp } from "./lib/payment-guard";

export const announcementsRouter = createRouter({
  // Ads always show; events quietly stop showing once their date has
  // passed (undated events are treated as evergreen) — a farmer should
  // never see "upcoming" pointing at something already over.
  list: publicQuery
    .input(z.object({ type: z.enum(["ad", "event"]).optional() }).optional())
    .query(async ({ input }) => {
      const now = new Date();
      const upcoming = { $or: [{ eventDate: { $gte: now } }, { eventDate: null }] };
      let filter: any = { active: true };
      if (input?.type === "ad") filter.type = "ad";
      else if (input?.type === "event") filter = { ...filter, type: "event", ...upcoming };
      else filter.$or = [{ type: "ad" }, { type: "event", eventDate: { $gte: now } }, { type: "event", eventDate: null }];

      return omitMongo(await announcements.find(filter).sort({ createdAt: -1 }).lean());
    }),

  // "Subscribe to advertise" on the Blog page: a company leaves its details
  // and the team gets back to them. One open request per phone number.
  requestAdvert: publicQuery
    .input(z.object({
      company: z.string().trim().min(2).max(80),
      phone: z.string().trim().min(9).max(20),
      products: z.string().trim().max(300).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      if (!checkRateLimit(`adreq:${clientIp(ctx.req)}`, 5, 60 * 60 * 1000)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many requests. Please try again later." });
      }
      const phone = normalizeKenyanPhone(input.phone);
      if (!isKenyanMobile(phone)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Please enter a Kenyan mobile number, e.g. 0712 345 678." });
      }
      const open = await adRequests.findOne({ phone, status: { $ne: "done" } }).lean();
      if (open) {
        await adRequests.updateOne({ id: (open as any).id }, { $set: { company: input.company, products: input.products || (open as any).products } });
        return { ok: true, already: true };
      }
      const id = await nextSeq("adRequests");
      await adRequests.create({ id, company: input.company, phone, products: input.products || undefined });
      return { ok: true, already: false };
    }),
});
