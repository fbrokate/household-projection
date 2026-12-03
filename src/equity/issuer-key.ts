/**
 * One issuer identity.
 *
 * The lot's `issuerName`, trimmed and case-folded — *Acme* = *acme* = * Acme *, but *Acme* ≠
 * *Acme Inc* (no fuzzy match). A lot with no issuer has no key: it neither lends a 409A nor
 * borrows one. Read by `payEmployerKeyOf` (the $1,000,000-per- employer pay rule) and by
 * `held-grants.ts` (a 409A covers the issuer's options).
 */
export function issuerKeyOf(issuerName: string | null | undefined): string | null {
  const issuer = issuerName?.trim().toLowerCase();
  return issuer ? `issuer:${issuer}` : null;
}
