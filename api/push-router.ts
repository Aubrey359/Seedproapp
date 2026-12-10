import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, publicQuery } from "./middleware";
import { pushSubscriptions } from "@db/schema";
import { pushPublicKey, isPushEndpoint } from "./lib/push";
import { checkRateLimit } from "./lib/rate-limit";
import { clientIp } from "./lib/payment-guard";

const endpoint = z.string().max(1000);

export const pushRouter = createRouter({
  // The public half of our signing key; the browser needs it to subscribe.
  publicKey: publicQuery.query(async () => ({ publicKey: await pushPublicKey() })),

  // A phone turned notifications on (or is refreshing its subscription).
  subscribe: publicQuery
    .input(
      z.object({
        endpoint,
        keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
        feed: z.boolean().optional(),
        orders: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!checkRateLimit(`pushsub:${clientIp(ctx.req)}`, 30, 60 * 60 * 1000)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Please try again later" });
      }
      if (!isPushEndpoint(input.endpoint)) throw new TRPCError({ code: "BAD_REQUEST", message: "Unsupported browser" });
      const set: Record<string, unknown> = { keys: input.keys };
      if (ctx.user) set.userId = ctx.user.id;
      if (input.feed !== undefined) set.feed = input.feed;
      if (input.orders !== undefined) set.orders = input.orders;
      // The phone belongs to whoever is signed in on it now (none = buyer
      // browsing signed out: Farmer Updates only, no order notices).
      const unset: Record<string, 1> = { lastError: 1 };
      if (!ctx.user) unset.userId = 1;
      await pushSubscriptions.updateOne({ endpoint: input.endpoint }, { $set: set, $unset: unset }, { upsert: true });
      return { ok: true };
    }),

  unsubscribe: publicQuery
    .input(z.object({ endpoint }))
    .mutation(async ({ input }) => {
      await pushSubscriptions.deleteOne({ endpoint: input.endpoint });
      return { ok: true };
    }),
});
