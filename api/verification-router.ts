import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, authedQuery } from "./middleware";
import { verificationRequests, nextSeq } from "@db/schema";
import { checkRateLimit } from "./lib/rate-limit";
import { normalizeKenyanPhone, isKenyanMobile } from "./lib/identity";
import { requireSellerTerms } from "./lib/seller-terms";

// Sellers ask to be verified from My Account; the team reviews the request
// in the admin panel (Verification). Approving marks the farmer verified
// and publishes any listings they had waiting for review.
export const verificationRouter = createRouter({
  myStatus: authedQuery.query(async ({ ctx }) => {
    if (ctx.user.verified) return { state: "verified" as const };
    const last: any = await verificationRequests.findOne({ userId: ctx.user.id }).sort({ id: -1 }).lean();
    if (!last) return { state: "none" as const };
    return {
      state: last.status as "pending" | "approved" | "rejected",
      submittedAt: last.createdAt,
      adminNote: last.status === "rejected" ? last.adminNote ?? null : null,
    };
  }),

  submit: authedQuery
    .input(z.object({
      fullName: z.string().trim().min(3, "Enter your full name as on your ID").max(80),
      county: z.string().trim().min(2, "Choose your county").max(40),
      area: z.string().trim().max(80).optional(),
      idNumber: z.string().trim().regex(/^\d{6,10}$/, "Enter your ID number (digits only)"),
      farmPhoto: z.string().refine((s) => s.startsWith("data:image/") && s.length <= 600_000, {
        message: "Add a photo of your farm or produce (under ~450KB)",
      }),
      farmDescription: z.string().trim().max(400).optional(),
      referenceName: z.string().trim().min(3, "Enter the name of someone who can vouch for you").max(80),
      referenceRole: z.string().trim().min(2, "Say who they are, e.g. chief or co-op chairperson").max(60),
      referencePhone: z.string().trim().min(9, "Enter your reference's phone number"),
      acceptSellerTerms: z.boolean().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.verified) return { state: "verified" as const };
      if (!checkRateLimit(`verify:${ctx.user.id}`, 3, 24 * 60 * 60 * 1000)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "You've sent several requests today. Please wait for our team to review them." });
      }
      await requireSellerTerms(ctx.user, input.acceptSellerTerms);
      const pending = await verificationRequests.findOne({ userId: ctx.user.id, status: "pending" }).lean();
      if (pending) throw new TRPCError({ code: "BAD_REQUEST", message: "Your request is already waiting for review." });
      const refPhone = normalizeKenyanPhone(input.referencePhone);
      if (!isKenyanMobile(refPhone)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid Kenyan mobile number for your reference" });
      }
      const id = await nextSeq("verification_requests");
      await verificationRequests.create({
        id,
        userId: ctx.user.id,
        fullName: input.fullName,
        county: input.county,
        area: input.area || undefined,
        idLast4: input.idNumber.slice(-4), // never store the full ID number
        farmPhoto: input.farmPhoto,
        farmDescription: input.farmDescription || undefined,
        referenceName: input.referenceName,
        referenceRole: input.referenceRole,
        referencePhone: refPhone,
        status: "pending",
      });
      return { state: "pending" as const };
    }),
});
