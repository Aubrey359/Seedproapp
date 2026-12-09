import { TRPCError } from "@trpc/server";
import { orders } from "@db/schema";
import { checkRateLimit } from "./rate-limit";

// The amount to charge always comes from the orders stored on the server,
// never from the browser: otherwise someone could pay KSh 1 for a large
// order and still have it marked paid when the payment completes.
export async function amountDueForOrders(orderIds: number[]): Promise<number> {
  const ids = [...new Set(orderIds)];
  const rows: any[] = await orders.find({ id: { $in: ids }, status: "pending" }).lean();
  if (!ids.length || rows.length !== ids.length) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Some of these orders can't be paid any more (already paid or cancelled). Please start checkout again.",
    });
  }
  const total = rows.reduce((s, o) => s + Number(o.totalAmount || 0), 0);
  return Math.round(total * 100) / 100;
}

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

// Stops scripts from hammering the payment providers (e.g. sending endless
// M-Pesa prompts to someone's phone).
export function limitPayments(req: Request, extraKey?: string) {
  const ok = checkRateLimit(`pay-ip:${clientIp(req)}`, 15, 10 * 60 * 1000)
    && (!extraKey || checkRateLimit(`pay:${extraKey}`, 5, 10 * 60 * 1000));
  if (!ok) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many payment attempts. Please wait a few minutes and try again." });
  }
}
