import { z } from "zod";
import { createRouter, publicQuery } from "./middleware";
import { paypalPayments, nextSeq } from "@db/schema";
import { createOrder } from "./lib/paypal";
import { env } from "./lib/env";
import { amountDueForOrders, limitPayments } from "./lib/payment-guard";

export const paypalRouter = createRouter({
  // ── Create order, get the buyer's approval redirect URL ────────
  createOrder: publicQuery
    // amountKes from the browser is ignored: the total comes from the orders.
    .input(z.object({ amountKes: z.number().positive().optional(), orderIds: z.array(z.number()).min(1, "Nothing to pay for") }))
    .mutation(async ({ ctx, input }) => {
      limitPayments(ctx.req);
      const amountKes = await amountDueForOrders(input.orderIds);
      const paymentId = await nextSeq("paypal_payments");
      const amountUsd = Math.round((amountKes / env.paypal.kesToUsdRate) * 100) / 100;

      const result = await createOrder({
        amountUsd,
        referenceId: `SS-${paymentId}`,
        returnUrl: `${env.paypal.returnUrl}?paymentId=${paymentId}`,
        cancelUrl: `${env.paypal.cancelUrl}?paymentId=${paymentId}`,
      });

      await paypalPayments.create({
        id: paymentId,
        orderIds: input.orderIds ?? [],
        paypalOrderId: result.orderId,
        amountKes,
        amountUsd,
        status: "pending",
      });

      return { approveUrl: result.approveUrl, paymentId, amountUsd };
    }),

  // ── Poll for the checkout modal (buyer may still be on PayPal's page) ──
  getById: publicQuery
    .input(z.object({ paymentId: z.number() }))
    .query(async ({ input }) => {
      return await paypalPayments.findOne({ id: input.paymentId }).lean();
    }),
});
