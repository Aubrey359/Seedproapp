// WhatsApp webhook + local simulator.
import { Hono } from "hono";
import { env } from "./lib/env";
import { connectDb } from "./lib/db";
import { handleMessage } from "./whatsapp/bot";
import { sendWhatsApp } from "./whatsapp/send";
import { fetchMetaPhoto, fetchTwilioPhoto } from "./whatsapp/media";
import { isSafeImageDataUrl } from "./lib/avatar";
import { isAdminRequest } from "./lib/admin-auth";

const wa = new Hono();

// ── Meta verification handshake (GET) ────────────────────────
wa.get("/webhook", (c) => {
  const mode = c.req.query("hub.mode");
  const token = c.req.query("hub.verify_token");
  const challenge = c.req.query("hub.challenge");
  if (mode === "subscribe" && token === env.whatsapp.verifyToken) {
    return c.text(challenge ?? "");
  }
  return c.text("Forbidden", 403);
});

// ── Incoming messages (POST) ─────────────────────────────────
// Meta sends JSON; Twilio sends application/x-www-form-urlencoded — the two
// payload shapes are completely different, so branch on Content-Type.
wa.post("/webhook", async (c) => {
  try {
    await connectDb();
    const contentType = c.req.header("content-type") || "";

    if (contentType.includes("application/x-www-form-urlencoded")) {
      // Twilio inbound message: From=whatsapp:+254...&Body=...
      const form = await c.req.parseBody();
      const from = String(form.From ?? "").replace(/^whatsapp:/, "");
      const text = String(form.Body ?? "");
      // A photo comes as MediaUrl0 (+ its type); undefined means plain text.
      const photo = Number(form.NumMedia || 0) > 0
        ? await fetchTwilioPhoto(String(form.MediaUrl0 ?? ""), String(form.MediaContentType0 ?? ""))
        : undefined;
      if (from) {
        const reply = await handleMessage(from, text, photo);
        await sendWhatsApp(from, reply);
      }
      // Empty TwiML response — the actual reply is sent via sendWhatsApp() above.
      return c.text("<Response></Response>", 200, { "Content-Type": "text/xml" });
    }

    // Meta WhatsApp Cloud API payload shape (JSON).
    const body: any = await c.req.json().catch(() => ({}));
    const value = body?.entry?.[0]?.changes?.[0]?.value;
    const messages: any[] = value?.messages || [];

    for (const m of messages) {
      const from: string | undefined = m.from;
      const text: string = m.text?.body || m.button?.text || m.interactive?.list_reply?.title || m.image?.caption || "";
      // A photo (or an image sent as a document) comes as a media id.
      const mediaId = m.type === "image" ? m.image?.id : m.type === "document" && /^image\//.test(m.document?.mime_type || "") ? m.document?.id : undefined;
      const photo = mediaId ? await fetchMetaPhoto(String(mediaId)) : m.type === "document" || m.type === "sticker" ? null : undefined;
      if (from) {
        const reply = await handleMessage(from, text, photo);
        await sendWhatsApp(from, reply);
      }
    }
    return c.json({ ok: true });
  } catch (err) {
    console.error("[whatsapp webhook]", err);
    return c.json({ ok: true }); // always 200 so the provider doesn't retry-storm
  }
});

// ── Local simulator (admin-key gated) ────────────────────────
// Test the full conversation without a real WhatsApp number.
wa.post("/simulate", async (c) => {
  if (!(await isAdminRequest(c.req.raw.headers, c.req.query("key")))) return c.json({ error: "Unauthorized" }, 401);
  await connectDb();
  const { phone, text, image } = await c.req.json().catch(() => ({}));
  // The admin simulator can attach a photo (a data URL) to test the SELL flow.
  const photo = image === undefined ? undefined : typeof image === "string" && isSafeImageDataUrl(image, 600_000) ? image : null;
  const reply = await handleMessage(String(phone || "254700000001"), String(text || ""), photo);
  return c.json({ reply });
});

export default wa;
