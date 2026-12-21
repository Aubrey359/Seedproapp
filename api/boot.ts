import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { HttpBindings } from "@hono/node-server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "./router";
import { createContext } from "./context";
import { env } from "./lib/env";
import { createOAuthCallbackHandler } from "./kimi/auth";
import { Paths } from "@contracts/constants";
import { mpesaPayments, paypalPayments, pesapalPayments, orders, users } from "@db/schema";
import { connectDb } from "./lib/db";
import { decodeImageDataUrl } from "./lib/avatar";
import { registerSharePages } from "./lib/share-pages";
import adminRouter from "./admin-router";
import whatsappRouter from "./whatsapp-router";
import { zaoChatHandler } from "./zao-chat";
import { sendWhatsApp } from "./whatsapp/send";
import { notifyFarmersOfPaidOrders } from "./lib/order-alerts";
import { captureOrder } from "./lib/paypal";
import { getTransactionStatus } from "./lib/pesapal";

// Connect to MongoDB and seed on first run (non-blocking for the frontend)
connectDb();

const app = new Hono<{ Bindings: HttpBindings }>();

app.use(bodyLimit({ maxSize: 50 * 1024 * 1024 }));

// Browser security headers on every response. No full Content-Security-
// Policy yet (the pages use inline scripts and several outside services),
// but these block the common attacks: other sites framing ours to trick
// clicks, MIME sniffing, leaking full URLs to other sites, and plain-HTTP
// downgrades. The opener policy keeps Google sign-in's popup working.
app.use(async (c, next) => {
  await next();
  let h: Headers;
  try {
    h = c.res.headers;
    h.set("X-Content-Type-Options", "nosniff");
  } catch {
    return; // some proxied responses have read-only headers; skip those
  }
  h.set("X-Frame-Options", "SAMEORIGIN");
  h.set("Content-Security-Policy", "frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  h.set("Permissions-Policy", "camera=(self), geolocation=(self), microphone=(), payment=(self)");
  if (env.isProduction) h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
});
app.get(Paths.oauthCallback, createOAuthCallbackHandler());

// ── M-Pesa Daraja callback webhook ───────────────────────────
app.post("/api/mpesa/callback", async (c) => {
  try {
    const body = await c.req.json() as any;
    const stk  = body?.Body?.stkCallback;
    if (!stk) return c.json({ ResultCode: 0, ResultDesc: "Accepted" });

    const { CheckoutRequestID, ResultCode, ResultDesc, CallbackMetadata } = stk;
    await connectDb();

    // Fetch first so we have the payer's phone number for the WhatsApp
    // alert below regardless of which branch runs.
    const payment: any = await mpesaPayments
      .findOne({ checkoutRequestId: CheckoutRequestID })
      .lean();

    if (ResultCode === 0) {
      // Successful payment — extract receipt & transaction date
      const items: any[] = CallbackMetadata?.Item ?? [];
      const get = (name: string) => items.find((i: any) => i.Name === name)?.Value;

      const receipt = String(get("MpesaReceiptNumber") ?? "");
      const txDate  = String(get("TransactionDate")    ?? "");

      await mpesaPayments.updateOne(
        { checkoutRequestId: CheckoutRequestID },
        {
          $set: {
            status: "completed",
            mpesaReceiptNumber: receipt,
            transactionDate: txDate,
            resultCode: ResultCode,
            resultDesc: ResultDesc,
            rawCallback: body,
          },
        },
      );

      // Mark associated orders as confirmed
      if (payment?.orderIds?.length) {
        await orders.updateMany({ id: { $in: payment.orderIds } }, { $set: { status: "confirmed", paidAt: new Date() } });
        notifyFarmersOfPaidOrders(payment.orderIds).catch((e) => console.error("order alert error:", e));
      }

      // Activate Premium — 30 days from now, regardless of any time left on
      // a prior subscription, since Daraja doesn't tell us this was a
      // renewal vs a fresh purchase and stacking is more surprising than
      // simply resetting the clock on payment.
      if (payment?.purpose === "premium" && payment?.farmerId) {
        await users.updateOne(
          { id: payment.farmerId },
          { $set: { premium: true, premiumExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) } },
        );
      }

      if (payment?.phone) {
        const amount = payment.amount ? `KES ${Number(payment.amount).toLocaleString()}` : "your payment";
        sendWhatsApp(
          payment.phone,
          `✅ Payment received!\n\n${amount} confirmed${receipt ? ` (M-Pesa receipt ${receipt})` : ""}. Thank you for using Shamba Pay.`,
        ).catch(() => {});
      }
    } else {
      await mpesaPayments.updateOne(
        { checkoutRequestId: CheckoutRequestID },
        {
          $set: {
            status: ResultCode === 1032 ? "cancelled" : "failed",
            resultCode: ResultCode,
            resultDesc: ResultDesc,
            rawCallback: body,
          },
        },
      );

      // A failed/cancelled payment shouldn't leave its orders stuck at
      // "pending" forever — the buyer never actually paid for them.
      if (payment?.orderIds?.length) {
        await orders.updateMany({ id: { $in: payment.orderIds } }, { $set: { status: "cancelled" } });
      }

      if (payment?.phone) {
        const isCancelled = ResultCode === 1032;
        sendWhatsApp(
          payment.phone,
          isCancelled
            ? `⚠️ M-Pesa payment cancelled. Reply to try again when you're ready.`
            : `❌ M-Pesa payment failed. ${ResultDesc || "Please try again."}`,
        ).catch(() => {});
      }
    }

    return c.json({ ResultCode: 0, ResultDesc: "Accepted" });
  } catch (err) {
    console.error("M-Pesa callback error:", err);
    return c.json({ ResultCode: 0, ResultDesc: "Accepted" }); // always 200 to Daraja
  }
});

// ── PayPal: buyer's browser lands here after approving on PayPal's site ──
app.get("/api/paypal/return", async (c) => {
  const paymentId = Number(c.req.query("paymentId"));
  if (!paymentId || isNaN(paymentId)) return c.redirect("/?pay=error&provider=paypal", 302);
  await connectDb();
  const payment: any = await paypalPayments.findOne({ id: paymentId }).lean();
  if (!payment) return c.redirect("/?pay=error&provider=paypal", 302);

  try {
    const capture = await captureOrder(payment.paypalOrderId);
    const completed = capture.status === "COMPLETED";
    await paypalPayments.updateOne(
      { id: paymentId },
      {
        $set: {
          status: completed ? "completed" : "failed",
          captureId: capture.captureId,
          payerEmail: capture.payerEmail,
          rawCapture: capture.raw,
        },
      },
    );
    if (payment.orderIds?.length) {
      await orders.updateMany(
        { id: { $in: payment.orderIds } },
        { $set: completed ? { status: "confirmed", paidAt: new Date() } : { status: "cancelled" } },
      );
      if (completed) notifyFarmersOfPaidOrders(payment.orderIds).catch((e) => console.error("order alert error:", e));
    }
    return c.redirect(`/?pay=${completed ? "success" : "failed"}&provider=paypal`, 302);
  } catch (err) {
    console.error("PayPal capture error:", err);
    await paypalPayments.updateOne({ id: paymentId }, { $set: { status: "failed" } });
    if (payment.orderIds?.length) {
      await orders.updateMany({ id: { $in: payment.orderIds } }, { $set: { status: "cancelled" } });
    }
    return c.redirect("/?pay=failed&provider=paypal", 302);
  }
});

// ── PayPal: buyer cancelled on PayPal's site ─────────────────────
app.get("/api/paypal/cancel", async (c) => {
  const paymentId = Number(c.req.query("paymentId"));
  if (paymentId) {
    await connectDb();
    const payment: any = await paypalPayments.findOneAndUpdate(
      { id: paymentId },
      { $set: { status: "cancelled" } },
    ).lean();
    if (payment?.orderIds?.length) {
      await orders.updateMany({ id: { $in: payment.orderIds } }, { $set: { status: "cancelled" } });
    }
  }
  return c.redirect("/?pay=cancelled&provider=paypal", 302);
});

// ── Pesapal: buyer's browser lands here after their hosted payment page ──
app.get("/api/pesapal/return", async (c) => {
  const orderTrackingId = c.req.query("OrderTrackingId") || c.req.query("orderTrackingId");
  if (!orderTrackingId) return c.redirect("/?pay=error&provider=pesapal", 302);

  await connectDb();
  try {
    const result = await getTransactionStatus(orderTrackingId);
    const completed = result.statusDescription === "COMPLETED";
    const failed = result.statusDescription === "FAILED" || result.statusDescription === "INVALID";
    const payment: any = await pesapalPayments.findOneAndUpdate(
      { orderTrackingId },
      {
        $set: {
          status: completed ? "completed" : failed ? "failed" : "pending",
          paymentMethod: result.paymentMethod,
          confirmationCode: result.confirmationCode,
          rawStatus: result.raw,
        },
      },
    );
    if (payment?.orderIds?.length && (completed || failed)) {
      await orders.updateMany(
        { id: { $in: payment.orderIds } },
        { $set: completed ? { status: "confirmed", paidAt: new Date() } : { status: "cancelled" } },
      );
      if (completed) notifyFarmersOfPaidOrders(payment.orderIds).catch((e) => console.error("order alert error:", e));
    }
    return c.redirect(`/?pay=${completed ? "success" : failed ? "failed" : "pending"}&provider=pesapal`, 302);
  } catch (err) {
    console.error("Pesapal return status check error:", err);
    return c.redirect("/?pay=failed&provider=pesapal", 302);
  }
});

// ── Pesapal: server-to-server IPN (source of truth, independent of the
// buyer's browser actually completing the redirect back) ────────────────
app.get("/api/pesapal/ipn", async (c) => {
  const orderTrackingId = c.req.query("OrderTrackingId") || c.req.query("orderTrackingId");
  if (!orderTrackingId) return c.json({ ok: false }, 400);

  await connectDb();
  try {
    const result = await getTransactionStatus(orderTrackingId);
    const completed = result.statusDescription === "COMPLETED";
    const failed = result.statusDescription === "FAILED" || result.statusDescription === "INVALID";
    const payment: any = await pesapalPayments.findOneAndUpdate(
      { orderTrackingId },
      {
        $set: {
          status: completed ? "completed" : failed ? "failed" : "pending",
          paymentMethod: result.paymentMethod,
          confirmationCode: result.confirmationCode,
          rawStatus: result.raw,
        },
      },
    );
    if (payment?.orderIds?.length && (completed || failed)) {
      await orders.updateMany(
        { id: { $in: payment.orderIds } },
        { $set: completed ? { status: "confirmed", paidAt: new Date() } : { status: "cancelled" } },
      );
      if (completed) notifyFarmersOfPaidOrders(payment.orderIds).catch((e) => console.error("order alert error:", e));
    }
    return c.json({ ok: true });
  } catch (err) {
    console.error("Pesapal IPN error:", err);
    return c.json({ ok: false }, 500);
  }
});

// Zao farming chat — streamed replies (Server-Sent Events)
app.post("/api/zao/chat", zaoChatHandler);

app.use("/api/trpc/*", async (c) => {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: c.req.raw,
    router: appRouter,
    createContext,
  });
});

// Uploaded profile pictures. The URL carries a version (?v=...) that
// changes with every new photo, so browsers can cache each one for good.
app.get("/api/avatar/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id < 1) return c.body(null, 404);
  const u: any = await users.findOne({ id }).select("+avatarImage").lean();
  const img = u?.avatarImage ? decodeImageDataUrl(u.avatarImage) : null;
  if (!img) return c.body(null, 404);
  return c.body(img.bytes, 200, {
    "Content-Type": img.type,
    "Cache-Control": "public, max-age=31536000, immutable",
  });
});

// Admin dashboard API (key-gated REST)
app.route("/api/admin", adminRouter);

// WhatsApp bot webhook + simulator
app.route("/api/whatsapp", whatsappRouter);

// Listing photos, shareable listing pages (/l/<id>) and the sitemap.
registerSharePages(app);

app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

export default app;

// Start the standalone server whenever we're actually running outside Vite's
// dev-server plugin. NODE_ENV=production is one signal, but relying on it
// alone is fragile — it silently does nothing if a host forgets to set it.
// PORT is injected by Render (and most PaaS hosts) unconditionally, so treat
// its presence as an equally valid "start listening" signal.
if (env.isProduction || process.env.PORT) {
  const { serve } = await import("@hono/node-server");
  const { serveStaticFiles } = await import("./lib/vite");
  serveStaticFiles(app);

  // Tidy up duplicate listings (same account, same produce, amount, price
  // and place) shortly after start and then every 6 hours.
  const { removeDuplicateListings } = await import("./lib/my-listings");
  const dedupe = () => connectDb().then(() => removeDuplicateListings()).catch((err) => console.error("[dedupe]", err));
  setTimeout(dedupe, 30_000);
  setInterval(dedupe, 6 * 60 * 60 * 1000);

  // Ask buyers to rate orders delivered in the last 3 days that haven't
  // been asked yet (e.g. delivered before this feature, or a missed send).
  const { askBuyerForReview } = await import("./lib/buyer-alerts");
  const askReviews = () => connectDb()
    .then(() => orders.find({ status: "delivered", reviewAskedAt: { $exists: false }, deliveredAt: { $gte: new Date(Date.now() - 3 * 864e5) } }, { id: 1 }).limit(200).lean())
    .then(async (rows: any[]) => { for (const o of rows) await askBuyerForReview(o.id); })
    .catch((err) => console.error("[reviews]", err));
  setTimeout(askReviews, 60_000);
  setInterval(askReviews, 3 * 60 * 60 * 1000);

  const port = parseInt(process.env.PORT || "3000");
  serve({ fetch: app.fetch, port }, () => {
    console.log(`Server running on http://localhost:${port}/`);
    console.log(env.googleClientId
      ? `Google sign-in: ON (client ${env.googleClientId.slice(0, 12)}…)`
      : "Google sign-in: OFF - GOOGLE_CLIENT_ID is not set, so the phone sign-in is shown instead");
  });
}
