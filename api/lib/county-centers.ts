// Main town of each Kenyan county, for rough "how far" maths on the server.
// Same table as public/near-me.js.
const C: Record<string, [number, number]> = {
  baringo: [0.49, 35.74], bomet: [-0.78, 35.34], bungoma: [0.56, 34.56], busia: [0.46, 34.11],
  elgeyomarakwet: [0.67, 35.51], embu: [-0.54, 37.45], garissa: [-0.45, 39.65], homabay: [-0.53, 34.46],
  isiolo: [0.35, 37.58], kajiado: [-1.85, 36.78], kakamega: [0.28, 34.75], kericho: [-0.37, 35.28],
  kiambu: [-1.17, 36.83], kilifi: [-3.63, 39.85], kirinyaga: [-0.5, 37.28], kisii: [-0.68, 34.77],
  kisumu: [-0.09, 34.77], kitui: [-1.37, 38.01], kwale: [-4.17, 39.45], laikipia: [0.02, 37.07],
  lamu: [-2.27, 40.9], machakos: [-1.52, 37.26], makueni: [-1.78, 37.63], mandera: [3.94, 41.86],
  marsabit: [2.33, 37.99], meru: [0.05, 37.65], migori: [-1.06, 34.47], mombasa: [-4.04, 39.67],
  muranga: [-0.72, 37.15], nairobi: [-1.29, 36.82], nakuru: [-0.3, 36.07], nandi: [0.2, 35.1],
  narok: [-1.08, 35.87], nyamira: [-0.57, 34.94], nyandarua: [-0.27, 36.38], nyeri: [-0.42, 36.95],
  samburu: [1.1, 36.7], siaya: [0.06, 34.29], taitataveta: [-3.4, 38.56], tanariver: [-1.5, 40.03],
  tharakanithi: [-0.33, 37.65], transnzoia: [1.02, 35.0], turkana: [3.12, 35.6], uasingishu: [0.51, 35.27],
  vihiga: [0.08, 34.72], wajir: [1.75, 40.06], westpokot: [1.24, 35.11],
};

const key = (s: string) => s.toLowerCase().replace(/county/g, "").replace(/[^a-z]/g, "");

export function countyPoint(name?: string | null): { lat: number; lng: number } | null {
  if (!name) return null;
  const k = key(name);
  if (!k) return null;
  const hit = C[k] ?? Object.entries(C).find(([c]) => k.includes(c))?.[1];
  return hit ? { lat: hit[0], lng: hit[1] } : null;
}

export function sameCounty(a?: string | null, b?: string | null): boolean {
  return !!a && !!b && key(a) === key(b);
}

export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}
