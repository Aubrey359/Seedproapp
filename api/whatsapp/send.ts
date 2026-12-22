import { env } from "../lib/env";

// Send a WhatsApp text reply via the configured provider.
// With no provider set, runs in simulator mode (logs only) so the bot is
// fully testable before a real WhatsApp number is connected.
// True when a real WhatsApp provider is configured (not simulator mode), so
// the sign-in screen only offers WhatsApp codes when they can be delivered.
export function isWhatsAppConfigured(): boolean {
  const wa = env.whatsapp;
  return (wa.provider === "meta" && !!wa.token && !!wa.phoneId)
      || (wa.provider === "twilio" && !!wa.token && !!wa.number);
}

// Returns whether the provider accepted the message (always true in simulator
// mode). Callers that don't care can ignore the result, as before.
export async function sendWhatsApp(to: string, text: string): Promise<boolean> {
  const wa = env.whatsapp;
  try {
    if (wa.provider === "meta" && wa.token && wa.phoneId) {
      const res = await fetch(`https://graph.facebook.com/v21.0/${wa.phoneId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${wa.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: text } }),
      });
      if (!res.ok) console.error("[whatsapp send error]", res.status, await res.text().catch(() => ""));
      return res.ok;
    } else if (wa.provider === "twilio" && wa.token && wa.number) {
      const [sid, auth] = wa.token.split(":");
      const form = new URLSearchParams({
        From: `whatsapp:${wa.number}`,
        To: `whatsapp:${to}`,
        Body: text,
      });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: "POST",
        headers: {
          Authorization: "Basic " + Buffer.from(`${sid}:${auth}`).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
      });
      if (!res.ok) console.error("[whatsapp send error]", res.status, await res.text().catch(() => ""));
      return res.ok;
    } else {
      // Simulator mode — no provider configured yet.
      console.log(`[whatsapp:simulated → ${to}] ${text}`);
      return true;
    }
  } catch (err) {
    console.error("[whatsapp send error]", err);
    return false;
  }
}

// Sends a login code over WhatsApp. On Meta with an approved authentication
// template configured, uses it (so it reaches anyone, not just people inside
// the 24h chat window); otherwise falls back to a plain text message.
export async function sendWhatsAppOtp(to: string, code: string, text: string): Promise<boolean> {
  const wa = env.whatsapp;
  if (wa.provider !== "meta" || !wa.token || !wa.phoneId || !wa.otpTemplate) {
    return sendWhatsApp(to, text);
  }
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${wa.phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${wa.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: to.replace(/^\+/, ""),
        type: "template",
        template: {
          name: wa.otpTemplate,
          language: { code: wa.otpTemplateLang },
          components: [
            { type: "body", parameters: [{ type: "text", text: code }] },
            // Authentication templates carry a "copy code" button that takes the code too.
            { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
          ],
        },
      }),
    });
    if (!res.ok) console.error("[whatsapp otp error]", res.status, await res.text().catch(() => ""));
    return res.ok;
  } catch (err) {
    console.error("[whatsapp otp error]", err);
    return false;
  }
}

// Sends an approved Meta template with plain text body variables. Returns
// false when not on Meta (or on any error) so callers can fall back to text.
export async function sendWhatsAppTemplate(to: string, name: string, lang: string, params: string[]): Promise<boolean> {
  const wa = env.whatsapp;
  if (wa.provider !== "meta" || !wa.token || !wa.phoneId || !name) return false;
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${wa.phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${wa.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: to.replace(/^\+/, ""),
        type: "template",
        template: {
          name,
          language: { code: lang },
          components: [{
            type: "body",
            // Template variables can't contain newlines/tabs or 4+ spaces in a row.
            parameters: params.map((p) => ({ type: "text", text: String(p).replace(/\s+/g, " ").slice(0, 900) })),
          }],
        },
      }),
    });
    if (!res.ok) console.error("[whatsapp template error]", res.status, await res.text().catch(() => ""));
    return res.ok;
  } catch (err) {
    console.error("[whatsapp template error]", err);
    return false;
  }
}

// Plain SMS — for farmers on basic/feature phones who can't run WhatsApp.
// Uses Africa's Talking, not Twilio: standard Twilio phone numbers cannot
// send SMS to Kenya at all (long codes are unsupported there; the only
// permitted sender type, alphanumeric IDs, explicitly excludes P2P/OTP
// messages). Africa's Talking has direct Safaricom/Airtel relationships
// and is built for exactly this.
// Returns whether Africa's Talking accepted the message (always true in
// simulator mode). Note "accepted" isn't "delivered": a network can still drop
// it afterwards — e.g. Safaricom with a sender ID it hasn't approved.
export async function sendSms(to: string, text: string): Promise<boolean> {
  return (await sendSmsDetailed(to, text)).ok;
}

// True when real SMS can go out (not simulator mode).
export function isSmsConfigured(): boolean {
  return !!(env.africastalking.username && env.africastalking.apiKey);
}

// Same as sendSms, but also says why Africa's Talking refused a message
// (its per-recipient status, e.g. "InvalidSenderId", "UserInBlacklist",
// "InsufficientBalance") so the sign-in screen can show the real reason.
export async function sendSmsDetailed(to: string, text: string): Promise<{ ok: boolean; reason?: string }> {
  const at = env.africastalking;
  try {
    if (at.username && at.apiKey) {
      const base = at.env === "production"
        ? "https://api.africastalking.com"
        : "https://api.sandbox.africastalking.com";

      const form = new URLSearchParams({ username: at.username, to, message: text });
      if (at.senderId) form.set("from", at.senderId);

      const res = await fetch(`${base}/version1/messaging`, {
        method: "POST",
        headers: {
          apiKey: at.apiKey,
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
      });

      const data: any = await res.json().catch(() => null);
      const recipient = data?.SMSMessageData?.Recipients?.[0];
      if (!res.ok || !recipient || recipient.status !== "Success") {
        console.error("[sms send error]", JSON.stringify(data ?? { httpStatus: res.status }));
        const reason = recipient?.status || data?.SMSMessageData?.Message || `HTTP ${res.status}`;
        return { ok: false, reason: String(reason) };
      }
      return { ok: true };
    } else {
      console.log(`[sms:simulated → ${to}] ${text}`);
      return { ok: true };
    }
  } catch (err) {
    console.error("[sms send error]", err);
    return { ok: false, reason: "network error reaching Africa's Talking" };
  }
}
