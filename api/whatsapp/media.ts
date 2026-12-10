// Download a photo a farmer sent on WhatsApp and turn it into a data URL
// the listing can store. Returns null when it isn't a photo we can use.
import { env } from "../lib/env";
import { decodeImageDataUrl } from "../lib/avatar";

// WhatsApp already compresses photos (usually 100–300 KB); this cap only
// stops oversized files sent "as a document".
export const MAX_WHATSAPP_PHOTO_BYTES = 600_000;
const OK_TYPES = ["image/jpeg", "image/png", "image/webp"];

async function readCapped(res: Response): Promise<Buffer | null> {
  if (!res.ok) return null;
  const len = Number(res.headers.get("content-length") || 0);
  if (len > MAX_WHATSAPP_PHOTO_BYTES) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.length <= MAX_WHATSAPP_PHOTO_BYTES ? buf : null;
}

function toDataUrl(mime: string, bytes: Buffer): string | null {
  const type = (mime || "").split(";")[0].trim().toLowerCase();
  if (!OK_TYPES.includes(type)) return null;
  const url = `data:${type};base64,${bytes.toString("base64")}`;
  // Make sure the bytes really are that kind of image.
  return decodeImageDataUrl(url, MAX_WHATSAPP_PHOTO_BYTES) ? url : null;
}

// Meta Cloud API: the webhook gives a media id; ask the Graph API for a
// short-lived download link, then fetch it with the same token.
export async function fetchMetaPhoto(mediaId: string): Promise<string | null> {
  const wa = env.whatsapp;
  if (!wa.token || !/^\d+$/.test(mediaId)) return null;
  try {
    const meta = await fetch(`https://graph.facebook.com/v21.0/${mediaId}`, {
      headers: { Authorization: `Bearer ${wa.token}` },
    });
    if (!meta.ok) return null;
    const info: any = await meta.json();
    if (!info?.url || !OK_TYPES.includes(String(info.mime_type || "").split(";")[0])) return null;
    if (Number(info.file_size || 0) > MAX_WHATSAPP_PHOTO_BYTES) return null;
    const bytes = await readCapped(await fetch(info.url, { headers: { Authorization: `Bearer ${wa.token}` } }));
    return bytes ? toDataUrl(info.mime_type, bytes) : null;
  } catch (err) {
    console.error("[whatsapp media]", err);
    return null;
  }
}

// Twilio: the webhook gives MediaUrl0 on api.twilio.com, fetched with the
// account's SID and auth token. Only Twilio's own host is ever fetched.
export async function fetchTwilioPhoto(mediaUrl: string, contentType: string): Promise<string | null> {
  const wa = env.whatsapp;
  if (!wa.token || !OK_TYPES.includes(String(contentType).split(";")[0])) return null;
  let u: URL;
  try { u = new URL(mediaUrl); } catch { return null; }
  if (u.protocol !== "https:" || u.hostname !== "api.twilio.com") return null;
  try {
    const [sid, auth] = wa.token.split(":");
    const res = await fetch(u.toString(), {
      headers: { Authorization: "Basic " + Buffer.from(`${sid}:${auth}`).toString("base64") },
    });
    const bytes = await readCapped(res);
    return bytes ? toDataUrl(res.headers.get("content-type") || contentType, bytes) : null;
  } catch (err) {
    console.error("[whatsapp media]", err);
    return null;
  }
}
