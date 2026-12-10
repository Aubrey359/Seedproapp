import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, publicQuery, authedQuery } from "./middleware";
import { farmerPosts, listings, users, nextSeq, postViews } from "@db/schema";
import { checkRateLimit } from "./lib/rate-limit";
import { clientIp } from "./lib/payment-guard";
import { sendPush } from "./lib/push";

// Same reasoning as the OTP resend cooldown elsewhere — not abuse-proofing
// against a hostile actor, just stopping an accidental double-tap or a
// careless flood from filling the feed.
const POST_COOLDOWN_MS = 30 * 1000;
const FEED_LIMIT = 50;

export const farmerPostsRouter = createRouter({
  // Public "Farmer Updates" feed — visible to every consumer, not just
  // signed-in farmers, same as the rest of Farmer Next Door.
  list: publicQuery.query(async () => {
    const rows = await farmerPosts.find({}).sort({ createdAt: -1 }).limit(FEED_LIMIT).lean();
    if (!rows.length) return [];

    const farmerIds = [...new Set(rows.map((r: any) => r.farmerId))];
    const listingIds = [...new Set(rows.map((r: any) => r.listingId).filter((id: any) => id != null))];
    const [farmerRows, listingRows] = await Promise.all([
      users.find({ id: { $in: farmerIds } }).lean(),
      listingIds.length ? listings.find({ id: { $in: listingIds } }).lean() : Promise.resolve([]),
    ]);
    const farmerMap = new Map(farmerRows.map((f: any) => [f.id, f]));
    const listingMap = new Map(listingRows.map((l: any) => [l.id, l]));

    return rows.map((r: any) => {
      const farmer: any = farmerMap.get(r.farmerId);
      const listing: any = r.listingId ? listingMap.get(r.listingId) : null;
      return {
        id: r.id,
        content: r.content,
        imageUrl: r.imageUrl ?? null,
        updateType: r.updateType,
        viewCount: r.viewCount ?? 0,
        createdAt: r.createdAt,
        farmerId: r.farmerId,
        farmerName: farmer?.name ?? "Farmer",
        farmerAvatar: farmer?.avatar ?? null,
        farmerVerified: !!farmer?.verified,
        // cropName falls back to the snapshot taken at post time so the
        // feed still reads sensibly if the listing was since removed.
        cropName: listing?.cropName ?? r.cropName ?? null,
        listing: listing
          ? {
              id: listing.id,
              quantity: listing.quantity,
              quantityUnit: listing.quantityUnit,
              expectedPrice: listing.expectedPrice,
              currency: listing.currency,
              status: listing.status,
            }
          : null,
      };
    });
  }),

  // "Seen by N people": the feed reports which posts were on screen. Each
  // viewer counts once per post, and authors don't count for their own.
  markSeen: publicQuery
    .input(
      z.object({
        ids: z.array(z.number().int().positive()).min(1).max(50),
        deviceId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const viewerKey = ctx.user ? `u:${ctx.user.id}` : input.deviceId ? `d:${input.deviceId}` : null;
      if (!viewerKey) return { counted: 0 };
      // Generous for real reading, but stops a script inflating counts.
      if (!checkRateLimit(`postseen:${clientIp(ctx.req)}`, 120, 60 * 60 * 1000)) return { counted: 0 };
      const posts: any[] = await farmerPosts.find({ id: { $in: [...new Set(input.ids)] } }, { id: 1, farmerId: 1 }).lean();
      let counted = 0;
      for (const p of posts) {
        if (ctx.user && p.farmerId === ctx.user.id) continue;
        const r: any = await postViews.updateOne(
          { postId: p.id, viewerKey },
          { $setOnInsert: { postId: p.id, viewerKey } },
          { upsert: true },
        );
        if (r.upsertedCount) {
          await farmerPosts.updateOne({ id: p.id }, { $inc: { viewCount: 1 } });
          counted++;
        }
      }
      return { counted };
    }),

  // "Anything new?" — for the unread count on the Farmer Updates button.
  // Cheap on purpose (no photos, no joins but one name) because every open
  // page asks about once a minute. Your own posts don't count as new.
  newSince: publicQuery
    .input(z.object({ after: z.string().datetime() }))
    .query(async ({ ctx, input }) => {
      const filter: any = { createdAt: { $gt: new Date(input.after) } };
      if (ctx.user) filter.farmerId = { $ne: ctx.user.id };
      const rows: any[] = await farmerPosts
        .find(filter, { id: 1, farmerId: 1, content: 1, createdAt: 1 })
        .sort({ createdAt: -1 })
        .limit(FEED_LIMIT)
        .lean();
      if (!rows.length) return { count: 0, newestAt: null, latest: null };
      const f: any = await users.findOne({ id: rows[0].farmerId }, { name: 1 }).lean();
      return {
        count: rows.length,
        newestAt: rows[0].createdAt,
        latest: { id: rows[0].id, farmerName: f?.name ?? "A farmer", snippet: String(rows[0].content || "").slice(0, 80) },
      };
    }),

  create: authedQuery
    .input(
      z.object({
        content: z.string().min(1).max(500),
        imageUrl: z.string().max(500_000).optional(),
        listingId: z.number().optional(),
        action: z.enum(["none", "restocked", "sold_out"]).default("none"),
        newQuantity: z.number().positive().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const lastPost: any = await farmerPosts
        .findOne({ farmerId: ctx.user.id })
        .sort({ createdAt: -1 })
        .lean();
      if (lastPost && Date.now() - new Date(lastPost.createdAt).getTime() < POST_COOLDOWN_MS) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Please wait a moment before posting again" });
      }

      let cropName: string | undefined;
      if (input.listingId != null) {
        const listing: any = await listings.findOne({ id: input.listingId }).lean();
        if (!listing) throw new TRPCError({ code: "BAD_REQUEST", message: "That listing no longer exists" });
        if (listing.farmerId !== ctx.user.id) {
          throw new TRPCError({ code: "FORBIDDEN", message: "You can only update your own listings" });
        }
        cropName = listing.cropName;

        if (input.action === "sold_out") {
          await listings.updateOne({ id: input.listingId }, { $set: { status: "sold" } });
        } else if (input.action === "restocked") {
          if (input.newQuantity == null) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Enter the new quantity available" });
          }
          await listings.updateOne(
            { id: input.listingId },
            // A listing still waiting for review (or rejected) stays that way.
            { $set: { quantity: input.newQuantity, status: listing.status === "pending" || listing.status === "rejected" ? listing.status : "active" } },
          );
        }
      }

      const id = await nextSeq("farmer_posts");
      await farmerPosts.create({
        id,
        farmerId: ctx.user.id,
        content: input.content,
        imageUrl: input.imageUrl ?? null,
        listingId: input.listingId ?? null,
        cropName: cropName ?? null,
        updateType: input.action === "none" ? "note" : input.action,
      });

      // Phone notification to everyone who turned them on (not the author).
      // Fire-and-forget: posting shouldn't wait on push services.
      sendPush(
        { feed: true, userId: { $ne: ctx.user.id } },
        {
          title: `${ctx.user.name || "A farmer"} posted an update`,
          body: input.content,
          url: "/?open=updates",
          tag: "farmer-updates",
        },
      ).catch(() => {});

      return { id };
    }),
});
