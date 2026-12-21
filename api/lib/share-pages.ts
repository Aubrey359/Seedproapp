import type { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import fs from "fs";
import path from "path";
import { listings, users, businesses } from "@db/schema";
import { decodeImageDataUrl } from "./avatar";
import { displayName, priceForText } from "./selling-units";
import { connectDb } from "./db";

type App = Hono<{ Bindings: HttpBindings }>;
const SITE = "https://shambasokoni.com";

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

let indexCache: { html: string; at: number } | null = null;
function indexHtml(): string | null {
  if (indexCache && Date.now() - indexCache.at < 60_000) return indexCache.html;
  for (const p of [path.resolve(process.cwd(), "dist/public/index.html"), path.resolve(process.cwd(), "index.html")]) {
    try { const html = fs.readFileSync(p, "utf-8"); indexCache = { html, at: Date.now() }; return html; } catch { /* next */ }
  }
  return null;
}

function setMeta(html: string, attr: "name" | "property", key: string, value: string): string {
  const re = new RegExp(`<meta ${attr}="${key}" content="[^"]*"\\s*/?>`);
  const tag = `<meta ${attr}="${key}" content="${esc(value)}" />`;
  return re.test(html) ? html.replace(re, tag) : html.replace("</head>", `  ${tag}\n</head>`);
}

export function registerSharePages(app: App) {
  // Listing photos as real, cacheable images.
  app.get("/api/listing-photo/:id/:n", async (c) => {
    const id = Number(c.req.param("id")), n = Number(c.req.param("n"));
    if (!Number.isInteger(id) || !Number.isInteger(n) || n < 0 || n > 3) return c.body(null, 404);
    await connectDb();
    const l: any = await listings.findOne({ id, status: { $ne: "removed" } }, { images: 1 }).lean();
    const src = l?.images?.[n];
    if (!src) return c.body(null, 404);
    if (!src.startsWith("data:")) return c.redirect(src, 302);
    const img = decodeImageDataUrl(src);
    if (!img) return c.body(null, 404);
    const versioned = !!c.req.query("v");
    return c.body(img.bytes, 200, {
      "Content-Type": img.type,
      "Cache-Control": versioned ? "public, max-age=31536000, immutable" : "public, max-age=3600",
    });
  });

  // A page per listing: the normal site, but with the listing's own title,
  // description and photo for Google and for WhatsApp/Facebook link
  // previews. The site then opens the listing itself.
  app.get("/l/:id", async (c) => {
    const id = Number(String(c.req.param("id")).replace(/[^0-9].*$/, ""));
    const base = indexHtml();
    if (!base) return c.redirect("/", 302);
    if (!Number.isInteger(id) || id < 1) return c.redirect("/", 302);
    await connectDb();
    const l: any = await listings.findOne({ id, status: { $in: ["active", "sold", "reserved"] } }).lean();
    if (!l) return c.html(base.replace("</head>", `<meta name="robots" content="noindex" />\n</head>`), 404);
    const [f, biz]: any[] = await Promise.all([
      users.findOne({ id: l.farmerId }, { name: 1, verified: 1 }).lean(),
      businesses.findOne({ ownerId: l.farmerId }, { name: 1 }).lean(),
    ]);
    const name = l.title || displayName(l.cropName || "Farm produce", l.variety);
    const per = priceForText(l.quantityUnit || "kg", l.packSize || 1);
    const price = `KSh ${Number(l.expectedPrice || 0).toLocaleString()} ${(l.packSize || 1) > 1 ? "for" : "per"} ${per}`;
    const place = [l.ward, l.location].filter(Boolean).join(", ") || "Kenya";
    const seller = biz?.name || f?.name || "a Kenyan farmer";
    const title = `${name} – ${price} in ${place} | Shamba Sokoni`;
    const desc = `${name} for ${price} in ${place}, sold by ${seller}${f?.verified ? " (verified seller)" : ""}. ` +
      (l.description ? String(l.description).replace(/\s+/g, " ").slice(0, 140) : "Buy direct from the farmer on Shamba Sokoni with safe M-Pesa payment.");
    const v = new Date(l.updatedAt || l.createdAt || 0).getTime();
    const image = l.images?.length ? `${SITE}/api/listing-photo/${l.id}/0?v=${v}` : `${SITE}/og-banner.jpg`;
    const url = `${SITE}/l/${l.id}`;

    let html = base.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
    html = setMeta(html, "name", "description", desc);
    html = setMeta(html, "property", "og:type", "product");
    html = setMeta(html, "property", "og:title", title);
    html = setMeta(html, "property", "og:description", desc);
    html = setMeta(html, "property", "og:url", url);
    html = setMeta(html, "property", "og:image", image);
    html = setMeta(html, "property", "og:image:alt", name);
    html = setMeta(html, "name", "twitter:image", image);
    html = html.replace(/<meta property="og:image:(width|height)" content="[^"]*"\s*\/?>\n?/g, "");
    const ld = {
      "@context": "https://schema.org",
      "@type": "Product",
      name,
      image: [image],
      description: desc,
      offers: {
        "@type": "Offer",
        price: Number(l.expectedPrice || 0),
        priceCurrency: "KES",
        availability: l.status === "active" ? "https://schema.org/InStock" : "https://schema.org/SoldOut",
        url,
        seller: { "@type": "Organization", name: seller },
        areaServed: place,
      },
    };
    const head =
      `<link rel="canonical" href="${url}" />\n` +
      `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>\n` +
      `<script>window.SS_OPEN_LISTING=${l.id};</script>\n`;
    html = html.replace("</head>", head + "</head>");
    return c.html(html, 200, { "Cache-Control": "public, max-age=300" });
  });

  // Every live listing, for Google.
  app.get("/sitemap.xml", async (c) => {
    await connectDb();
    const rows: any[] = await listings.find({ status: "active" }, { id: 1, updatedAt: 1 }).sort({ updatedAt: -1 }).limit(5000).lean();
    const pages = ["/"];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      pages.map((p) => `  <url><loc>${SITE}${p === "/" ? "/" : p}</loc><changefreq>daily</changefreq></url>`).join("\n") + "\n" +
      rows.map((r) => `  <url><loc>${SITE}/l/${r.id}</loc>${r.updatedAt ? `<lastmod>${new Date(r.updatedAt).toISOString().slice(0, 10)}</lastmod>` : ""}</url>`).join("\n") +
      `\n</urlset>\n`;
    return c.body(xml, 200, { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" });
  });
}
