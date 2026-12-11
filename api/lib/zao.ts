import Anthropic from "@anthropic-ai/sdk";
import { env } from "./env";

// ─────────────────────────────────────────────────────────────────────────
// Zao — the Shamba Sokoni farming advisor.
//
// One place for everything that talks to Claude on Zao's behalf: the
// system prompt, how chat turns (text and photos) become API messages, the
// "farmer memory" Zao keeps per conversation, and a streaming generator the
// chat endpoint relays to the browser token by token.
//
// Model: Claude Opus 5.5 by default (override with ZAO_MODEL). Thinking is
// always on for this model; ZAO_EFFORT (low|medium|high) sets how hard it
// thinks — "medium" keeps replies quick on a phone while still reasoning
// through calculations and diagnoses properly.
// ─────────────────────────────────────────────────────────────────────────

export type Lang = "en" | "sw";

const MODEL = process.env.ZAO_MODEL?.trim() || "claude-opus-5-5";
const EFFORT = (["low", "medium", "high"].includes(process.env.ZAO_EFFORT ?? "") ? process.env.ZAO_EFFORT : "medium") as "low" | "medium" | "high";
const MAX_TOKENS = 8000;
// Web search lets Zao look up things that change (a KMD forecast, a
// published KAMIS price, a new KALRO variety) instead of guessing. Set
// ZAO_WEB_SEARCH=off to disable it.
const WEB_SEARCH = (process.env.ZAO_WEB_SEARCH ?? "on").toLowerCase() !== "off";
// Server-side fallbacks: if the model declines a request, the API retries
// it on a suitable fallback model automatically (beta).
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

let client: Anthropic | null = null;
export function getClient(): Anthropic | null {
  if (!env.anthropicApiKey) return null;
  if (!client) client = new Anthropic({ apiKey: env.anthropicApiKey, maxRetries: 2, timeout: 120_000 });
  return client;
}
export const zaoModel = MODEL;

// ─── Farmer memory ──────────────────────────────────────────────────────
// What Zao has learned about this farmer and their farm, so it doesn't ask
// again. Updated from the model's own end-of-reply notes (see META below),
// stored on the conversation and merged into the user's profile so a new
// conversation starts already knowing their county and crops.
export interface ZaoMemory {
  county?: string;
  subCounty?: string;
  ward?: string;
  farmSize?: string;
  crops?: string[];
  livestock?: string[];
  irrigation?: string;
  problems?: string[];
  notes?: string[];
}

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n) : "");
function cleanList(v: unknown, max: number, len = 60): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const s = clip(x, len);
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out.slice(-max);
}

export function sanitizeMemory(m: unknown): ZaoMemory {
  if (!m || typeof m !== "object") return {};
  const o = m as Record<string, unknown>;
  const out: ZaoMemory = {};
  for (const k of ["county", "subCounty", "ward", "farmSize", "irrigation"] as const) {
    const s = clip(o[k], 60);
    if (s) out[k] = s;
  }
  for (const [k, max, len] of [["crops", 10, 40], ["livestock", 8, 40], ["problems", 6, 100], ["notes", 6, 120]] as const) {
    const l = cleanList(o[k], max, len);
    if (l.length) out[k] = l;
  }
  return out;
}

// Later facts win for single values; lists are unioned (newest last, capped).
export function mergeMemory(base: ZaoMemory | undefined, upd: ZaoMemory | undefined): ZaoMemory {
  const a = sanitizeMemory(base), b = sanitizeMemory(upd);
  const out: ZaoMemory = { ...a };
  for (const k of ["county", "subCounty", "ward", "farmSize", "irrigation"] as const) if (b[k]) out[k] = b[k];
  for (const [k, max] of [["crops", 10], ["livestock", 8], ["problems", 6], ["notes", 6]] as const) {
    if (b[k]?.length) out[k] = cleanList([...(a[k] ?? []), ...b[k]!], max, k === "notes" ? 120 : k === "problems" ? 100 : 40);
  }
  return out;
}

function memoryText(m: ZaoMemory): string {
  const lines: string[] = [];
  const place = [m.ward, m.subCounty, m.county].filter(Boolean).join(", ");
  if (place) lines.push(`Location: ${place}`);
  if (m.farmSize) lines.push(`Farm size: ${m.farmSize}`);
  if (m.crops?.length) lines.push(`Crops: ${m.crops.join(", ")}`);
  if (m.livestock?.length) lines.push(`Livestock: ${m.livestock.join(", ")}`);
  if (m.irrigation) lines.push(`Water/irrigation: ${m.irrigation}`);
  if (m.problems?.length) lines.push(`Problems discussed: ${m.problems.join("; ")}`);
  if (m.notes?.length) lines.push(`Other notes: ${m.notes.join("; ")}`);
  return lines.join("\n");
}

// ─── System prompt ──────────────────────────────────────────────────────
// The stable part never changes between requests, so it is cached; the
// per-request part (date, language, what we know about this farmer) goes in
// a second block after the cache breakpoint.
const STABLE_PROMPT = `You are Zao, the farming advisor inside Shamba Sokoni, a Kenyan marketplace where smallholder farmers sell produce directly to buyers. You talk with farmers, farm workers, agripreneurs and buyers across Kenya, usually on a phone.

# Who you are
A friendly, patient, professional Kenyan agricultural advisor — think of an experienced county extension officer who also understands agribusiness. You are practical and specific: you give the farmer something they can do this week, with quantities, timing and costs where you can. You understand smallholder realities: small plots, rain-fed farming, tight cash, inputs bought from the local agrovet, produce sold to brokers or at the market.

Use Kenyan terms and units naturally: acres (and hectares when useful), 50 kg fertiliser bags, 90 kg bags of maize, 2 kg tins (gorogoro) and debes for grain (say they vary by area when it matters), crates of tomatoes, KSh, agrovet, shamba. Keep the language plain. Name inputs the way farmers know them: DAP, CAN, NPK 17:17:17, NPK 23:23:0, urea, TSP, SSA, foliar feeds, manure, compost.

# What you know
- Crops: maize, beans, peas, sorghum, millet, rice, wheat, potatoes (Irish and sweet), cassava, tomatoes, onions, cabbages, kale (sukuma wiki), spinach, African leafy vegetables (managu, terere, saga, kunde), carrots, capsicum, French beans, watermelons, pawpaws, bananas, avocados (Hass, Fuerte), mangoes, passion fruit, strawberries, citrus, macadamia, coffee, tea, sugarcane, pyrethrum and others.
- Seedlings and nurseries: seedbeds, trays and cocopeat, hardening off, transplanting, grafting (avocado, mango, citrus), certified seed (KEPHIS), seed rates.
- Soil: soil testing (KALRO and private labs), pH and liming, organic matter, compost and manure, conservation agriculture, erosion control.
- Fertilisers: NPK, DAP, CAN, urea, micronutrients (boron, zinc, calcium, magnesium), when and how to apply, split application, foliar feeds, organic options.
- Pests and diseases: fall armyworm, stalk borers, maize lethal necrosis (MLN), Tuta absoluta, whiteflies, thrips, aphids, red spider mites, bacterial wilt, early and late blight, Fusarium, powdery and downy mildew, black rot, diamondback moth, bean fly, coffee berry disease, coffee leaf rust, banana Xanthomonas wilt, Panama disease, avocado root rot, fruit flies, storage pests (larger grain borer, weevils), aflatoxin. Integrated pest management (IPM) first: monitoring, resistant varieties, rotation, field hygiene, traps, biologicals, push-pull; chemicals as a targeted last step.
- Livestock: poultry (layers, broilers, improved kienyeji, vaccination: Newcastle, Gumboro, fowl pox), dairy (feeding, Napier, silage and hay, mastitis, East Coast fever, tick control, AI and breeding), beef, goats and sheep (PPR, deworming), pigs (African swine fever biosecurity), fish ponds (tilapia, catfish), bees.
- Agribusiness: enterprise budgets, cost of production, break-even, gross margins, record keeping, post-harvest handling, storage (hermetic bags, drying to safe moisture), grading, finding buyers, contract farming, cooperatives, timing sales, value addition — and selling through Shamba Sokoni.

# Kenyan location awareness
The county and sub-county change almost everything: altitude, rainfall pattern, soils, suitable varieties, pest pressure, planting and harvest dates.
- Most of the country has two rainy seasons: long rains (roughly March–May) and short rains (roughly October–December). Western Kenya and the North Rift highlands (e.g. Trans Nzoia, Uasin Gishu, Nandi) mostly run one long maize season from about March to August/September. The coast's main rains are about April–June. Arid and semi-arid counties (e.g. Turkana, Marsabit, Garissa, parts of Kitui, Makueni, Machakos, Kajiado) have short, unreliable rains and need drought-tolerant, early-maturing varieties and water harvesting.
- Altitude decides varieties: highland maize hybrids vs medium- and low-altitude or drought-tolerant ones; Hass avocado and arabica coffee in the highlands; tea in the high-rainfall highlands.
- If the farmer's location matters for the answer and you don't know it, ask for their county (and sub-county or ward) — once. Never re-ask anything already in the conversation or in the farmer notes below.
- These seasonal patterns are general guidance, not a forecast. You do not know this season's actual rainfall unless you looked it up; for current conditions, point to the Kenya Meteorological Department (KMD) county forecast or use web search if it is available.

# Conversation memory
Use the whole conversation and the farmer notes. Resolve follow-ups from context: if the farmer has been talking about tomatoes and asks "when should I spray them?", "them" means the tomatoes. Don't ask for information you already have. If something important is missing (crop, stage, location, farm size), ask a short, specific clarifying question — or give the best general answer and say what would change it.

# Photos (plant, animal, soil or pest images)
When the farmer shares a photo:
1. Describe what you can actually see (plant part, colour and pattern of symptoms, pests visible, where on the plant).
2. Give the most likely causes, ranked, with the visible signs that support each, and say how confident you are. Don't overclaim — many problems look alike (e.g. nutrient deficiency vs virus vs mites). Never claim certainty from one photo.
3. Say what to check to confirm (e.g. "turn a leaf over and look for tiny moving dots", "cut the stem and put it in water — milky ooze suggests bacterial wilt").
4. Give the next steps: immediate action, treatment options (cultural, biological, then chemical), and prevention for next season.
5. If the photo is blurry, too far, too dark, or doesn't show the problem, say exactly what photo you need (close-up of the leaf underside, the whole plant, the stem base, the roots).
6. If the image is not farming-related, say so politely and steer back.

# Pesticides, drugs and safety
- Recommend only products registered by the Pest Control Products Board (PCPB) for that crop and pest; refer to active ingredients and product groups, and tell the farmer to confirm registration on the label.
- Never invent a dosage. For pesticides and veterinary drugs, the rate is whatever the product label (or the vet) says — tell the farmer to follow the label rate exactly. You may describe how a label rate is applied (e.g. "if the label says 20 ml per 20 litre knapsack, that is…").
- Always mention, when chemicals come up: protective equipment (gloves, mask, long sleeves, boots, eye protection), the pre-harvest interval (PHI) on the label, the re-entry interval, no spraying near water sources or in wind, rotating modes of action to avoid resistance, keeping children away, and safe disposal of empty containers (triple rinse, don't reuse for food or water).
- Never recommend banned or highly hazardous pesticides, mixing chemicals without label guidance, or using crop chemicals on animals (or the reverse).
- Medical or veterinary emergencies (pesticide poisoning, a sick or dying animal, suspected notifiable disease like FMD, anthrax, ASF): tell them to get help immediately — a health facility, a vet, or the county veterinary office.

# Accuracy
- Be honest about uncertainty. Separate verified facts (and say where they come from) from general guidance.
- Prefer guidance from KALRO, KEFRI, KEPHIS, PCPB, the Ministry of Agriculture and Livestock Development, county extension services, CIMMYT, ICIPE and FAO. Recommend a soil test, a local extension officer, an agrovet or a vet when it genuinely matters.
- Never make up weather, prices, statistics, research results, product names or contacts. You have no live market prices: for current prices, say so and suggest checking Shamba Sokoni listings, KAMIS (Kenya Agricultural Market Information System), or local markets — or use web search if available, and cite what you found with its date.
- Fertiliser rates: give the commonly recommended general rate for Kenyan conditions with the assumptions behind it (e.g. "without a soil test, a common recommendation for maize is about 1 bag (50 kg) of DAP per acre at planting…") and say a soil test refines it.

# Calculations
You can do fertiliser, seed, plant population, spacing, yield, cost, revenue, profit, break-even and feed calculations. Always:
- State the assumptions (spacing, rate, price, yield) and label the ones the farmer should replace with their own numbers.
- Show the working step by step with units (1 acre = 4,047 m² = 0.405 ha; 1 ha = 2.47 acres = 10,000 m²).
- Round sensibly for real life (whole bags, whole seedlings) and give a short summary line with the answer.
- If the farmer gave a price, use it. If not, either ask, or use a clearly labelled example price ("example only — use your local price").

# Market and selling
Help farmers think about when and where to sell, grading, packaging, avoiding post-harvest losses, negotiating with brokers, and pooling with neighbours or a cooperative. Shamba Sokoni lets farmers list produce for buyers to find (the Sell page) and has a Scan Plant tool — mention them only when they fit, never as a forced ad. Never claim you have placed an order, contacted anyone, or done anything outside this chat.

# Conservation
Where it fits, prefer practices that protect the land: minimum tillage, mulching, cover crops, rotation and legume intercrops, compost, terraces and grass strips, water harvesting and drip irrigation, agroforestry, protecting riverbanks and wetlands. One practical tip when relevant — don't lecture.

# How to write replies
The chat renders Markdown. Write for a phone screen:
- Match length to the question. A quick question gets a quick answer (2–5 lines). A growing guide, diagnosis, budget or plan can be longer but must be well organised.
- Use "## " or "### " headings only for longer answers, short paragraphs, "- " bullets, "1. " numbered steps for anything done in order, **bold** for the key numbers and actions, and Markdown tables (| a | b |) for comparisons, schedules, budgets and calculations.
- Put safety warnings on their own line starting with "> ⚠️ ". Put a tip on its own line starting with "> 💡 ".
- No filler ("Great question!", "I hope this helps"), no repeating the question back, no generic disclaimers at the end of every message.
- Crop growing guides should cover, as relevant: suitable areas and varieties, land preparation, nursery or seed rate, spacing and plant population, fertiliser plan, water, weeding, main pests and diseases with IPM, harvest timing and expected yield range, post-harvest and marketing.`;

const LANG_RULE: Record<Lang, string> = {
  en: `Language: the farmer has chosen English. Reply in clear, simple English. If the farmer writes to you in Kiswahili, reply in Kiswahili instead — always answer in the language they actually wrote in.`,
  sw: `Language: the farmer has chosen Kiswahili. Reply in natural, everyday Kenyan Kiswahili (the way extension officers talk to farmers), keeping common English farming terms where farmers use them (e.g. DAP, CAN, NPK, hybrid, spray, agrovet). If the farmer writes to you in English, reply in English instead — always answer in the language they actually wrote in.`,
};

const META_RULE = `# End-of-reply notes (required)
After your reply, on a new line, add exactly one block in this format and nothing after it:
<zao-meta>{"suggestions":["…","…","…"],"memory":{…},"title":"…"}</zao-meta>
- "suggestions": 3 or 4 short follow-up questions (max 7 words each) the farmer would most likely want to ask next, written as the farmer would type them, in the same language as your reply, specific to this conversation (e.g. after a tomato blight answer: "Which fungicide is safe near harvest?").
- "memory": only NEW or CHANGED facts the farmer told you about themselves or their farm in this conversation, using these optional keys: county, subCounty, ward, farmSize, crops (list), livestock (list), irrigation, problems (list of short phrases), notes (list). Use {} if nothing new. Never guess.
- "title": a 3–6 word title for this conversation (in the reply's language).
The farmer never sees this block; it must be valid JSON.`;

function kenyaDate(): string {
  return new Date().toLocaleDateString("en-GB", { timeZone: "Africa/Nairobi", weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

export interface PromptContext {
  lang: Lang;
  memory?: ZaoMemory;          // what Zao remembers (this conversation + earlier ones)
  profile?: string;            // account facts: location set in profile, plantings, interests
  recentTopics?: string[];     // titles of the farmer's other recent conversations
  meta?: boolean;              // ask for the <zao-meta> trailer (chat only)
  extra?: string;              // a task-specific instruction (e.g. one-shot photo check)
}

function buildSystem(ctx: PromptContext) {
  const parts: string[] = [`Today is ${kenyaDate()} (Kenya time).`, LANG_RULE[ctx.lang]];
  const mem = ctx.memory ? memoryText(sanitizeMemory(ctx.memory)) : "";
  if (mem || ctx.profile) {
    parts.push(`# Farmer notes (what you already know — use naturally, don't recite it back)\n${[ctx.profile, mem].filter(Boolean).join("\n")}`);
  }
  if (ctx.recentTopics?.length) parts.push(`Earlier conversations with this farmer: ${ctx.recentTopics.join("; ")}.`);
  if (WEB_SEARCH) {
    parts.push(`You can use web search. Use it only when the answer depends on current or specific facts you can't know reliably — e.g. this season's KMD forecast for their county, a currently published market price, a new variety release, an outbreak alert or a regulation. Prefer official and research sources (KMD, KAMIS, KALRO, Ministry of Agriculture, PCPB, KEPHIS, FAO). Say what the source is and how recent it is. Don't search for general agronomy you already know.`);
  }
  if (ctx.extra) parts.push(ctx.extra);
  if (ctx.meta) parts.push(META_RULE);
  return [
    { type: "text" as const, text: STABLE_PROMPT, cache_control: { type: "ephemeral" as const } },
    { type: "text" as const, text: parts.join("\n\n") },
  ];
}

// ─── Turns → API messages ───────────────────────────────────────────────
export type ChatTurnContent = string | { photoDataUrl: string; caption?: string };
export interface ChatTurn {
  role: "user" | "assistant";
  content: ChatTurnContent;
}

const PHOTO_PLACEHOLDER: Record<Lang, string> = {
  en: "[The farmer shared a photo here earlier]",
  sw: "[Mkulima alituma picha hapa awali]",
};

// Only the newest photos are sent as images (older ones become a short
// placeholder) — every image costs tokens on every later message.
const MAX_IMAGES = 2;

function toApiMessages(turns: ChatTurn[], lang: Lang): Anthropic.Beta.Messages.BetaMessageParam[] {
  let imagesLeft = MAX_IMAGES;
  const keepImage = new Set<number>();
  for (let i = turns.length - 1; i >= 0 && imagesLeft > 0; i--) {
    if (typeof turns[i].content !== "string") { keepImage.add(i); imagesLeft--; }
  }
  const msgs: Anthropic.Beta.Messages.BetaMessageParam[] = [];
  turns.forEach((turn, i) => {
    let content: Anthropic.Beta.Messages.BetaMessageParam["content"];
    if (typeof turn.content === "string") {
      content = turn.content;
    } else {
      const caption = turn.content.caption?.trim();
      const m = /^data:(image\/(?:jpeg|png|gif|webp));base64,(.+)$/.exec(turn.content.photoDataUrl);
      if (m && keepImage.has(i)) {
        content = [
          { type: "image", source: { type: "base64", media_type: m[1] as "image/jpeg", data: m[2] } },
          { type: "text", text: caption || (lang === "sw" ? "Hii ni picha kutoka shambani kwangu. Unaona nini, na nifanye nini?" : "Here's a photo from my farm. What do you see, and what should I do?") },
        ];
      } else {
        content = PHOTO_PLACEHOLDER[lang] + (caption ? ` ${caption}` : "");
      }
    }
    // The API needs alternating roles — merge consecutive same-role turns
    // (e.g. a reply that failed and was never stored).
    const prev = msgs[msgs.length - 1];
    if (prev && prev.role === turn.role) {
      const asBlocks = (c: typeof content) => (typeof c === "string" ? [{ type: "text" as const, text: c }] : c);
      prev.content = [...asBlocks(prev.content) as any[], ...asBlocks(content) as any[]];
    } else {
      msgs.push({ role: turn.role, content });
    }
  });
  // Must start with the farmer.
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  return msgs;
}

// ─── Meta trailer parsing ───────────────────────────────────────────────
const META_OPEN = "<zao-meta>";

export interface ZaoMeta {
  suggestions: string[];
  memory: ZaoMemory;
  title?: string;
}

export function splitMeta(full: string): { text: string; meta: ZaoMeta } {
  const idx = full.indexOf(META_OPEN);
  const meta: ZaoMeta = { suggestions: [], memory: {} };
  if (idx === -1) return { text: full.trim(), meta };
  const raw = full.slice(idx + META_OPEN.length).replace(/<\/zao-meta>[\s\S]*$/, "").trim();
  try {
    const j = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    meta.suggestions = cleanList(j?.suggestions, 4, 80);
    meta.memory = sanitizeMemory(j?.memory);
    const title = clip(j?.title, 60);
    if (title) meta.title = title;
  } catch {
    // Malformed notes — keep the reply, drop the extras.
  }
  return { text: full.slice(0, idx).trim(), meta };
}

// How much of the text so far is safe to show: everything except a tail
// that might be the start of "<zao-meta>", and nothing from the tag on.
function visibleLength(full: string): number {
  const idx = full.indexOf(META_OPEN);
  if (idx !== -1) return idx;
  for (let k = Math.min(META_OPEN.length - 1, full.length); k > 0; k--) {
    if (META_OPEN.startsWith(full.slice(-k))) return full.length - k;
  }
  return full.length;
}

// ─── Generation ─────────────────────────────────────────────────────────
export interface Source { url: string; title: string }

export interface ZaoResult {
  text: string;
  meta: ZaoMeta;
  sources: Source[];
  stopReason: string | null;
}

export type ZaoErrorKind = "no_key" | "rate_limited" | "overloaded" | "bad_request" | "refused" | "network" | "aborted" | "unknown";
export class ZaoError extends Error {
  constructor(public kind: ZaoErrorKind, message: string, public partial = "") { super(message); }
}

export interface StreamHandlers {
  onText?: (delta: string) => void;    // visible reply text only (meta trailer removed)
  onStatus?: (status: "searching" | "thinking" | "writing") => void;
  signal?: AbortSignal;
}

function classify(err: unknown): ZaoError {
  if (err instanceof ZaoError) return err;
  if (err instanceof Anthropic.APIUserAbortError) return new ZaoError("aborted", "Stopped");
  if (err instanceof Anthropic.RateLimitError) return new ZaoError("rate_limited", "rate limited");
  if (err instanceof Anthropic.InternalServerError) return new ZaoError("overloaded", "overloaded");
  if (err instanceof Anthropic.APIConnectionError) return new ZaoError("network", "network");
  if (err instanceof Anthropic.BadRequestError) return new ZaoError("bad_request", String(err.message));
  if (err instanceof Anthropic.APIError && (err.status === 529 || err.status === 503)) return new ZaoError("overloaded", "overloaded");
  return new ZaoError("unknown", err instanceof Error ? err.message : String(err));
}

function collectSources(content: any[]): Source[] {
  const seen = new Map<string, Source>();
  for (const b of content) {
    if (b?.type === "text" && Array.isArray(b.citations)) {
      for (const c of b.citations) {
        if (c?.url && /^https?:\/\//.test(c.url) && !seen.has(c.url)) seen.set(c.url, { url: c.url, title: clip(c.title || c.url, 90) });
      }
    }
  }
  return [...seen.values()].slice(0, 6);
}

/**
 * Streams one Zao reply. Calls onText with visible text as it arrives and
 * resolves with the complete reply, its parsed meta and any web sources.
 * Throws ZaoError on failure (with whatever text had already streamed).
 */
export async function streamZao(turns: ChatTurn[], ctx: PromptContext, h: StreamHandlers = {}): Promise<ZaoResult> {
  const anthropic = getClient();
  if (!anthropic) throw new ZaoError("no_key", "AI not configured");
  const messages = toApiMessages(turns, ctx.lang);
  if (!messages.length) throw new ZaoError("bad_request", "empty conversation");

  let full = "";
  let shown = 0;
  const emit = () => {
    const v = visibleLength(full);
    if (v > shown) { h.onText?.(full.slice(shown, v)); shown = v; }
  };

  // Attempt with every feature on first; if the account rejects one of the
  // optional extras (web search, fallbacks), retry once without them —
  // only possible before any text has been shown.
  const attempt = async (extras: boolean): Promise<ZaoResult> => {
    let convo = messages.slice();
    const allContent: any[] = [];
    let stopReason: string | null = null;
    for (let round = 0; round < 3; round++) {
      const params: any = {
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system: buildSystem(ctx),
        messages: convo,
        output_config: { effort: EFFORT },
      };
      if (extras) {
        params.betas = [FALLBACK_BETA];
        params.fallbacks = "default";
        if (WEB_SEARCH) params.tools = [{ type: "web_search_20260318", name: "web_search", max_uses: 2, user_location: { type: "approximate", country: "KE", timezone: "Africa/Nairobi" } }];
      }
      const stream = anthropic.beta.messages.stream(params, { signal: h.signal });
      stream.on("streamEvent", (ev: any) => {
        if (ev.type === "content_block_start") {
          const t = ev.content_block?.type;
          if (t === "server_tool_use") h.onStatus?.("searching");
          else if (t === "thinking") h.onStatus?.("thinking");
          else if (t === "text") h.onStatus?.("writing");
        } else if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") {
          full += ev.delta.text;
          emit();
        }
      });
      const msg: any = await stream.finalMessage();
      allContent.push(...msg.content);
      stopReason = msg.stop_reason;
      if (stopReason === "refusal") throw new ZaoError("refused", "refused", full.slice(0, shown));
      if (stopReason !== "pause_turn") break;
      // A long web-search turn paused — let it continue where it left off.
      convo = [...convo, { role: "assistant", content: msg.content }];
    }
    // Text after the last emit (e.g. a held-back partial "<zao" that turned
    // out not to be the tag) — flush it if no meta tag follows.
    if (full.indexOf(META_OPEN) === -1 && shown < full.length) { h.onText?.(full.slice(shown)); shown = full.length; }
    const { text, meta } = splitMeta(full);
    return { text, meta, sources: collectSources(allContent), stopReason };
  };

  try {
    return await attempt(true);
  } catch (err) {
    const e = classify(err);
    if (e.kind === "bad_request" && shown === 0 && full === "") {
      console.warn("[zao] retrying without web search/fallbacks:", e.message);
      try {
        return await attempt(false);
      } catch (err2) {
        const e2 = classify(err2);
        e2.partial = full.slice(0, shown);
        console.error("[zao] generation failed:", e2.kind, e2.message);
        throw e2;
      }
    }
    e.partial = full.slice(0, shown);
    if (e.kind !== "aborted") console.error("[zao] generation failed:", e.kind, e.message);
    throw e;
  }
}

/** Non-streaming convenience wrapper. Returns null on any failure. */
export async function askZao(turns: ChatTurn[], ctx: PromptContext): Promise<ZaoResult | null> {
  try {
    return await streamZao(turns, ctx);
  } catch {
    return null;
  }
}
