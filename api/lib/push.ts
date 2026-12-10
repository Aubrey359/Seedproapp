// Phone notifications (Web Push). Works in Chrome/Android and other modern
// browsers; on iPhone only once the site is added to the Home Screen.
import { createECDH, createHmac, createCipheriv, randomBytes, generateKeyPairSync } from "crypto";
import { SignJWT, importJWK } from "jose";
import { pushKeys, pushSubscriptions } from "@db/schema";

// Standard Web Push, written out with Node's crypto so no extra package is
// needed: messages are encrypted for the phone (RFC 8291, aes128gcm) and
// signed with our VAPID key (RFC 8292).
const b64u = (b: Buffer) => b.toString("base64url");
const fromB64u = (s: string) => Buffer.from(s, "base64url");
const hmac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest();

type Vapid = { publicKey: string; jwk: { kty: "EC"; crv: "P-256"; x: string; y: string; d: string } };
let vapid: Promise<Vapid> | null = null;

function makeVapidKeys(): { publicKey: string; privateKey: string } {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk: any = privateKey.export({ format: "jwk" });
  const pub = Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)]);
  return { publicKey: b64u(pub), privateKey: jwk.d };
}

// Loads (or makes, the first time) the key pair that signs our pushes.
// VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY in the environment win if set.
function loadVapid(): Promise<Vapid> {
  if (!vapid) {
    vapid = (async () => {
      let pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
      if (!pub || !priv) {
        const fresh = makeVapidKeys();
        await pushKeys.updateOne(
          { name: "vapid" },
          { $setOnInsert: { name: "vapid", publicKey: fresh.publicKey, privateKey: fresh.privateKey } },
          { upsert: true },
        );
        const row: any = await pushKeys.findOne({ name: "vapid" }).lean();
        pub = row.publicKey; priv = row.privateKey;
      }
      const raw = fromB64u(pub!);
      return {
        publicKey: pub!,
        jwk: { kty: "EC" as const, crv: "P-256" as const, x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33, 65)), d: priv! },
      };
    })().catch((err) => { vapid = null; throw err; });
  }
  return vapid;
}

export async function pushPublicKey(): Promise<string> {
  return (await loadVapid()).publicKey;
}

// Encrypts `payload` for one subscription (RFC 8291 / RFC 8188 aes128gcm).
export function encryptPayload(p256dh: string, auth: string, payload: Buffer): Buffer {
  const uaPublic = fromB64u(p256dh), authSecret = fromB64u(auth);
  const ecdh = createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = randomBytes(16);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

// One push to one phone. Resolves to the push service's HTTP status.
async function deliver(sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string): Promise<number> {
  const v = await loadVapid();
  const aud = new URL(sub.endpoint).origin;
  const jwt = await new SignJWT({ aud, sub: "https://shambasokoni.com" })
    .setProtectedHeader({ typ: "JWT", alg: "ES256" })
    .setExpirationTime("12h")
    .sign(await importJWK(v.jwk, "ES256"));
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: `vapid t=${jwt}, k=${v.publicKey}`,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(24 * 3600),
      Urgency: "normal",
    },
    body: encryptPayload(sub.keys.p256dh, sub.keys.auth, Buffer.from(payload, "utf8")),
  });
  return res.status;
}

// Only real browser push services are ever contacted.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/, /^push\.services\.mozilla\.com$/];
export function isPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch { return false; }
}

export type PushMessage = { title: string; body: string; url?: string; tag?: string };

// Sends to every matching subscription, a few at a time. Phones that have
// turned notifications off (404/410) are forgotten.
export async function sendPush(filter: Record<string, unknown>, msg: PushMessage): Promise<number> {
  try { await loadVapid(); } catch (err) { console.error("[push] keys", err); return 0; }
  const subs: any[] = await pushSubscriptions.find(filter).lean();
  const payload = JSON.stringify({ ...msg, body: msg.body.slice(0, 180) });
  let sent = 0;
  for (let i = 0; i < subs.length; i += 20) {
    await Promise.all(subs.slice(i, i + 20).map(async (s) => {
      try {
        if (!isPushEndpoint(s.endpoint)) { await pushSubscriptions.deleteOne({ endpoint: s.endpoint }); return; }
        const status = await deliver(s, payload);
        if (status >= 200 && status < 300) sent++;
        else if (status === 404 || status === 410) await pushSubscriptions.deleteOne({ endpoint: s.endpoint });
        else await pushSubscriptions.updateOne({ endpoint: s.endpoint }, { $set: { lastError: `HTTP ${status}` } });
      } catch (err: any) {
        await pushSubscriptions.updateOne({ endpoint: s.endpoint }, { $set: { lastError: String(err?.message || err).slice(0, 200) } });
      }
    }));
  }
  return sent;
}
