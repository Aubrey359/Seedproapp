# Deploying Shamba Sokoni

Everything the host needs, plus the things that only break **after** you switch to HTTPS.

---

## 1. What actually runs in production

One Node process (`api/boot.ts`) serving both the API and the built static site:

| Piece | Where | Notes |
|---|---|---|
| HTTP API (Hono) | `/api/*` — tRPC, payments, admin, WhatsApp | Single process, no separate backend |
| Static site | `dist/public` | Built from `public/` + `index.html`; SPA fallback serves `index.html` for HTML requests only |
| Database | MongoDB Atlas cluster | Connection string in `MONGODB_URI` |

Requirements: **Node ≥ 20.11** (see `engines`), outbound HTTPS, one open port (`PORT`).

```bash
npm ci                  # install from the lockfile
npm run build           # tsc && vite build  →  dist/public
NODE_ENV=production PORT=8080 npm start    # tsx api/boot.ts
```

The server only starts listening when `NODE_ENV=production` **or** `PORT` is set. Memory-heavy hosts are fine — the process is small; the Atlas connection is created on boot.

> The deployed UI is the static site in `public/` (`index.html` + `site.js` + `site.css`). The React pages under `src/` are not part of the build output.

---

## 2. Environment variables

Set these in the host's environment/secret panel — **not** in a committed file. `api/lib/env.ts` reads them via `dotenv`, which does not override variables the host already set, so host values always win.

### Required in production

| Variable | Value | What happens if it is missing |
|---|---|---|
| `NODE_ENV` | `production` | Server may not listen (unless `PORT` is set); dev error output |
| `PORT` | provided by most hosts | — |
| `MONGODB_URI` | `mongodb+srv://USER:PASS@cluster0.85uxmuq.mongodb.net/seedpro?retryWrites=true&w=majority` | App cannot reach the database; seeding fails |
| `APP_SECRET` | 64 hex chars | Falls back to `seedpro-dev-secret` → **anyone can forge session cookies** |
| `ADMIN_KEY` | 32 hex chars | Unset → admin key sign-in is off (Google sign-in with an `ADMIN_EMAILS` address still works). The old public key is always refused. |
| `ADMIN_EMAILS` | Comma-separated Google account emails that may open `/admin.html` with "Sign in with Google" (requires `GOOGLE_CLIENT_ID`) | empty — admin key only |

Generate them if you need new ones: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
These two are already generated in your local `.env`; copy the same values into the host (or rotate deliberately — see §5).

### Payments

| Variable | Needed for | Default if unset |
|---|---|---|
| `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET` | Daraja STK push | — (payments fail) |
| `MPESA_SHORTCODE` | Paybill/till | `174379` (Daraja sandbox test shortcode) |
| `MPESA_PASSKEY` | STK password | Daraja sandbox passkey — **replace for production** |
| `MPESA_ENV` | `sandbox` \| `production` | `sandbox` |
| `MPESA_CALLBACK_URL` | Daraja callback | `https://seedpro.ke/api/mpesa/callback` — wrong domain. Set to `https://shambasokoni.com/api/mpesa/callback` in `.env`; the host needs the same value |
| `PESAPAL_CONSUMER_KEY`, `PESAPAL_CONSUMER_SECRET` | Pesapal checkout | — |
| `PESAPAL_ENV` | `sandbox` \| `production` | `sandbox` |
| `PESAPAL_CALLBACK_URL`, `PESAPAL_IPN_URL` | Pesapal return + IPN | `https://mkulima-sokoni.onrender.com/...` — old host. Set to `https://shambasokoni.com/api/pesapal/return` and `.../ipn` in `.env`; the host needs the same |
| `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` | PayPal checkout | — |
| `PAYPAL_ENV` | `sandbox` \| `production` | `sandbox` |
| `PAYPAL_RETURN_URL`, `PAYPAL_CANCEL_URL` | PayPal redirects | `https://mkulima-sokoni.onrender.com/...` — wrong host. Set to `https://shambasokoni.com/api/paypal/return` and `.../cancel` in `.env`; the host needs the same |
| `KES_TO_USD_RATE` | KES→USD display for PayPal | `129` (not a live FX feed — update periodically) |

### Messaging

| Variable | Needed for | Default |
|---|---|---|
| `WHATSAPP_PROVIDER` | `meta` \| `twilio` \| empty | empty = local simulator only |
| `WHATSAPP_TOKEN` | Meta access token, or `SID:AUTHTOKEN` for Twilio | — |
| `WHATSAPP_PHONE_ID` | Meta phone number ID | — |
| `WHATSAPP_NUMBER` | Sender number | — |
| `WHATSAPP_VERIFY_TOKEN` | Meta webhook verify token | `shamba-verify` — **change it** |
| `WHATSAPP_OTP_TEMPLATE`, `WHATSAPP_OTP_TEMPLATE_LANG` | Name and language of a Meta-approved *Authentication* template for login codes | empty — WhatsApp codes then only reach people who messaged the bot in the last 24h; language defaults to `en` |
| `WHATSAPP_ORDER_TEMPLATE`, `WHATSAPP_ORDER_TEMPLATE_LANG` | Name and language of a Meta-approved *Utility* template for new-order alerts to farmers, with body variables {{1}} items ordered, {{2}} amount paid, {{3}} buyer name | empty — order alerts then go as plain text, which only reaches farmers who messaged the bot in the last 24h |
| `GOOGLE_CLIENT_ID` | OAuth 2.0 *Web application* client ID for "Sign in with Google". Authorized JavaScript origins: `https://shambasokoni.com`, `https://www.shambasokoni.com`, `https://mkulima-sokoni.onrender.com` (no redirect URI needed) | empty — Google button hidden |
| `AT_USERNAME`, `AT_API_KEY`, `AT_SENDER_ID`, `AT_ENV` | SMS OTP + alerts via Africa's Talking | sandbox; OTP delivery fails until set |

### AI assistant

| Variable | Effect |
|---|---|
| `ANTHROPIC_API_KEY` | Enables "Ask AI"/plant diagnosis. Unset = the assistant falls back to built-in rule-based answers (not an error). |

### Sign-in (optional — no UI currently calls it)

| Variable | Used by |
|---|---|
| `APP_ID` | OAuth client id, also stamped into session tokens |
| `KIMI_AUTH_URL`, `KIMI_OPEN_URL` | `api/kimi/auth.ts` — unset means `/api/oauth/callback` errors |
| `OWNER_UNION_ID` | Grants the `admin` role on first login |
| `VITE_KIMI_AUTH_URL`, `VITE_APP_ID` | **Build-time** only — must be present when `npm run build` runs, not at runtime |

### Development only (never needed in production)

| Variable | Effect |
|---|---|
| `VITE_ALLOWED_HOSTS` | Comma-separated extra hostnames `npm run dev` will answer, for working through a preview or tunnel host (Vite rejects unknown hosts otherwise). Read by `vite.config.ts` only; empty by default. The production server never starts Vite, so setting it there does nothing. |

---

## 3. URLs to register with each provider

All of these are handled by the one process, on the production domain **`shambasokoni.com`**. Every one must be **HTTPS** and publicly reachable — no port, no query string.

| Provider | What to register | Register it at | Env var pointing at it |
|---|---|---|---|
| M-Pesa Daraja | `POST https://shambasokoni.com/api/mpesa/callback` | Daraja portal → app → callback URL | `MPESA_CALLBACK_URL` |
| Pesapal | Return: `GET https://shambasokoni.com/api/pesapal/return` | Pesapal merchant panel | `PESAPAL_CALLBACK_URL` |
| Pesapal | IPN: `GET https://shambasokoni.com/api/pesapal/ipn` (the source of truth) | Pesapal merchant panel | `PESAPAL_IPN_URL` |
| PayPal | Return: `GET https://shambasokoni.com/api/paypal/return` | PayPal app settings | `PAYPAL_RETURN_URL` |
| PayPal | Cancel: `GET https://shambasokoni.com/api/paypal/cancel` | PayPal app settings | `PAYPAL_CANCEL_URL` |
| WhatsApp (Meta) | Webhook: `https://shambasokoni.com/api/whatsapp/webhook` (GET verify + POST messages) | Meta app → WhatsApp → Configuration | `WHATSAPP_VERIFY_TOKEN` must match the token you type there |
| OAuth (if used) | `GET https://shambasokoni.com/api/oauth/callback` | OAuth provider's redirect allow-list | — |

Routes that are not provider callbacks but are public: `/api/trpc/*` (app data), `/api/admin/*` (needs `x-admin-key`), `/api/whatsapp/simulate` (needs `x-admin-key`).

---

## 4. What breaks under HTTPS (and how to not be surprised)

These are real, read from the code — not generic advice.

1. **Sessions die silently on plain HTTP.** `api/lib/cookies.ts` sets `Secure; SameSite=None` for any host that is not `localhost`/`127.0.0.1`. A `Secure` cookie is dropped by the browser over `http://`, so sign-in appears to work and then the user is signed out on the next request. **The host must serve real TLS.**
2. **The cookie flags key off the `Host` header.** If your proxy rewrites `Host` to an internal name (or a health check hits `127.0.0.1`), the flags flip the other way. Keep the public hostname intact through the proxy.
3. **`SameSite=None` requires `Secure`.** Same precondition as (1) — no way around it except serving TLS.
4. **Three payment callback defaults point at the wrong place.** `MPESA_CALLBACK_URL` defaults to `https://seedpro.ke/...`; `PAYPAL_*` and `PESAPAL_*` default to `https://mkulima-sokoni.onrender.com/...`. Leave them and payments confirm against a domain you do not control. All five are set to `https://shambasokoni.com/...` in `.env` — but the host never reads your local file, so copy the same five into its environment.
5. **Daraja is strict about callback URLs.** Publicly resolvable, HTTPS, standard port, no query string, no localhost. An http or LAN URL is rejected when the STK push is registered.
6. **Pesapal IPN must be reachable without the buyer's browser.** `getTransactionStatus` runs server-side in `/api/pesapal/ipn`; if that URL is behind auth or a private network, orders stay `pending` even though the buyer paid.
7. **No absolute-URL bugs.** Redirects are all relative (`c.redirect("/?pay=success")`), so a TLS-terminating proxy does not produce http→https redirect loops. Nothing to fix here.
8. **Mixed content: clean.** Google Fonts and Leaflet load over `https://`; `site.css`, `site.js` and images are root-relative. Nothing to rewrite.
9. **The admin key travels in a header.** Only safe over TLS — do not use the admin panel over http, and do not put `ADMIN_KEY` in a URL.
10. **HMR/WebSocket is dev-only.** `vite.config.ts` `server.allowedHosts` only affects `npm run dev` (extra hostnames via `VITE_ALLOWED_HOSTS`); production never runs Vite.
11. **Security headers are absent.** There is no CSP/HSTS layer, and the pages use inline `onclick` handlers, so a strict CSP would need `unsafe-inline` or a refactor. Put HSTS at the proxy/CDN. Treat CSP as hardening, not a launch blocker.
12. **Sessions are long-lived.** `Session.maxAgeMs` is 365 days and the token is stateless, so rotating `APP_SECRET` is the only way to invalidate every session at once — that is what you just did locally. Expect everyone to be signed out when you rotate it in production.

---

## 5. MongoDB Atlas

- Cluster: `cluster0.85uxmuq.mongodb.net`, database `seedpro`, replica set `atlas-5opuvy-shard-0`.
- **Network Access** must allow the host. This workspace's egress IP is already allowed; a new host has a different IP. On the free tier use `0.0.0.0/0` with a strong password, or add the host's static egress IPs if it has them.
- The app seeds an empty database on boot (crops, users, listings, market prices, crop guides, announcements). A non-empty database is left alone.
- Do **not** point `MONGODB_URI` at a `mongodb://127.0.0.1` URI in production; there is no local `mongod` on the host.

---

## 6. Smoke test after the first deploy

```bash
BASE=https://shambasokoni.com

curl -sS -o /dev/null -w "home %{http_code}\n"  $BASE/
curl -sS -o /dev/null -w "terms %{http_code}\n" $BASE/terms.html
curl -sS -o /dev/null -w "privacy %{http_code}\n" $BASE/privacy.html
curl -sS -o /dev/null -w "assetlinks %{http_code}\n" $BASE/.well-known/assetlinks.json
curl -sS -o /dev/null -w "manifest %{http_code}\n" $BASE/manifest.webmanifest

# live data out of Atlas
curl -sS "$BASE/api/trpc/prices.getTowns?batch=1&input=%7B%220%22%3A%7B%22json%22%3Anull%2C%22meta%22%3A%7B%22values%22%3A%5B%22undefined%22%5D%7D%7D%7D"

# admin key gate: 401 without the key, 200 with it
curl -sS -o /dev/null -w "admin no key %{http_code}\n" $BASE/api/admin/integrations-status
curl -sS -o /dev/null -w "admin w/ key %{http_code}\n" -H "x-admin-key: <ADMIN_KEY>" $BASE/api/admin/integrations-status

# TLS + cookie flags on a real HTTPS response
curl -sSI $BASE/ | grep -i strict-transport-security
```

Then in a browser: sign in, add to cart, place a sandbox M-Pesa payment, and confirm the callback appears in the host logs.

---

## 7. Android / Play Store

The wrapper, signing and Play Console steps are in [`android/README.md`](android/README.md). Two site-side pieces it depends on are already in this repo:

- `public/manifest.webmanifest` — installable manifest with 192/512/maskable icons.
- `public/.well-known/assetlinks.json` — Digital Asset Links; **must be updated with your real SHA-256** or the app shows the browser address bar and Play rejects the "full screen" claim.

---

## 8. Render hosting

The service is already live at <https://mkulima-sokoni.onrender.com> (Frankfurt, free plan, `buildCommand: npm ci --include=dev && npm run build`, `startCommand: npm start`, health check on `/`). [`render.yaml`](render.yaml) records that configuration, but **configure the live service directly in the Render Dashboard instead of running New → Blueprint**: a Blueprint sync adopts the existing service and takes ownership of it, so every setting the file defines is written over the Dashboard's, and every setting it omits falls back to a Render default that will likely differ (region, for one, cannot be changed after creation).

Environment variables are the safe part. Per Render's docs, only values the file declares are written over the service's; variables it does not mention are preserved, `sync: false` keys are ignored on updates so their existing values stay, and `generateValue` only generates when no value exists. The risk is everything else — plan, branch, auto-deploy trigger, commands, health check, domains — plus the service being Blueprint-managed from then on. If it is already managed by another Blueprint, do not add it to this one.

To configure it by hand:

1. **Settings → Build & Deploy** — build `npm ci --include=dev && npm run build`, start `npm start`, health check `/`, branch `main`, auto-deploy on commit.
2. **Environment** — add the keys in `render.yaml`. The five callback URLs must be the `https://shambasokoni.com/...` values from that file, and `WHATSAPP_VERIFY_TOKEN` must match the one in the Meta app's webhook config.
3. **Settings → Custom Domains** — add `shambasokoni.com`. Render adds the `www` subdomain itself and redirects it to the apex, so create no redirect at Namecheap.

Use New → Blueprint only if you would rather rebuild the service from scratch; delete the old service first.

### Namecheap DNS (Advanced DNS tab)

Delete the parking records first — the `A` on `@` pointing at `162.255.119.44`, the `CNAME`/`URL Redirect` on `www`, and any `AAAA` on either (Render is IPv4-only, and a stray AAAA beats the A record).

| Type | Host | Value | TTL |
|---|---|---|---|
| A | `@` | `216.24.57.1` | 1 min |
| CNAME | `www` | `mkulima-sokoni.onrender.com` | 1 min |

Use the service's real `onrender.com` subdomain from **Settings → Custom Domains** (it is `mkulima-sokoni.onrender.com`). The apex is canonical, so leave Namecheap's own `www` redirect off — Render serves the `www` → apex redirect. Back in Render: **Settings → Custom Domains → Verify**, and the certificate is issued automatically once the record resolves. Leave the MX/TXT mail records alone; they are separate from web hosting.

### Two things that only bite on the free plan

- **Atlas access.** Free instances have no static IPs; Render publishes shared per-region ranges under **Connect → Outbound** on the service. Allowlist those in Atlas (or, for the free tier, `0.0.0.0/0` behind a strong password). Until then every request logs a Mongoose timeout and the seeded pages stay empty.
- **Spin-down.** A free service sleeps after ~15 minutes idle and takes ~30–50s to wake; `.github/workflows/keep-warm.yml` pings `https://shambasokoni.com/` every 10 minutes to keep it up.
