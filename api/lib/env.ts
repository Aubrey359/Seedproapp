import { createRequire } from "module";

// Load .env relative to process.cwd() (the project root)
const require = createRequire(process.cwd() + "/package.json");
const dotenv  = require("dotenv");
dotenv.config(); // reads .env from cwd by default

function optional(name: string): string {
  // Trimmed: a value pasted into the Render dashboard with a trailing space
  // or newline would otherwise silently never match (e.g. ADMIN_KEY).
  return (process.env[name] ?? "").trim();
}

export const env = {
  appId:        optional("APP_ID")     || "seedpro-kenya",
  appSecret:    optional("APP_SECRET") || "seedpro-dev-secret",
  // OAuth 2.0 Web client ID from Google Cloud Console, for "Sign in with
  // Google". Not a secret (it's sent to the browser). Unset = button hidden.
  googleClientId: optional("GOOGLE_CLIENT_ID") || optional("VITE_GOOGLE_CLIENT_ID") || optional("GOOGLE_OAUTH_CLIENT_ID"),
  isProduction: process.env.NODE_ENV === "production",
  kimiAuthUrl:  optional("KIMI_AUTH_URL"),
  kimiOpenUrl:  optional("KIMI_OPEN_URL"),
  ownerUnionId: optional("OWNER_UNION_ID"),

  // MongoDB Atlas connection string (mongodb+srv://…)
  mongoUri:     optional("MONGODB_URI"),

  // Admin dashboard access key. Must be set in Render (ADMIN_KEY); with no
  // key set, key sign-in to the admin panel is off (Google sign-in with an
  // ADMIN_EMAILS address still works). There is no built-in default.
  adminKey:     optional("ADMIN_KEY"),
  // Emails allowed into the admin panel via "Sign in with Google"
  // (comma-separated). Kept in the environment, not in the code.
  adminEmails: (optional("ADMIN_EMAILS") || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),

  // Claude API — powers the Uliza Zao chat assistant. Left empty, the
  // chat falls back to the local rule-based responses instead of erroring.
  anthropicApiKey: optional("ANTHROPIC_API_KEY"),

  // WhatsApp bot — leave provider empty to run in local-simulator mode
  whatsapp: {
    provider:    optional("WHATSAPP_PROVIDER"),                 // "meta" | "twilio" | ""
    token:       optional("WHATSAPP_TOKEN"),                    // Meta access token, or Twilio "SID:AUTHTOKEN"
    phoneId:     optional("WHATSAPP_PHONE_ID"),                 // Meta phone number id
    number:      optional("WHATSAPP_NUMBER"),                   // sender number (Twilio / display)
    verifyToken: optional("WHATSAPP_VERIFY_TOKEN") || "shamba-verify",
    // Meta only delivers a business-initiated message (like a login code) to
    // someone who hasn't messaged us in the last 24h if it uses an approved
    // template. Name of an approved "Authentication" template; without one,
    // WhatsApp codes only reach people who've recently chatted with the bot.
    otpTemplate:     optional("WHATSAPP_OTP_TEMPLATE"),
    otpTemplateLang: optional("WHATSAPP_OTP_TEMPLATE_LANG") || "en",
    // Approved "Utility" template for new-order alerts to farmers, with three
    // body variables: {{1}} what was ordered, {{2}} amount paid, {{3}} buyer.
    // Without one, order alerts only reach farmers who chatted in the last 24h.
    orderTemplate:     optional("WHATSAPP_ORDER_TEMPLATE"),
    orderTemplateLang: optional("WHATSAPP_ORDER_TEMPLATE_LANG") || "en",
  },

  // SMS fallback for OTP — for farmers on basic phones without WhatsApp.
  // Via Africa's Talking, not Twilio: Twilio phone numbers can't send SMS
  // to Kenya at all (see api/whatsapp/send.ts for why).
  africastalking: {
    username: optional("AT_USERNAME"),
    apiKey:   optional("AT_API_KEY"),
    senderId: optional("AT_SENDER_ID"), // optional — omit to use AT's shared shortcode
    env:      (optional("AT_ENV") || "sandbox") as "sandbox" | "production",
  },

  // M-Pesa Daraja
  mpesa: {
    consumerKey:    optional("MPESA_CONSUMER_KEY"),
    consumerSecret: optional("MPESA_CONSUMER_SECRET"),
    shortcode:      optional("MPESA_SHORTCODE")    || "174379",
    passkey:        optional("MPESA_PASSKEY")      || "bfb279f9aa9bdbcf158e97dd71a467cd2e0c893059b10f78e6b72ada1ed2c919",
    callbackUrl:    optional("MPESA_CALLBACK_URL") || "https://seedpro.ke/api/mpesa/callback",
    env:            (optional("MPESA_ENV") || "sandbox") as "sandbox" | "production",
  },

  // PayPal (USD only — PayPal does not support KES as a currency)
  paypal: {
    clientId:     optional("PAYPAL_CLIENT_ID"),
    clientSecret: optional("PAYPAL_CLIENT_SECRET"),
    env:          (optional("PAYPAL_ENV") || "sandbox") as "sandbox" | "production",
    returnUrl:    optional("PAYPAL_RETURN_URL") || "https://mkulima-sokoni.onrender.com/api/paypal/return",
    cancelUrl:    optional("PAYPAL_CANCEL_URL") || "https://mkulima-sokoni.onrender.com/api/paypal/cancel",
    // Approximate — PayPal has no KES support, so cart totals are converted to USD.
    // Update periodically; this is not a live exchange-rate feed.
    kesToUsdRate: Number(optional("KES_TO_USD_RATE") || "129"),
  },

  // Pesapal (KES — aggregates M-Pesa, Airtel Money, and cards behind one API)
  pesapal: {
    consumerKey:    optional("PESAPAL_CONSUMER_KEY"),
    consumerSecret: optional("PESAPAL_CONSUMER_SECRET"),
    env:            (optional("PESAPAL_ENV") || "sandbox") as "sandbox" | "production",
    callbackUrl:    optional("PESAPAL_CALLBACK_URL") || "https://mkulima-sokoni.onrender.com/api/pesapal/return",
    ipnUrl:         optional("PESAPAL_IPN_URL")      || "https://mkulima-sokoni.onrender.com/api/pesapal/ipn",
  },
};
