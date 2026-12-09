import { z } from "zod";
import { createRouter, publicQuery } from "./middleware";
import { mpesaPayments, nextSeq } from "@db/schema";
import { stkPush, stkQuery, normalizePhone } from "./lib/mpesa";
import { amountDueForOrders, limitPayments } from "./lib/payment-guard";

export const mpesaRouter = createRouter({
  // ── Initiate STK Push ────────────────────────────────────────
  stkPush: publicQuery
    .input(
      z.object({
        phone: z.string().min(9, "Invalid phone number"),
        // Ignored: the amount is worked out from the orders on the server.
        amount: z.number().positive("Amount must be positive").optional(),
        orderIds: z.array(z.number()).min(1, "Nothing to pay for"),
        accountRef: z.string().default("ShambaSokoni"),
        description: z.string().default("Farm Produce Payment"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      limitPayments(ctx.req, `mpesa:${normalizePhone(input.phone)}`);
      const amount = await amountDueForOrders(input.orderIds);
      const result = await stkPush({
        phone: input.phone,
        amount,
        accountRef: input.accountRef,
        description: input.description,
      });

      // Persist payment record
      const paymentId = await nextSeq("mpesa_payments");
      await mpesaPayments.create({
        id: paymentId,
        orderIds: input.orderIds ?? [],
        checkoutRequestId: result.checkoutRequestId,
        merchantRequestId: result.merchantRequestId,
        phone: normalizePhone(input.phone),
        amount,
        accountRef: input.accountRef,
        status: "pending",
      });

      return {
        checkoutRequestId: result.checkoutRequestId,
        customerMessage: result.customerMessage,
        paymentId,
      };
    }),

  // ── Query Payment Status ─────────────────────────────────────
  checkStatus: publicQuery
    .input(z.object({ checkoutRequestId: z.string() }))
    .query(async ({ input }) => {
      // First check our own DB (callback may have arrived already)
      const payment: any = await mpesaPayments
        .findOne({ checkoutRequestId: input.checkoutRequestId })
        .lean();

      if (payment?.status === "completed") {
        return { status: "completed", receipt: payment.mpesaReceiptNumber };
      }
      if (payment?.status === "failed" || payment?.status === "cancelled") {
        return { status: payment.status, receipt: null };
      }

      // Query Daraja for live status
      try {
        const query = await stkQuery(input.checkoutRequestId);
        if (query.resultCode === "0") return { status: "completed", receipt: null };
        if (query.resultCode === "1032") return { status: "cancelled", receipt: null };
        return { status: "pending", receipt: null };
      } catch {
        return { status: "pending", receipt: null };
      }
    }),

  // ── Get payment by order ─────────────────────────────────────
  getByOrder: publicQuery
    .input(z.object({ orderId: z.number() }))
    .query(async ({ input }) => {
      // Mongo matches array-contains for equality queries, so this finds any
      // payment whose orderIds includes this order — no $in needed.
      const payment = await mpesaPayments.findOne({ orderIds: input.orderId }).lean();
      return payment ?? null;
    }),
});
