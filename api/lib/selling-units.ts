// Shared helpers for how farmers sell: the type of produce ("Green maize"),
// the unit (kg, cob, bunch, crate...) and "N for KES X" pricing.
// The website has its own copy of the suggestions and plurals in site.js.

export const VARIETY_SUGGESTIONS: Record<string, string[]> = {
  maize: ["Green maize", "Dry maize", "Maize flour"],
  beans: ["Dry beans", "Fresh beans", "Rosecoco", "Nyayo", "Mwitemania"],
  banana: ["Ripe bananas", "Green bananas (matoke)", "Cooking bananas"],
  potato: ["Shangi", "Dutch Robjin", "Markies", "Kenya Mpya"],
  tomato: ["Anna F1", "Kilele F1", "Rio Grande", "Cherry tomatoes"],
  avocado: ["Hass", "Fuerte", "Local (kienyeji)"],
  onion: ["Red onion", "White onion", "Spring onion"],
  mango: ["Apple mango", "Ngowe", "Kent", "Tommy Atkins"],
  cabbage: ["Gloria F1", "Copenhagen", "Red cabbage"],
  "sukuma wiki": ["Collard greens", "Kale"],
  sukuma: ["Collard greens", "Kale"],
  "sweet potato": ["Orange-fleshed", "White-fleshed"],
  coffee: ["Cherry", "Parchment", "Mbuni"],
  pineapple: ["Smooth Cayenne", "MD2"],
  "french beans": ["Fine", "Extra fine"],
};

export function varietiesFor(cropName: string): string[] {
  const k = cropName.toLowerCase().trim();
  return VARIETY_SUGGESTIONS[k] || VARIETY_SUGGESTIONS[k.replace(/(es|s)$/, "")] || [];
}

const PLURALS: Record<string, string> = {
  kg: "kg", piece: "pieces", cob: "cobs", bunch: "bunches", head: "heads", crate: "crates",
  "90 kg bag": "90 kg bags", "50 kg bag": "50 kg bags", bag: "bags", debe: "debes", tray: "trays", dozen: "dozens",
};
export function unitName(unit: string, n: number): string {
  if (n === 1) return unit;
  return PLURALS[unit] || (unit.endsWith("s") ? unit : unit + "s");
}
export function qtyText(n: number, unit: string): string {
  return `${n.toLocaleString()} ${unitName(unit, n)}`;
}
// What a price is for: "kg", "crate", "3 cobs".
export function priceForText(unit: string, packSize = 1): string {
  return packSize > 1 ? `${packSize} ${unitName(unit, packSize)}` : unit;
}
// "Maize" + "Green maize" -> "Green maize"; "Beans" + "Rosecoco" -> "Beans (Rosecoco)".
export function displayName(cropName: string, variety?: string | null): string {
  if (!variety) return cropName;
  const c = cropName.toLowerCase().replace(/(es|s)$/, "");
  return variety.toLowerCase().includes(c) ? variety : `${cropName} (${variety})`;
}

// Reads the unit from a farmer's message, e.g. "200 cobs", "20 gunia", "5 crates".
export function unitIn(s: string): string {
  const t = s.toLowerCase();
  if (/50\s*kg/.test(t)) return "50 kg bag";
  if (/90\s*kg|gunia|sack|\bbags?\b/.test(t)) return "90 kg bag";
  if (/crate|kreti/.test(t)) return "crate";
  if (/bunch|bunches|mkungu|mikungu/.test(t)) return "bunch";
  if (/\bcobs?\b|maganda|mahindi mabichi/.test(t)) return "cob";
  if (/\bheads?\b/.test(t)) return "head";
  if (/debe|tin/.test(t)) return "debe";
  if (/tray/.test(t)) return "tray";
  if (/dozen|dazeni/.test(t)) return "dozen";
  if (/piece|pcs|\bpc\b|pieces|vipande|kipande/.test(t)) return "piece";
  return "kg";
}

const WORD_NUMBERS: Record<string, number> = {
  moja: 1, mbili: 2, tatu: 3, nne: 4, tano: 5, sita: 6, saba: 7, nane: 8, tisa: 9, kumi: 10,
  ishirini: 20, thelathini: 30, arobaini: 40, hamsini: 50, sitini: 60, sabini: 70, themanini: 80, tisini: 90, mia: 100,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
};
// The number in one side of "A for B": digits first, else a number word.
function sideNumber(side: string): number {
  const d = side.match(/\d+/);
  if (d) return parseInt(d[0], 10);
  for (const w of side.split(/\s+/)) if (WORD_NUMBERS[w]) return WORD_NUMBERS[w];
  return 0;
}

// Reads a price message. Plain "50" = KES 50 per unit. "3 for 50",
// "tatu kwa 50" or "3 @ 50" = KES 50 for 3 units. If the money is marked
// ("50 bob for 3", "KES 50 for 3", "sh 50 kwa 3"), that number is the price.
export function parsePrice(msg: string): { price: number; packSize: number } | null {
  const t = msg.toLowerCase().replace(/,/g, "").trim();
  const money = /\b(ksh|kes|sh|shs|bob|shilingi)\b|\/=/;
  const parts = t.split(/\s*(?:\bfor\b|\bkwa\b|@|\bat\b)\s*/);
  if (parts.length === 2) {
    const a = sideNumber(parts[0]), b = sideNumber(parts[1]);
    if (a && b) {
      // Whichever side is marked as money is the price; otherwise "A for B" = A items for KES B.
      if (money.test(parts[0]) && !money.test(parts[1])) return { price: a, packSize: b };
      return { price: b, packSize: a };
    }
  }
  const n = sideNumber(t);
  return n ? { price: n, packSize: 1 } : null;
}
