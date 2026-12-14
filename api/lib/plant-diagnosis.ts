// Plant Health Check (the Scan Plant page): Zao looks at up to four photos
// of one plant, plus whatever the farmer told us about it, and returns a
// structured diagnosis report (not a paragraph), which the page shows as
// sections: likely cause, what Zao saw, what to do now, treatment, etc.
import Anthropic from "@anthropic-ai/sdk";
import { getClient, zaoModel, type Lang } from "./zao";

export const PHOTO_VIEWS = ["whole", "leaf", "underside", "fruit_stem"] as const;
export type PhotoView = (typeof PHOTO_VIEWS)[number];
const VIEW_LABEL: Record<PhotoView, string> = {
  whole: "the whole plant",
  leaf: "a close-up of the affected leaves",
  underside: "the underside of a leaf",
  fruit_stem: "the affected fruit or stem",
};

export interface ScanPhoto { dataUrl: string; view?: PhotoView | null }
export interface ScanDetails {
  crop?: string;
  plantAge?: string;
  affectedParts?: string[];
  symptoms?: string[];
  otherSymptoms?: string;
  started?: string;
  location?: string;
}

const str = { type: "string" } as const;
const strList = { type: "array", items: { type: "string" } } as const;
const obj = (properties: Record<string, unknown>) => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
});

// The report's shape. Every field is required so the page never has to
// guess; empty strings / lists mean "nothing to say".
const REPORT_SCHEMA = obj({
  plant: obj({ name: str, variety: str, identifiedFromPhoto: { type: "boolean" } }),
  status: { type: "string", enum: ["problem", "healthy", "unclear", "not_a_plant"] },
  headline: str,
  diagnosis: obj({
    name: str,
    localName: str,
    cause: { type: "string", enum: ["fungus", "bacteria", "virus", "pest", "nutrient", "water", "weather", "chemical", "other", "none"] },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    severity: { type: "string", enum: ["none", "mild", "moderate", "severe"] },
    summary: str,
  }),
  evidence: strList,
  alternatives: { type: "array", items: obj({ name: str, why: str }) },
  actionsNow: strList,
  organicControl: strList,
  chemicalControl: { type: "array", items: obj({ product: str, activeIngredient: str, rate: str, notes: str }) },
  safety: str,
  prevention: strList,
  spreadRisk: str,
  harvestAdvice: str,
  getHelpIf: str,
  followUp: str,
  photoTips: strList,
});

export interface DiagnosisReport {
  plant: { name: string; variety: string; identifiedFromPhoto: boolean };
  status: "problem" | "healthy" | "unclear" | "not_a_plant";
  headline: string;
  diagnosis: {
    name: string; localName: string;
    cause: "fungus" | "bacteria" | "virus" | "pest" | "nutrient" | "water" | "weather" | "chemical" | "other" | "none";
    confidence: "high" | "medium" | "low";
    severity: "none" | "mild" | "moderate" | "severe";
    summary: string;
  };
  evidence: string[];
  alternatives: { name: string; why: string }[];
  actionsNow: string[];
  organicControl: string[];
  chemicalControl: { product: string; activeIngredient: string; rate: string; notes: string }[];
  safety: string;
  prevention: string[];
  spreadRisk: string;
  harvestAdvice: string;
  getHelpIf: string;
  followUp: string;
  photoTips: string[];
}

const SYSTEM = `You are Zao, the plant doctor inside Shamba Sokoni, a Kenyan farmers' marketplace. A farmer has sent photos of one plant from their farm (and maybe a few details) and wants to know what is wrong and what to do. You write a diagnosis report that is shown on their phone as a set of short sections.

How to diagnose:
- Look at every photo carefully. They are of the same plant from different angles (whole plant, leaf close-up, leaf underside, fruit or stem); combine what they show.
- Use the farmer's details (crop, age, affected part, symptoms, when it started, county) but trust the photos when they disagree, and say so in evidence.
- If no crop was given, identify the plant first (set plant.identifiedFromPhoto true).
- Think about the common problems of that crop in Kenya first (for example tomato: late blight, early blight, bacterial wilt, Tuta absoluta, whiteflies, spider mites; maize: fall armyworm, maize lethal necrosis, grey leaf spot, stalk borer; beans: rust, angular leaf spot, bean fly; potato: late blight, bacterial wilt; cabbage/kale: black rot, diamondback moth, aphids; avocado: anthracnose, root rot, thrips; coffee: coffee berry disease, leaf rust; banana: Xanthomonas wilt, Panama disease, black sigatoka), but don't force a match.
- Be honest about uncertainty. Use confidence "low" and list alternatives when the photos can't tell causes apart (for example bacterial wilt vs. water stress), and say in photoTips exactly which photo would settle it.
- status: "problem" if something is wrong; "healthy" if the plant looks fine (then diagnosis.name like "No disease seen", cause "none", severity "none" and give care tips); "unclear" if the photos are too blurry, dark or far away to judge; "not_a_plant" if the photos don't show a plant.

How to write it:
- Plain, simple words a smallholder farmer understands. Short sentences. No Markdown, no asterisks or headings inside fields.
- headline: one sentence, the main finding and how urgent it is.
- diagnosis.summary: two or three sentences on what it is and how it harms the crop.
- diagnosis.localName: the common Kiswahili or local Kenyan name if there is a well-known one, else "".
- evidence: 2 to 5 things you actually see in the photos that point to this (say which photo).
- alternatives: up to 3 other possible causes, each with why it is less likely. Empty if you are sure.
- actionsNow: 3 to 5 numbered-style steps for today and this week, most important first (for example remove and bury or burn infected leaves, don't compost them).
- organicControl: cultural and organic options that work.
- chemicalControl: up to 3 options sold in Kenyan agrovets. product: a common product type or brand example; activeIngredient: the active ingredient (always give it, so the farmer can find any brand with it); rate: the usual label rate, e.g. "40 g per 20 L knapsack"; notes: when and how often, and the days to wait before harvest (pre-harvest interval). Only suggest products registered for that use in Kenya (PCPB); say "follow the label" where rates vary. Empty when chemicals aren't needed or wouldn't help (e.g. viruses, nutrient problems; for nutrient problems put fertiliser advice in actionsNow).
- safety: one or two sentences on protective clothing, keeping children and animals away, and the harvest waiting period. "" if no chemicals.
- prevention: 3 to 5 things to stop it next season (resistant varieties sold in Kenya, rotation, spacing, clean seed, field hygiene).
- spreadRisk: how fast it spreads to other plants or the neighbour's farm, and in what weather.
- harvestAdvice: whether produce from this plant is safe to eat or sell, and what to do with affected fruit. "" if not relevant.
- getHelpIf: when to call the ward agricultural extension officer or a KALRO / agrovet expert (for example notifiable diseases like banana Xanthomonas wilt or maize lethal necrosis).
- followUp: what to check in the next 3 to 7 days to know if treatment is working.
- photoTips: only if better photos would change or confirm the diagnosis: which angle, closer, daylight. Else empty.
- Never invent prices. Never claim certainty you don't have.`;

const MAX_TOKENS = 6000;

function detailLines(d: ScanDetails, lang: Lang): string {
  const lines: string[] = [];
  if (d.crop) lines.push(`Crop: ${d.crop}`);
  if (d.plantAge) lines.push(`Plant age: ${d.plantAge}`);
  if (d.affectedParts?.length) lines.push(`Affected part(s): ${d.affectedParts.join(", ")}`);
  const sym = [...(d.symptoms || []), ...(d.otherSymptoms ? [d.otherSymptoms] : [])];
  if (sym.length) lines.push(`Symptoms the farmer sees: ${sym.join(", ")}`);
  if (d.started) lines.push(`When it started: ${d.started}`);
  if (d.location) lines.push(`Location: ${d.location}, Kenya`);
  const head = lines.length ? `What the farmer told us:\n${lines.join("\n")}` : "The farmer gave no details, only the photos.";
  const language = lang === "sw"
    ? "Write every text field of the report in simple Kiswahili (keep product and active ingredient names as they are)."
    : "Write every text field of the report in simple English.";
  return `${head}\n\nToday is ${new Date().toLocaleDateString("en-KE", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Nairobi" })}. ${language}`;
}

function toContent(photos: ScanPhoto[], details: ScanDetails, lang: Lang, jsonOnly: boolean): Anthropic.Beta.Messages.BetaContentBlockParam[] {
  const blocks: Anthropic.Beta.Messages.BetaContentBlockParam[] = [];
  photos.forEach((p, i) => {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(p.dataUrl);
    if (!m) return;
    blocks.push({ type: "text", text: `Photo ${i + 1}${p.view ? ` (${VIEW_LABEL[p.view]})` : ""}:` });
    blocks.push({ type: "image", source: { type: "base64", media_type: m[1] as "image/jpeg", data: m[2] } });
  });
  let text = detailLines(details, lang) + "\n\nWrite the diagnosis report.";
  if (jsonOnly) text += `\n\nReply with only a JSON object matching this JSON Schema, nothing else:\n${JSON.stringify(REPORT_SCHEMA)}`;
  blocks.push({ type: "text", text });
  return blocks;
}

// Pulls the JSON object out of the reply text, tolerating a code fence.
function parseReport(text: string): DiagnosisReport | null {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return normalizeReport(JSON.parse(text.slice(start, end + 1)));
  } catch {
    return null;
  }
}

const s = (v: unknown, max = 600) => (typeof v === "string" ? v.replace(/\*\*/g, "").trim().slice(0, max) : "");
const sl = (v: unknown, n = 8, max = 400) => (Array.isArray(v) ? v.map((x) => s(x, max)).filter(Boolean).slice(0, n) : []);
const pick = <T extends string>(v: unknown, allowed: readonly T[], dflt: T): T => (allowed.includes(v as T) ? (v as T) : dflt);

// Never trust the model's JSON blindly: clip, default and type-check every
// field so the page can render it safely.
export function normalizeReport(r: any): DiagnosisReport | null {
  if (!r || typeof r !== "object") return null;
  const d = r.diagnosis || {};
  const out: DiagnosisReport = {
    plant: { name: s(r.plant?.name, 80), variety: s(r.plant?.variety, 80), identifiedFromPhoto: !!r.plant?.identifiedFromPhoto },
    status: pick(r.status, ["problem", "healthy", "unclear", "not_a_plant"] as const, "unclear"),
    headline: s(r.headline, 300),
    diagnosis: {
      name: s(d.name, 120),
      localName: s(d.localName, 80),
      cause: pick(d.cause, ["fungus", "bacteria", "virus", "pest", "nutrient", "water", "weather", "chemical", "other", "none"] as const, "other"),
      confidence: pick(d.confidence, ["high", "medium", "low"] as const, "low"),
      severity: pick(d.severity, ["none", "mild", "moderate", "severe"] as const, "none"),
      summary: s(d.summary, 800),
    },
    evidence: sl(r.evidence, 6),
    alternatives: (Array.isArray(r.alternatives) ? r.alternatives : []).slice(0, 3)
      .map((a: any) => ({ name: s(a?.name, 120), why: s(a?.why, 300) })).filter((a: any) => a.name),
    actionsNow: sl(r.actionsNow, 6),
    organicControl: sl(r.organicControl, 6),
    chemicalControl: (Array.isArray(r.chemicalControl) ? r.chemicalControl : []).slice(0, 4)
      .map((c: any) => ({ product: s(c?.product, 120), activeIngredient: s(c?.activeIngredient, 160), rate: s(c?.rate, 160), notes: s(c?.notes, 300) }))
      .filter((c: any) => c.product || c.activeIngredient),
    safety: s(r.safety, 400),
    prevention: sl(r.prevention, 6),
    spreadRisk: s(r.spreadRisk, 400),
    harvestAdvice: s(r.harvestAdvice, 400),
    getHelpIf: s(r.getHelpIf, 400),
    followUp: s(r.followUp, 400),
    photoTips: sl(r.photoTips, 4),
  };
  if (!out.headline && !out.diagnosis.name) return null;
  return out;
}

export type DiagnoseResult =
  | { ok: true; report: DiagnosisReport }
  | { ok: false; reason: "no_key" | "busy" | "refused" | "failed" };

/**
 * One diagnosis. Tries structured output (the report schema) with refusal
 * fallbacks first; if the account rejects either, retries without them and
 * asks for the JSON in the prompt instead.
 */
export async function diagnosePlant(photos: ScanPhoto[], details: ScanDetails, lang: Lang): Promise<DiagnoseResult> {
  const anthropic = getClient();
  if (!anthropic) return { ok: false, reason: "no_key" };
  const attempts: { structured: boolean; fallbacks: boolean }[] = [
    { structured: true, fallbacks: true },
    { structured: true, fallbacks: false },
    { structured: false, fallbacks: false },
  ];
  let lastReason: "busy" | "refused" | "failed" = "failed";
  for (const a of attempts) {
    try {
      const params: any = {
        model: zaoModel,
        max_tokens: MAX_TOKENS,
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: toContent(photos, details, lang, !a.structured) }],
        output_config: a.structured
          ? { effort: "medium", format: { type: "json_schema", schema: REPORT_SCHEMA } }
          : { effort: "medium" },
      };
      if (a.fallbacks) { params.betas = ["server-side-fallback-2026-07-01"]; params.fallbacks = "default"; }
      const msg: any = await anthropic.beta.messages.stream(params).finalMessage();
      if (msg.stop_reason === "refusal") { lastReason = "refused"; break; }
      const text = (msg.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
      const report = parseReport(text);
      if (report) return { ok: true, report };
      console.warn("[scan] reply wasn't a valid report; stop_reason:", msg.stop_reason);
      lastReason = "failed";
      if (a.structured) continue;
    } catch (err) {
      if (err instanceof Anthropic.BadRequestError) {
        console.warn("[scan] retrying with fewer options:", err.message);
        continue;
      }
      if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError
        || (err instanceof Anthropic.APIError && (err.status === 529 || err.status === 503))) {
        lastReason = "busy";
      } else {
        console.error("[scan] diagnosis failed:", err instanceof Error ? err.message : err);
        lastReason = "failed";
      }
      break;
    }
  }
  return { ok: false, reason: lastReason };
}

// A short plain-text version (saved with the diagnosis, used to start a
// Zao chat about it).
export function reportToText(r: DiagnosisReport): string {
  const parts = [
    r.plant.name ? `Plant: ${r.plant.name}${r.plant.variety ? ` (${r.plant.variety})` : ""}` : "",
    r.headline,
    r.diagnosis.name ? `Likely cause: ${r.diagnosis.name} (${r.diagnosis.confidence} confidence, ${r.diagnosis.severity})` : "",
    r.diagnosis.summary,
    r.actionsNow.length ? "Do now: " + r.actionsNow.join("; ") : "",
  ];
  return parts.filter(Boolean).join("\n");
}
