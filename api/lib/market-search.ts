// Smart marketplace search: understands partial words, misspellings,
// Kiswahili and common spelling variations, categories, varieties, selling
// units and plain-language queries such as "cheap tomato seedlings",
// "manure near Kiambu" or "maize under KSh 100 per kg".
//
// Every result and suggestion comes from real active listings. Listings are
// read into a small in-memory index that is rebuilt at most every 45
// seconds, so typing in the search box never hits the database per key.
import { listings, users, orders, searchLogs } from "@db/schema";
import { getCategories } from "./categories-store";
import { businessesByOwner } from "./business";
import { KENYA_COUNTIES } from "./kenya-location";
import { UNITS, DEFAULT_CATEGORIES } from "./listing-categories";
import type { CategoryDef } from "./listing-categories";

// ─── Text helpers ───

export function normText(s: unknown): string {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9.]+/g, " ")
    .replace(/(^|\s)\.+|\.+(\s|$)/g, " ")
    .trim();
}

// Plural → singular, so "tomatoes" finds "Tomato" and "seedlings" finds "seedling".
export function stem(w: string): string {
  if (w.length <= 3 || /\d/.test(w)) return w;
  if (w.endsWith("ies") && w.length > 4) return w.slice(0, -3) + "y";
  if (/(oes|ses|xes|ches|shes)$/.test(w) && w.length > 4) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) return w.slice(0, -1);
  return w;
}

function words(s: unknown): string[] {
  return normText(s).split(" ").filter(Boolean).map(stem);
}

// Damerau-Levenshtein (optimal string alignment), stopping early past max.
function editDistance(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev2: number[] = new Array(b.length + 1).fill(0);
  let prev: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur: number[] = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    for (let j = 0; j <= b.length; j++) prev2[j] = prev[j];
    prev = cur;
    if (rowMin > max) return max + 1;
  }
  return prev[b.length];
}

function typoAllowance(len: number): number {
  if (len <= 3) return 0;
  if (len <= 5) return 1;
  return 2;
}

// ─── Vocabulary: Kiswahili names, spelling variants, category words ───

// Each word also searches for its alternatives (already stemmed on use).
const SYNONYMS: Record<string, string[]> = {
  nyanya: ["tomato"], tomato: ["nyanya"],
  mahindi: ["maize"], corn: ["maize"], maize: ["mahindi"],
  viazi: ["potato"], waru: ["potato"], potato: ["viazi", "waru"],
  sukuma: ["kale"], kale: ["sukuma"], collard: ["kale", "sukuma"],
  maharagwe: ["bean"], maharage: ["bean"], bean: ["maharagwe"],
  ndengu: ["gram"], pojo: ["gram"],
  dhania: ["coriander"], coriander: ["dhania"], cilantro: ["coriander", "dhania"],
  parachichi: ["avocado"], avo: ["avocado"], avocado: ["parachichi"],
  ndizi: ["banana"], matoke: ["banana"], banana: ["ndizi", "matoke"],
  embe: ["mango"], maembe: ["mango"], mango: ["embe"],
  machungwa: ["orange"], chungwa: ["orange"],
  nanasi: ["pineapple"], tikiti: ["watermelon"], papai: ["pawpaw"], papaya: ["pawpaw"], pawpaw: ["papaya"],
  kuku: ["chicken", "poultry"], chicken: ["kuku", "poultry"], hen: ["chicken", "layer"],
  ngombe: ["cow", "cattle"], cow: ["cattle", "dairy"], cattle: ["cow"],
  mbuzi: ["goat"], goat: ["mbuzi"], kondoo: ["sheep"], nguruwe: ["pig"], pig: ["nguruwe"], sungura: ["rabbit"],
  samaki: ["fish"], fish: ["samaki"],
  mayai: ["egg"], yai: ["egg"], egg: ["mayai"],
  maziwa: ["milk"], milk: ["maziwa"], asali: ["honey"], honey: ["asali"],
  samadi: ["manure"], mbolea: ["fertiliser", "manure"], fertilizer: ["fertiliser"], fertiliser: ["fertilizer"],
  mbegu: ["seed"], seed: ["mbegu"],
  kitunguu: ["onion"], vitunguu: ["onion"], onion: ["kitunguu"],
  karoti: ["carrot"], kabichi: ["cabbage"], cabbage: ["kabichi"],
  mchele: ["rice"], wali: ["rice"], pishori: ["rice"], rice: ["mchele", "pishori"],
  pilipili: ["chilli", "capsicum"], hoho: ["capsicum"], pepper: ["capsicum", "chilli"], chili: ["chilli"],
  tangawizi: ["ginger"], kitunguu_saumu: ["garlic"],
  njugu: ["groundnut"], peanut: ["groundnut"], simsim: ["sesame"], sesame: ["simsim"],
  kunde: ["cowpea"], cowpea: ["kunde"], terere: ["amaranth"], mchicha: ["amaranth", "spinach"],
  mtama: ["sorghum"], wimbi: ["millet"], muhogo: ["cassava"], mihogo: ["cassava"], cassava: ["muhogo"],
  nduma: ["arrowroot"], arrowroot: ["nduma"],
  ngano: ["wheat"], chai: ["tea"], kahawa: ["coffee"], miwa: ["sugarcane"],
  nyasi: ["grass", "hay", "napier"], hay: ["nyasi"],
  trekta: ["tractor"], tractor: ["trekta"], jembe: ["hoe"], hoe: ["jembe"], panga: ["machete"], machete: ["panga"],
  pampu: ["pump"], bomba: ["sprayer", "pump"],
  chakula: ["feed"], lishe: ["feed"],
};

// Correctly spelt crop and product words. Two different real words are never
// treated as a misspelling of each other: "potato" must not find "tomato".
const KNOWN_WORDS = new Set<string>([
  ...Object.keys(SYNONYMS), ...Object.values(SYNONYMS).flat(),
  ...DEFAULT_CATEGORIES.flatMap((c) => c.subcategories.flatMap((s) => (s.products || []).flatMap((p) => normText(p).split(" ")))),
].filter((w) => w.length >= 3).flatMap((w) => [w, stem(w)]));

// Words that point at a whole category (and are not product names).
const CATEGORY_WORDS: Record<string, string> = {
  seedling: "seedlings", miche: "seedlings", mche: "seedlings", nursery: "seedlings", grafted: "seedlings",
  fertiliser: "fertilisers", fertilizer: "fertilisers", mbolea: "fertilisers",
  feed: "feeds", feeding: "feeds",
  livestock: "livestock", mifugo: "livestock",
  equipment: "equipment", tool: "equipment", machinery: "equipment", machine: "equipment", vifaa: "equipment",
  service: "services", huduma: "services",
  produce: "produce", mazao: "produce",
};
const CATEGORY_WORD_LIST = Object.keys(CATEGORY_WORDS);

// Words about price or newness, not about the product.
const CHEAP_WORDS = new Set(["cheap", "cheapest", "affordable", "budget", "nafuu", "rahisi", "bei", "lowest", "low", "discount", "bargain"]);
const NEW_WORDS = new Set(["new", "newest", "latest", "recent", "mpya"]);
// Nice-to-have words: they raise the score when they match but never hide a listing.
const SOFT_WORDS = new Set(["fresh", "quality", "good", "best", "nice", "local", "kenyan", "healthy", "bora", "safi", "top", "original", "genuine", "certified", "available", "sale", "selling", "price", "prices", "near", "me", "now", "today"]);
const STOP_WORDS = new Set([
  "a", "an", "the", "of", "for", "in", "at", "on", "to", "and", "or", "with", "from", "by", "around", "near", "nearby", "within", "close",
  "i", "im", "we", "my", "want", "need", "looking", "buy", "buying", "get", "find", "show", "any", "some", "where", "can", "is", "are", "there",
  "ksh", "kes", "sh", "shs", "shilling", "shillings", "bob", "per", "each", "a", "an", "under", "below", "less", "than", "over", "above", "more",
  "max", "maximum", "min", "minimum", "upto", "up", "between", "atleast", "least", "most", "only", "please", "kwa", "ya", "na", "wa", "za", "la", "katika", "huko", "karibu", "nataka", "natafuta", "chini", "zaidi", "kuanzia", "hadi",
]);

// "kilo", "kgs" and similar map to the real unit names sellers pick.
const UNIT_ALIASES: Record<string, string> = {
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg", kilogramme: "kg",
  g: "g", gram: "g", grams: "g", tonne: "tonne", tonnes: "tonne", ton: "tonne", tons: "tonne",
  bag: "bag", bags: "bag", gunia: "bag", crate: "crate", crates: "crate", bunch: "bunch", bunches: "bunch",
  piece: "piece", pieces: "piece", pc: "piece", pcs: "piece", cob: "cob", cobs: "cob", head: "head", heads: "head",
  debe: "debe", debes: "debe", dozen: "dozen", tray: "tray", trays: "tray", litre: "litre", litres: "litre",
  liter: "litre", liters: "litre", l: "litre", bale: "bale", bales: "bale", seedling: "seedling", seedlings: "seedling",
  cutting: "cutting", cuttings: "cutting", bundle: "bundle", bundles: "bundle", packet: "packet", packets: "packet",
  jar: "jar", jars: "jar", acre: "acre", acres: "acre", hour: "hour", hours: "hour", hr: "hour", day: "day", days: "day",
  trip: "trip", job: "job", animal: "animal", visit: "visit", sample: "sample",
};

const COUNTY_KEYS = KENYA_COUNTIES.map((c) => ({ name: c, key: normText(c).replace(/\s+/g, "") }));

// ─── Index ───

export interface IndexDoc {
  id: number;
  card: any;           // the public listing card (same shape as market.list)
  cat: string;
  sub: string;
  catName: string;
  subName: string;
  county: string;
  unit: string;
  unitPrice: number;   // price for one unit
  price: number;       // listed price (for packSize units)
  createdAt: number;
  harvestAt: number | null;
  qty: number;
  verified: boolean;
  premium: boolean;
  hasPhoto: boolean;
  rating: number;
  name: string;        // display name
  crop: string;
  fields: { toks: string[]; w: number; fuzzy: boolean }[];
}

interface Index {
  at: number;
  docs: IndexDoc[];
  byId: Map<number, IndexDoc>;
  vocab: Set<string>;     // every product-ish word, for spelling corrections
  cats: CategoryDef[];
  completions: Completion[];
}

export interface Completion {
  label: string;
  q: string;
  category: string;
  sub: string | null;
  count: number;
  minPrice: number;
  unit: string;
  toks: string[];
}

const INDEX_TTL = 45_000;
let index: Index | null = null;
let building: Promise<Index> | null = null;

export function invalidateSearchIndex(): void {
  index = null;
}

type CardBuilder = (row: any, farmer: any, biz: any) => any;

export async function getIndex(buildCard: CardBuilder): Promise<Index> {
  if (index && Date.now() - index.at < INDEX_TTL) return index;
  if (building) return building;
  building = buildIndex(buildCard).finally(() => { building = null; });
  index = await building;
  return index;
}

const NO_PLURAL = new Set(["kale", "spinach", "sukuma wiki", "managu", "terere", "kunde", "lettuce", "garlic", "ginger", "rice", "wheat", "coriander", "mint", "rosemary", "turmeric", "maize", "millet", "sorghum", "barley", "oats", "broccoli", "cauliflower", "dhania", "coffee", "tea", "cassava", "arrowroot", "honey", "milk"]);
function pluralName(name: string): string {
  const n = name.trim();
  const low = n.toLowerCase();
  if (NO_PLURAL.has(low) || /[()\d]/.test(n) || /s$/i.test(n)) return low;
  if (/avocado$|pawpaw$/i.test(n)) return low + "s";
  if (/(o|ch|sh|x)$/i.test(n)) return low + "es";
  if (/[^aeiou]y$/i.test(n)) return low.slice(0, -1) + "ies";
  return low + "s";
}

// What a listing is called in the suggestions list, e.g. "Tomato seedlings",
// "Fresh tomatoes", "Cow manure".
function completionLabel(d: IndexDoc): { label: string; q: string; sub: string | null } {
  const crop = (d.crop || d.name).trim();
  if (d.cat === "seedlings") {
    if (/seed|seedling|vine|cutting|split|sett/i.test(crop)) return { label: crop, q: crop, sub: d.sub || null };
    return { label: crop + " seedlings", q: crop, sub: null };
  }
  if (d.cat === "produce" && ["vegetables", "fruits", "herbs", "tubers", "legumes"].includes(d.sub)) {
    return { label: "Fresh " + pluralName(crop), q: crop, sub: null };
  }
  return { label: crop, q: crop, sub: null };
}

async function buildIndex(buildCard: CardBuilder): Promise<Index> {
  const [rows, cats] = (await Promise.all([
    listings.find({ status: "active" }).sort({ createdAt: -1 }).limit(5000).lean(),
    getCategories(true),
  ])) as [any[], CategoryDef[]];
  const farmerIds = [...new Set(rows.map((r: any) => r.farmerId))] as number[];
  const [farmers, bizBy] = (await Promise.all([
    users.find({ id: { $in: farmerIds } }).lean(),
    businessesByOwner(farmerIds),
  ])) as [any[], Map<number, any>];
  const fBy = new Map(farmers.map((f: any) => [f.id, f]));
  const catBy = new Map(cats.map((c) => [c.slug, c]));
  const vocab = new Set<string>();
  const docs: IndexDoc[] = [];

  for (const r of rows as any[]) {
    const f = fBy.get(r.farmerId);
    const biz = bizBy.get(r.farmerId);
    const card = buildCard(r, f, biz);
    const cat = r.categorySlug || "produce";
    const def = catBy.get(cat);
    const sub = r.subcategorySlug || "";
    const subDef = def?.subcategories.find((s) => s.slug === sub);
    const specs = r.specs && typeof r.specs === "object" ? Object.values(r.specs).map(String) : [];
    const unit = r.quantityUnit || "kg";
    const name = r.title || (r.variety ? `${r.cropName} (${r.variety})` : r.cropName);
    const nameToks = [...words(r.title), ...words(r.cropName)];
    const fields = [
      { toks: nameToks, w: 10, fuzzy: true },
      { toks: words(r.variety), w: 7, fuzzy: true },
      { toks: [...words(subDef?.name), ...words(def?.name)], w: 5, fuzzy: true },
      { toks: words(specs.join(" ")), w: 4, fuzzy: true },
      { toks: words(unit), w: 3, fuzzy: false },
      { toks: words([r.location, r.subCounty, r.ward].filter(Boolean).join(" ")), w: 4, fuzzy: true },
      { toks: words(card.farmerName), w: 3, fuzzy: true },
      { toks: words(r.description).slice(0, 80), w: 1, fuzzy: false },
    ];
    for (const fl of fields.slice(0, 7)) for (const t of fl.toks) if (t.length >= 3 && !/\d/.test(t)) vocab.add(t);
    docs.push({
      id: r.id,
      card,
      cat,
      sub,
      catName: def?.name || "Farm Produce",
      subName: subDef?.name || "",
      county: r.location || "",
      unit,
      price: Number(r.expectedPrice) || 0,
      unitPrice: (Number(r.expectedPrice) || 0) / Math.max(1, Number(r.packSize) || 1),
      createdAt: r.createdAt ? new Date(r.createdAt).getTime() : 0,
      harvestAt: r.harvestDate ? new Date(r.harvestDate).getTime() : null,
      qty: Number(r.quantity) || 0,
      verified: !!f?.verified,
      premium: !!f?.premium,
      hasPhoto: !!(r.images && r.images.length),
      rating: Number(f?.rating) || 0,
      name,
      crop: r.cropName || "",
      fields,
    });
  }

  // Suggestion phrases, one per distinct product label.
  const byLabel = new Map<string, Completion>();
  for (const d of docs) {
    const c = completionLabel(d);
    const key = c.label.toLowerCase() + "|" + d.cat;
    const cur = byLabel.get(key);
    if (cur) {
      cur.count++;
      if (d.unitPrice < cur.minPrice) { cur.minPrice = d.unitPrice; cur.unit = d.unit; }
    } else {
      byLabel.set(key, {
        label: c.label, q: c.q, category: d.cat, sub: c.sub, count: 1, minPrice: d.unitPrice, unit: d.unit,
        toks: [...new Set([...words(c.label), ...words(d.crop)])],
      });
    }
  }

  return {
    at: Date.now(),
    docs,
    byId: new Map(docs.map((d) => [d.id, d])),
    vocab,
    cats,
    completions: [...byLabel.values()].sort((a, b) => b.count - a.count),
  };
}

// ─── Term matching ───

// How well one query word matches one indexed word: 1 exact, less for a
// prefix (typing in progress), a plural/stem match or a misspelling.
function tokenMatch(term: string, tok: string, fuzzy: boolean, prefix: boolean): number {
  if (term === tok) return 1;
  if (prefix && term.length >= 2 && tok.startsWith(term)) return 0.9 - Math.min(0.3, (tok.length - term.length) * 0.02);
  if (!prefix && term.length >= 3 && tok.startsWith(term) && tok.length - term.length <= 3) return 0.85;
  if (term.length >= 5 && tok.length >= 5 && (tok.includes(term) || term.includes(tok))) return 0.7;
  if (!fuzzy) return 0;
  if (KNOWN_WORDS.has(term) && KNOWN_WORDS.has(tok)) return 0;
  const allow = typoAllowance(term.length);
  if (!allow) return 0;
  const d = editDistance(term, tok, allow);
  if (d <= allow) return d === 1 ? 0.72 : 0.55;
  // Still typing a misspelt word: compare with the start of the indexed word.
  if (prefix && term.length >= 5 && tok.length > term.length) {
    const head = tok.slice(0, term.length);
    if (editDistance(term, head, 1) <= 1) return 0.6;
  }
  return 0;
}

function termAlternatives(term: string): string[] {
  const alts = new Set([term]);
  for (const s of SYNONYMS[term] || []) alts.add(stem(s));
  return [...alts];
}

// Best score of one query word against a listing (0 = no match).
function termScore(term: string, d: IndexDoc, prefix: boolean, strict = false): { score: number; exact: boolean } {
  let best = 0;
  let exact = false;
  for (const alt of termAlternatives(term)) {
    const syn = alt !== term ? 0.92 : 1;
    for (const f of d.fields) {
      for (const tok of f.toks) {
        const m = tokenMatch(alt, tok, f.fuzzy && !strict, prefix) * syn;
        if (m > 0) {
          const s = m * f.w;
          if (s > best) best = s;
          if (m >= 0.85) exact = true;
        }
      }
    }
  }
  return { score: best, exact };
}

// ─── Understanding the query ───

export interface Interpreted {
  terms: string[];          // words the listings must match
  soft: string[];           // nice-to-have words
  county?: string;
  category?: string;
  sub?: string;
  minPrice?: number;
  maxPrice?: number;
  unit?: string;
  sort?: "price-asc" | "newest";
  nearMe?: boolean;
}

function parseNumber(raw: string, k?: string): number {
  const n = Number(raw.replace(/,/g, ""));
  return k ? n * 1000 : n;
}

export function interpretQuery(raw: string, cats: CategoryDef[]): Interpreted {
  const out: Interpreted = { terms: [], soft: [] };
  let q = " " + String(raw || "").toLowerCase().replace(/[’`]/g, "'") + " ";
  q = q.replace(/(\d),(\d{3})/g, "$1$2");
  const money = "(?:ksh\\.?|kes|sh\\.?|shs\\.?)?\\s*";
  const num = "(\\d+(?:\\.\\d+)?)\\s*(k)?(?![a-z0-9])";

  // Price range, e.g. "between 50 and 100", "KSh 50-100".
  let m = q.match(new RegExp(`(?:between|kati ya)\\s*${money}${num}\\s*(?:and|-|to|na|hadi)\\s*${money}${num}`));
  if (!m) m = q.match(new RegExp(`(?:ksh\\.?|kes|sh\\.?)\\s*${num}\\s*(?:-|to)\\s*${money}${num}`));
  if (m) {
    const a = parseNumber(m[1], m[2]); const b = parseNumber(m[3], m[4]);
    out.minPrice = Math.min(a, b); out.maxPrice = Math.max(a, b);
    q = q.replace(m[0], " ");
  }
  m = q.match(new RegExp(`(?:under|below|less than|cheaper than|not more than|no more than|max(?:imum)?|up ?to|within|<|chini ya|isiyozidi|hadi)\\s*${money}${num}`));
  if (m) { out.maxPrice = parseNumber(m[1], m[2]); q = q.replace(m[0], " "); }
  m = q.match(new RegExp(`(?:over|above|more than|at least|min(?:imum)?|from|starting at|>|zaidi ya|kuanzia)\\s*${money}${num}`));
  if (m) { out.minPrice = parseNumber(m[1], m[2]); q = q.replace(m[0], " "); }
  // A bare "KSh 100" means "up to KSh 100".
  if (out.maxPrice == null && out.minPrice == null) {
    m = q.match(new RegExp(`(?:ksh\\.?|kes|sh\\.?)\\s*${num}`)) || q.match(new RegExp(`${num}\\s*(?:bob|shillings?|\\/=)`));
    if (m) { out.maxPrice = parseNumber(m[1], m[2]); q = q.replace(m[0], " "); }
  }

  // Selling unit: "per kg", "a crate", "/bag", "kwa kilo".
  for (const um of q.matchAll(/(?:^|[^a-z])(?:per|a|an|each|\/|kwa|by the)\s*(\d+\s*kg\s*bag|[a-z]+)(?![a-z])/g)) {
    const u = um[1].replace(/\s+/g, " ").trim();
    const unit = UNIT_ALIASES[u] || (UNITS[u] ? u : null);
    if (unit) { out.unit = unit; q = q.replace(um[0], " "); break; }
  }

  // "near me" uses the buyer's own county (filled in by the caller).
  if (/\bnear me\b|\bnearby\b|\bkaribu nami\b|\bkaribu yangu\b/.test(q)) {
    out.nearMe = true;
    q = q.replace(/\bnear me\b|\bnearby\b|\bkaribu nami\b|\bkaribu yangu\b/g, " ");
  }

  // County: exact names anywhere ("Murang'a", "muranga", "uasin gishu"),
  // or a close spelling right after "in", "near", "from", "around", "at".
  const flat = normText(q).split(" ").filter(Boolean);
  outer: for (let n = 2; n >= 1; n--) {
    for (let i = 0; i + n <= flat.length; i++) {
      const key = flat.slice(i, i + n).join("");
      const hit = COUNTY_KEYS.find((c) => c.key === key);
      if (hit) { out.county = hit.name; flat.splice(i, n); break outer; }
    }
  }
  if (!out.county) {
    for (let i = 1; i < flat.length; i++) {
      if (!["in", "near", "from", "around", "at", "katika", "huko", "karibu"].includes(flat[i - 1])) continue;
      for (const n of [2, 1]) {
        const key = flat.slice(i, i + n).join("");
        if (key.length < 4) continue;
        const hit = COUNTY_KEYS.find((c) => editDistance(key, c.key, typoAllowance(c.key.length)) <= typoAllowance(c.key.length));
        if (hit) { out.county = hit.name; flat.splice(i, n); break; }
      }
      if (out.county) break;
    }
  }

  const catSlugs = new Set(cats.map((c) => c.slug));
  for (const w0 of flat) {
    const w = stem(w0);
    if (!w || /^\d+(\.\d+)?$/.test(w)) continue;
    if (CHEAP_WORDS.has(w0) || CHEAP_WORDS.has(w)) { out.sort = "price-asc"; continue; }
    if (NEW_WORDS.has(w0)) { out.sort = "newest"; continue; }
    if (STOP_WORDS.has(w0) || STOP_WORDS.has(w)) continue;
    if (SOFT_WORDS.has(w0) || SOFT_WORDS.has(w)) { out.soft.push(w); continue; }
    // Category words, spelt right or nearly right ("seedlngs").
    let catHit = CATEGORY_WORDS[w];
    if (!catHit && w.length >= 6 && !KNOWN_WORDS.has(w)) {
      const near = CATEGORY_WORD_LIST.find((k) => k.length >= 6 && editDistance(w, k, typoAllowance(k.length)) <= typoAllowance(k.length));
      if (near) catHit = CATEGORY_WORDS[near];
    }
    if (catHit && catSlugs.has(catHit) && !out.category) {
      out.category = catHit;
      continue;
    }
    out.terms.push(w);
  }
  out.terms = [...new Set(out.terms)];
  out.soft = [...new Set(out.soft)];
  return out;
}

// ─── Search ───

export interface SearchInput {
  q?: string;
  county?: string;
  category?: string;
  sub?: string;
  minPrice?: number;
  maxPrice?: number;
  unit?: string;
  availability?: "any" | "now" | "upcoming";
  sort?: "relevance" | "newest" | "price-asc" | "price-desc";
  ignore?: string[];        // interpreted filters the buyer removed
  userCounty?: string;      // for "near me" and a small local boost
  offset?: number;
  limit?: number;
  prefix?: boolean;         // treat the last word as unfinished (typing)
}

export interface Applied {
  county: string | null;
  category: string | null;
  sub: string | null;
  minPrice: number | null;
  maxPrice: number | null;
  unit: string | null;
  availability: "any" | "now" | "upcoming";
  sort: "relevance" | "newest" | "price-asc" | "price-desc";
}

function unitMatches(docUnit: string, want: string): boolean {
  const a = docUnit.toLowerCase();
  const b = want.toLowerCase();
  if (a === b) return true;
  // "bag" covers "50 kg bag", "90 kg bag"…
  return !/\d/.test(b) && a.split(/\s+/).includes(b);
}

// A word that is itself a real word in the listings (or, while typing, the
// start of one) is matched as written: "seed" must not also find "feed".
function strictTerms(idx: Index, terms: string[], prefixLast: boolean): boolean[] {
  return terms.map((t, i) => {
    if (idx.vocab.has(t)) return true;
    if (prefixLast && i === terms.length - 1 && t.length >= 2) {
      for (const v of idx.vocab) if (v.startsWith(t)) return true;
    }
    return false;
  });
}

function matchTerms(d: IndexDoc, terms: string[], prefixLast: boolean, strict: boolean[]): { score: number; matched: number; exact: number } {
  let score = 0, matched = 0, exact = 0;
  terms.forEach((t, i) => {
    const r = termScore(t, d, prefixLast && i === terms.length - 1, strict[i]);
    if (r.score > 0) { matched++; score += r.score; if (r.exact) exact++; }
  });
  return { score, matched, exact };
}

export async function runSearch(idx: Index, input: SearchInput) {
  const raw = String(input.q || "").slice(0, 120);
  const interp = interpretQuery(raw, idx.cats);
  const ignore = new Set(input.ignore || []);
  const pick = <T,>(explicit: T | undefined | null, interpreted: T | undefined, key: string): T | null =>
    explicit != null && explicit !== ("" as any) ? explicit : !ignore.has(key) && interpreted != null ? interpreted : null;

  const interpCounty = interp.county || (interp.nearMe && input.userCounty ? input.userCounty : undefined);
  const applied: Applied = {
    county: pick(input.county, interpCounty, "county"),
    category: pick(input.category && input.category !== "all" ? input.category : null, interp.category, "category"),
    sub: pick(input.sub, interp.sub, "sub"),
    minPrice: pick(input.minPrice, interp.minPrice, "minPrice"),
    maxPrice: pick(input.maxPrice, interp.maxPrice, "maxPrice"),
    unit: pick(input.unit, interp.unit, "unit"),
    availability: input.availability || "any",
    sort: (input.sort && input.sort !== "relevance" ? input.sort : null) || (!ignore.has("sort") && interp.sort) || "relevance",
  };
  // A type from another category doesn't apply.
  if (applied.sub && applied.category) {
    const c = idx.cats.find((x) => x.slug === applied.category);
    if (c && !c.subcategories.some((s) => s.slug === applied.sub)) applied.sub = null;
  }

  const terms = interp.terms.slice();
  // "tomato s": a one-letter word still being typed is ignored for now.
  if (input.prefix && terms.length > 1 && terms[terms.length - 1].length < 2) terms.pop();
  const strict = strictTerms(idx, terms, !!input.prefix);
  const now = Date.now();
  const passes = (d: IndexDoc, skip?: string) => {
    if (skip !== "county" && applied.county && d.county.toLowerCase() !== applied.county.toLowerCase()) return false;
    if (skip !== "category" && applied.category && d.cat !== applied.category) return false;
    if (skip !== "category" && applied.sub && d.sub !== applied.sub) return false;
    if (skip !== "unit" && applied.unit && !unitMatches(d.unit, applied.unit)) return false;
    if (skip !== "price") {
      if (applied.minPrice != null && d.unitPrice < applied.minPrice) return false;
      if (applied.maxPrice != null && d.unitPrice > applied.maxPrice) return false;
    }
    if (applied.availability === "now" && d.harvestAt != null && d.harvestAt > now + 86_400_000) return false;
    if (applied.availability === "upcoming" && !(d.harvestAt != null && d.harvestAt > now)) return false;
    if (applied.availability === "now" && d.qty <= 0 && d.cat !== "services") return false;
    return true;
  };

  // Pass 1: every word must match. Pass 2 (only when nothing matched):
  // listings matching most of the words, shown as "close matches".
  const scored: { d: IndexDoc; s: number }[] = [];
  const termHits: { d: IndexDoc; s: number }[] = [];
  let loose = false;
  const evalDocs = (minMatched: number) => {
    scored.length = 0; termHits.length = 0;
    for (const d of idx.docs) {
      let s = 0;
      if (terms.length) {
        const r = matchTerms(d, terms, !!input.prefix, strict);
        if (r.matched < minMatched) continue;
        s = r.score / terms.length + r.exact * 0.5 + r.matched * 2;
        // Whole phrase in the name ranks first.
        const phrase = terms.join(" ");
        if (phrase.length > 2 && words(d.name).join(" ").includes(phrase)) s += 5;
      }
      for (const w of interp.soft) if (termScore(w, d, false).score >= 3) s += 1;
      s += (d.verified ? 1.5 : 0) + (d.premium ? 0.5 : 0) + (d.hasPhoto ? 0.5 : 0);
      if (now - d.createdAt < 7 * 86_400_000) s += 0.6;
      if (input.userCounty && d.county.toLowerCase() === input.userCounty.toLowerCase()) s += 0.8;
      termHits.push({ d, s });
      if (passes(d)) scored.push({ d, s });
    }
  };
  evalDocs(terms.length);
  if (!scored.length && terms.length > 1) {
    evalDocs(Math.max(1, Math.ceil(terms.length / 2)));
    loose = scored.length > 0;
  }

  // Spelling corrections to show the buyer ("tomatoe" → "tomato").
  const corrected: { from: string; to: string }[] = [];
  for (const t of terms) {
    if (idx.vocab.has(t) || t.length < 4 || KNOWN_WORDS.has(t)) continue;
    let best: string | null = null, bestD = 99;
    const allow = typoAllowance(t.length);
    for (const v of idx.vocab) {
      if (Math.abs(v.length - t.length) > allow) continue;
      const dd = editDistance(t, v, allow);
      if (dd < bestD) { bestD = dd; best = v; if (dd === 1) break; }
    }
    if (best && bestD <= allow) corrected.push({ from: t, to: best });
  }

  const sort = applied.sort;
  scored.sort((a, b) => {
    if (sort === "newest") return b.d.createdAt - a.d.createdAt;
    if (sort === "price-asc") return a.d.unitPrice - b.d.unitPrice || b.s - a.s;
    if (sort === "price-desc") return b.d.unitPrice - a.d.unitPrice || b.s - a.s;
    return b.s - a.s || b.d.createdAt - a.d.createdAt;
  });

  // Filter choices with counts, from listings matching the words (each
  // facet ignores its own filter so the other choices stay visible).
  const facet = (skip: string, key: (d: IndexDoc) => string) => {
    const m = new Map<string, number>();
    for (const h of termHits) if (passes(h.d, skip)) m.set(key(h.d), (m.get(key(h.d)) || 0) + 1);
    return m;
  };
  const countyF = facet("county", (d) => d.county);
  const catF = facet("category", (d) => d.cat);
  const subF = new Map<string, number>();
  for (const h of termHits) if (applied.category && h.d.cat === applied.category && passes(h.d, "category")) subF.set(h.d.sub, (subF.get(h.d.sub) || 0) + 1);
  const unitF = facet("unit", (d) => d.unit);
  const prices = termHits.filter((h) => passes(h.d, "price")).map((h) => h.d.unitPrice);

  const offset = Math.max(0, input.offset || 0);
  const limit = Math.min(60, Math.max(1, input.limit || 24));
  return {
    items: scored.slice(offset, offset + limit).map((x) => x.d),
    total: scored.length,
    offset,
    loose,
    corrected,
    terms,
    interpreted: {
      county: interpCounty || null,
      category: interp.category || null,
      sub: interp.sub || null,
      minPrice: interp.minPrice ?? null,
      maxPrice: interp.maxPrice ?? null,
      unit: interp.unit || null,
      sort: interp.sort || null,
      nearMe: !!interp.nearMe,
    },
    applied,
    facets: {
      counties: [...countyF].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      categories: [...catF].map(([slug, count]) => ({ slug, name: idx.cats.find((c) => c.slug === slug)?.name || slug, count })).sort((a, b) => b.count - a.count),
      subs: [...subF].filter(([s]) => s).map(([slug, count]) => {
        const c = idx.cats.find((x) => x.slug === applied.category);
        return { slug, name: c?.subcategories.find((s) => s.slug === slug)?.name || slug, count };
      }).sort((a, b) => b.count - a.count),
      units: [...unitF].map(([unit, count]) => ({ unit, count })).sort((a, b) => b.count - a.count),
      price: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
    },
  };
}

// ─── Suggestions ───

export function suggestFor(idx: Index, qRaw: string, userCounty?: string) {
  const q = String(qRaw || "").slice(0, 80);
  const interp = interpretQuery(q, idx.cats);
  const terms = interp.terms.slice();
  if (terms.length > 1 && terms[terms.length - 1].length < 2) terms.pop();
  const strict = strictTerms(idx, terms, true);
  const qn = normText(q);

  // Product phrases ("Tomato seedlings", "Fresh tomatoes"…).
  const completions: (Completion & { s: number })[] = [];
  if (terms.length) {
    for (const c of idx.completions) {
      if (interp.category && c.category !== interp.category) continue;
      let s = 0, ok = true;
      terms.forEach((t, i) => {
        const last = i === terms.length - 1;
        let best = 0;
        for (const alt of termAlternatives(t)) for (const tok of c.toks) best = Math.max(best, tokenMatch(alt, tok, !strict[i], last));
        if (!best) ok = false;
        s += best;
      });
      if (!ok) continue;
      if (normText(c.label).startsWith(qn)) s += 1;
      completions.push({ ...c, s: s + Math.min(1, c.count / 20) });
    }
    completions.sort((a, b) => b.s - a.s || b.count - a.count);
  }

  // Categories and types whose names match.
  const counts = new Map<string, number>();
  for (const d of idx.docs) {
    counts.set(d.cat, (counts.get(d.cat) || 0) + 1);
    counts.set(d.cat + "/" + d.sub, (counts.get(d.cat + "/" + d.sub) || 0) + 1);
  }
  const catHits: { slug: string; sub: string | null; name: string; parent: string | null; icon: string | null; count: number; s: number }[] = [];
  const lastQ = terms.length ? terms : [];
  const catWord = interp.category;
  for (const c of idx.cats) {
    if (c.active === false) continue;
    const nameScore = (name: string) => {
      if (!lastQ.length) return 0;
      const toks = words(name);
      let total = 0;
      for (let k = 0; k < lastQ.length; k++) {
        const t = lastQ[k];
        if (t.length < 3) return 0;
        let b = 0;
        for (const tok of toks) b = Math.max(b, tokenMatch(t, tok, !strict[k], true));
        if (!b) return 0;
        total += b;
      }
      return total;
    };
    const n = counts.get(c.slug) || 0;
    if (n && (catWord === c.slug && !lastQ.length || nameScore(c.name) > 0)) {
      catHits.push({ slug: c.slug, sub: null, name: c.name, parent: null, icon: c.icon || null, count: n, s: 2 });
    }
    for (const sdef of c.subcategories) {
      const sn = counts.get(c.slug + "/" + sdef.slug) || 0;
      if (!sn) continue;
      const s = nameScore(sdef.name);
      if (s > 0 && (!catWord || catWord === c.slug)) catHits.push({ slug: c.slug, sub: sdef.slug, name: sdef.name, parent: c.name, icon: c.icon || null, count: sn, s });
    }
  }
  catHits.sort((a, b) => b.s - a.s || b.count - a.count);

  // A county on its own: "Listings in Kiambu".
  let place: { county: string; count: number } | null = null;
  let county = interp.county;
  // Still typing a county name: "kiamb" → Kiambu.
  if (!county && terms.length === 1 && terms[0].length >= 3) county = COUNTY_KEYS.find((c) => c.key.startsWith(terms[0]))?.name;
  if (county) {
    const n = idx.docs.filter((d) => d.county.toLowerCase() === county!.toLowerCase()).length;
    if (n) place = { county, count: n };
  }

  return { completions, catHits, place, interp };
}

// ─── Popular searches and trending listings (cached) ───

let popularCache: { at: number; data: any } | null = null;
const POPULAR_TTL = 10 * 60_000;

export function invalidatePopular(): void {
  popularCache = null;
}

export async function popularAndTrending(idx: Index) {
  if (popularCache && Date.now() - popularCache.at < POPULAR_TTL) return popularCache.data;

  // Popular searches: what people actually searched for, kept only while
  // the search still finds listings.
  const logged: any[] = await searchLogs.find({ lastAt: { $gte: new Date(Date.now() - 60 * 86_400_000) } })
    .sort({ count: -1, lastAt: -1 }).limit(40).lean().catch(() => []);
  // Signed-in buyers' own recent searches count too.
  const fromUsers: any[] = await users.aggregate([
    { $match: { "recentSearches.0": { $exists: true } } },
    { $project: { s: { $slice: ["$recentSearches", 10] } } },
    { $unwind: "$s" },
    { $group: { _id: { $toLower: "$s" }, text: { $first: "$s" }, n: { $sum: 1 } } },
    { $sort: { n: -1 } },
    { $limit: 40 },
  ]).catch(() => []);
  const tally = new Map<string, { text: string; n: number }>();
  for (const r of logged) tally.set(r.key, { text: r.text, n: (tally.get(r.key)?.n || 0) + r.count });
  for (const r of fromUsers) {
    const key = normText(r._id);
    const cur = tally.get(key);
    tally.set(key, { text: cur?.text || r.text, n: (cur?.n || 0) + r.n });
  }
  const popular: string[] = [];
  for (const [, v] of [...tally].sort((a, b) => b[1].n - a[1].n)) {
    if (popular.length >= 8) break;
    const r = await runSearch(idx, { q: v.text, limit: 1 });
    // Only clean searches: every word spelt as in the listings, none half-typed.
    const clean = r.terms.every((t) => idx.vocab.has(t) || !!SYNONYMS[t]);
    if (r.total > 0 && !r.loose && clean && !popular.some((x) => normText(x) === normText(v.text))) popular.push(v.text.trim());
  }

  // Trending: most ordered and most saved in the last 30 days.
  const since = new Date(Date.now() - 30 * 86_400_000);
  const ids = idx.docs.map((d) => d.id);
  const [ord, fav]: any[][] = await Promise.all([
    orders.aggregate([
      { $match: { listingId: { $in: ids }, createdAt: { $gte: since }, status: { $ne: "cancelled" } } },
      { $group: { _id: "$listingId", n: { $sum: 1 } } },
    ]).catch(() => []),
    users.aggregate([
      { $match: { favoriteListingIds: { $in: ids } } },
      { $unwind: "$favoriteListingIds" },
      { $match: { favoriteListingIds: { $in: ids } } },
      { $group: { _id: "$favoriteListingIds", n: { $sum: 1 } } },
    ]).catch(() => []),
  ]);
  const heat = new Map<number, number>();
  for (const r of ord) heat.set(r._id, (heat.get(r._id) || 0) + r.n * 3);
  for (const r of fav) heat.set(r._id, (heat.get(r._id) || 0) + r.n);
  let trendingKind: "trending" | "new" = "trending";
  let trending = [...heat].sort((a, b) => b[1] - a[1]).map(([id]) => idx.byId.get(id)).filter(Boolean) as IndexDoc[];
  // Not enough activity yet: show the newest listings, and say so.
  if (trending.length < 3) {
    trendingKind = "new";
    trending = [...idx.docs].sort((a, b) => Number(b.hasPhoto) - Number(a.hasPhoto) || b.createdAt - a.createdAt);
  }
  // One per product, so the list isn't six of the same thing.
  const seen = new Set<string>();
  trending = trending.filter((d) => { const k = d.crop.toLowerCase() + d.cat; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);

  const data = { popular, popularFallback: popular.length < 3, trending: trending.map((d) => d.id), trendingKind };
  popularCache = { at: Date.now(), data };
  return data;
}

// Counts a submitted search that found listings, for "Popular searches".
export async function logSearch(text: string): Promise<void> {
  const key = normText(text);
  if (key.length < 2 || key.length > 60) return;
  await searchLogs.updateOne(
    { key },
    { $set: { text: text.trim().slice(0, 60), lastAt: new Date() }, $inc: { count: 1 } },
    { upsert: true },
  ).catch(() => {});
}
