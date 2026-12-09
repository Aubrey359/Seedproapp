import { TRPCError } from "@trpc/server";
import { users } from "@db/schema";

// Bump this when the Seller Terms (terms.html#sellers) change materially:
// every seller is then asked to agree again before their next listing.
export const SELLER_TERMS_VERSION = "2026-12-09";

export function hasAcceptedSellerTerms(user: any): boolean {
  return !!user && user.sellerTermsVersion === SELLER_TERMS_VERSION;
}

export async function recordSellerTermsAcceptance(userId: number): Promise<void> {
  await users.updateOne(
    { id: userId },
    { $set: { sellerTermsAcceptedAt: new Date(), sellerTermsVersion: SELLER_TERMS_VERSION } },
  );
}

// A seller must have agreed to the current Seller Terms before listing or
// asking for verification. `accept` is the ticked checkbox from the form.
export async function requireSellerTerms(user: any, accept?: boolean): Promise<void> {
  if (hasAcceptedSellerTerms(user)) return;
  if (!accept) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Please read and agree to the Seller Terms to continue." });
  }
  await recordSellerTermsAcceptance(user.id);
}
