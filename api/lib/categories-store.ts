// Loads listing categories from the database (with a short in-memory cache),
// seeds the defaults, and files old listings under a category.
import { listingCategories, listings } from "@db/schema";
import { DEFAULT_CATEGORIES, CATALOGUE_VERSION, produceSubFor, type CategoryDef } from "./listing-categories";

let cache: { at: number; rows: CategoryDef[] } | null = null;
const TTL = 60_000;

export function invalidateCategoryCache(): void {
  cache = null;
}

// All categories, sorted; inactive ones only when asked (admin).
export async function getCategories(includeInactive = false): Promise<CategoryDef[]> {
  if (!cache || Date.now() - cache.at > TTL) {
    let rows: CategoryDef[] = [];
    try {
      const docs: any[] = await listingCategories.find({}).sort({ order: 1, name: 1 }).lean();
      rows = docs.map((d) => ({ ...d.def, slug: d.slug, name: d.name, order: d.order, active: d.active !== false }));
    } catch {
      rows = [];
    }
    // No database yet (or empty): work from the built-in defaults.
    if (!rows.length) rows = DEFAULT_CATEGORIES.map((c) => ({ ...c, active: true }));
    cache = { at: Date.now(), rows };
  }
  return includeInactive ? cache.rows : cache.rows.filter((c) => c.active !== false);
}

export async function getCategory(slug: string | null | undefined): Promise<CategoryDef | null> {
  if (!slug) return null;
  return (await getCategories(true)).find((c) => c.slug === slug) || null;
}

// Adds any default category that isn't in the database yet. Never
// overwrites a category that's already there, so admin edits are kept.
export async function seedListingCategories(): Promise<void> {
  const have = new Set((await listingCategories.find({}, { slug: 1 }).lean()).map((d: any) => d.slug));
  const missing = DEFAULT_CATEGORIES.filter((c) => !have.has(c.slug));
  if (!missing.length) return;
  await listingCategories.insertMany(
    missing.map((c) => ({ slug: c.slug, name: c.name, def: c, order: c.order ?? 99, active: true, catalogueVersion: CATALOGUE_VERSION })),
  );
  invalidateCategoryCache();
  console.log(`✅ Seeded ${missing.length} listing categor${missing.length === 1 ? "y" : "ies"}`);
}

// New built-in products (e.g. more seedling plants) are added to the
// categories already in the database, once per CATALOGUE_VERSION. Only
// adds products to existing subcategories; nothing an admin set is
// removed or renamed, and a product an admin removes later stays removed.
export async function mergeCatalogueAdditions(): Promise<void> {
  const docs: any[] = await listingCategories.find({ $or: [{ catalogueVersion: { $exists: false } }, { catalogueVersion: { $lt: CATALOGUE_VERSION } }] }).lean();
  let changed = 0;
  for (const doc of docs) {
    const d = DEFAULT_CATEGORIES.find((c) => c.slug === doc.slug);
    const def = doc.def || {};
    let added = 0;
    if (d && Array.isArray(def.subcategories)) {
      for (const sub of def.subcategories) {
        const ds = d.subcategories.find((s) => s.slug === sub.slug);
        if (!ds?.products?.length) continue;
        const have = new Set((sub.products || []).map((p: string) => p.toLowerCase()));
        const extra = ds.products.filter((p) => !have.has(p.toLowerCase()));
        if (extra.length) { sub.products = [...(sub.products || []), ...extra]; added += extra.length; }
      }
    }
    await listingCategories.updateOne(
      { _id: doc._id },
      { $set: { ...(added ? { def } : {}), catalogueVersion: CATALOGUE_VERSION } },
    );
    if (added) changed++;
  }
  if (changed) {
    invalidateCategoryCache();
    console.log(`✅ Added new built-in products to ${changed} listing categor${changed === 1 ? "y" : "ies"}`);
  }
}

// Listings posted before categories existed are all farm produce: file
// them under "produce" and the matching subcategory. Only touches
// listings with no category, so it's safe to run on every start.
export async function backfillListingCategories(): Promise<void> {
  const rows: any[] = await listings.find({ categorySlug: { $exists: false } }, { id: 1, cropName: 1 }).lean();
  if (!rows.length) return;
  const bySub = new Map<string, number[]>();
  for (const r of rows) {
    const sub = produceSubFor(r.cropName);
    if (!bySub.has(sub)) bySub.set(sub, []);
    bySub.get(sub)!.push(r.id);
  }
  for (const [sub, ids] of bySub) {
    await listings.updateMany(
      { id: { $in: ids }, categorySlug: { $exists: false } },
      { $set: { categorySlug: "produce", subcategorySlug: sub } },
    );
  }
  console.log(`✅ Filed ${rows.length} older listing(s) under Farm Produce`);
}
