/** Which tax bucket an income source's money lands in — ONE MAP. */

import type { TaxableIncome } from "../tax/tax-engine.js";

/**
 * `IncomeSourceType` → the `TaxableIncome` field the money is taxed in.
 *
 * An unlisted type falls to `otherIncome`, which is ordinary income with no FICA and no SE
 * tax. That default is deliberate and it is the conservative one: inventing a payroll
 * classification for a type nobody mapped would charge a household 15.3% it may not owe.
 */
export const INCOME_TYPE_MAP: Readonly<Record<string, keyof TaxableIncome>> = {
  W2_SALARY: "w2Wages",
  W2_HOURLY: "w2Wages",
  SELF_EMPLOYMENT: "selfEmploymentIncome",
  SIDE_BUSINESS: "selfEmploymentIncome",
  FREELANCE: "selfEmploymentIncome",
  RENTAL: "rentalIncome",
  INVESTMENT: "investmentIncome",
  DIVIDEND: "investmentIncome",
  INTEREST: "investmentIncome",
  PENSION: "pensionIncome",
  ANNUITY: "pensionIncome",
  SOCIAL_SECURITY: "socialSecurityBenefits",
};

/** The `TaxableIncome` field a source type's money is taxed in. */
export function taxBucketForIncomeType(sourceType: string | null): keyof TaxableIncome {
  if (sourceType == null) {
    // The legacy single-source arm of `earnedIncomeForYear` carries no type and IS W-2 wages
    // by definition — see its own comment. Not a fallback.
    return "w2Wages";
  }
  return INCOME_TYPE_MAP[sourceType] ?? "otherIncome";
}

/** Add `amount` to the bucket `sourceType` belongs in. Mutates `taxIncome`. */
export function classifyIncome(
  sourceType: string | null,
  amount: number,
  taxIncome: TaxableIncome,
): void {
  const key = taxBucketForIncomeType(sourceType);
  (taxIncome[key] as number) += amount;
}

/**
 * The payroll split of one earner's earned income — the two quantities the per-earner FICA /
 * SE arithmetic needs (`TaxableIncome.earners`).
 *
 * `otherEarnedIncome` is everything else the entries carried (rental, pension, a type nobody
 * mapped). It is reported so a caller can see that a total does not foot to wages + SE, and it
 * is NEVER folded into either of those two.
 */
export interface EarnedPayrollSplit {
  readonly w2Wages: number;
  readonly selfEmploymentIncome: number;
  readonly otherEarnedIncome: number;
  readonly total: number;
}

/**
 * Split a member's earned-income entries (the return of `earnedIncomeForYear`) into the
 * payroll buckets.
 *
 * `wageBasis` Is not applied here.
 */
export function splitEarnedPayroll(
  entries: readonly { readonly sourceType: string | null; readonly amount: number }[],
): EarnedPayrollSplit {
  let w2Wages = 0;
  let selfEmploymentIncome = 0;
  let otherEarnedIncome = 0;

  for (const entry of entries) {
    const bucket = taxBucketForIncomeType(entry.sourceType);
    if (bucket === "w2Wages") w2Wages += entry.amount;
    else if (bucket === "selfEmploymentIncome") selfEmploymentIncome += entry.amount;
    else otherEarnedIncome += entry.amount;
  }

  return {
    w2Wages,
    selfEmploymentIncome,
    otherEarnedIncome,
    total: w2Wages + selfEmploymentIncome + otherEarnedIncome,
  };
}
