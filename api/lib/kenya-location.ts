// Turns GPS coordinates into a Kenyan county and local area, so a seller
// doesn't have to pick them by hand. Uses OpenStreetMap's free Nominatim
// reverse-geocoding service (called from the server, with our own
// User-Agent as its usage policy asks). Only the county and area name are
// saved; the coordinates themselves are never stored.
export const KENYA_COUNTIES = [
  "Baringo", "Bomet", "Bungoma", "Busia", "Elgeyo-Marakwet", "Embu", "Garissa", "Homa Bay", "Isiolo",
  "Kajiado", "Kakamega", "Kericho", "Kiambu", "Kilifi", "Kirinyaga", "Kisii", "Kisumu", "Kitui", "Kwale",
  "Laikipia", "Lamu", "Machakos", "Makueni", "Mandera", "Marsabit", "Meru", "Migori", "Mombasa",
  "Murang'a", "Nairobi", "Nakuru", "Nandi", "Narok", "Nyamira", "Nyandarua", "Nyeri", "Samburu", "Siaya",
  "Taita-Taveta", "Tana River", "Tharaka-Nithi", "Trans Nzoia", "Turkana", "Uasin Gishu", "Vihiga",
  "Wajir", "West Pokot",
];

const norm = (s: string) =>
  s.toLowerCase().replace(/county|city|sub-?county/g, "").replace(/[^a-z]/g, "");
const BY_NORM = new Map(KENYA_COUNTIES.map((c) => [norm(c), c]));

export function matchCounty(raw?: string | null): string | null {
  if (!raw) return null;
  const n = norm(raw);
  if (BY_NORM.has(n)) return BY_NORM.get(n)!;
  for (const [k, v] of BY_NORM) if (n.includes(k) || (n.length >= 4 && k.includes(n))) return v;
  return null;
}

// Rough bounding box of Kenya, to reject obviously wrong positions.
export function insideKenya(lat: number, lng: number): boolean {
  return lat >= -4.9 && lat <= 5.1 && lng >= 33.8 && lng <= 42.0;
}

const cache = new Map<string, { county: string | null; area: string | null }>();

export async function reverseGeocode(lat: number, lng: number): Promise<{ county: string | null; area: string | null }> {
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`; // ~1 km: nearby users share a lookup
  const hit = cache.get(key);
  if (hit) return hit;
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=14&accept-language=en&lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "ShambaSokoni/1.0 (+https://shambasokoni.com)" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Location lookup failed (${res.status})`);
  const data: any = await res.json();
  const a = data?.address || {};
  // In Kenya, OpenStreetMap usually puts the county in "state"; "county"
  // often holds the sub-county instead. Check both.
  const county = matchCounty(a.state) || matchCounty(a.county) || matchCounty(a.city) || matchCounty(a.state_district);
  const area = [a.suburb, a.village, a.town, a.neighbourhood, a.hamlet, a.city_district, a.municipality]
    .find((x: any) => typeof x === "string" && x.trim() && !matchCounty(x)) ?? null;
  const out = { county, area: area ? String(area).slice(0, 60) : null };
  if (cache.size > 5000) cache.clear();
  cache.set(key, out);
  return out;
}
