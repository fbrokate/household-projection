import type { AssetAllocation } from "../types/asset-allocation.js";
import type { ProjectionAssumptions } from "./projection-engine.js";

/**
 * Where a `ProjectionSnapshot.assetAllocation` came from.
 *
 * - `HOLDINGS` — derived from the household's own securities, position by
 *   position, through `queryHoldingsAllocation`. A fact about them.
 * - `ASSUMED`  — nobody told us. `ASSUMED_ASSET_ALLOCATION` is standing in
 *   so the arithmetic can run, and every consumer is obliged to say so.
 *
 * There is deliberately no third value for "no investable accounts at all". A household that
 * owns nothing has not told us less than one that owns something unclassifiable — in both
 * cases we do not know the mix, and the honest report is identical.
 */
export type AssetAllocationBasis = "HOLDINGS" | "ASSUMED";

/**
 * The allocation used when a household's own is unknown.
 *
 * Source: the 60/40 balanced portfolio — the standard reference mix for a diversified investor
 * and the benchmark the whole industry quotes against. It is a defensible *benchmark*; it is
 * not a claim about anybody. That distinction is carried by `AssetAllocationBasis`, not by
 * this constant.
 *
 * Do not "improve" this into a glidepath or an age-based default.
 */
export const ASSUMED_ASSET_ALLOCATION: Readonly<AssetAllocation> = Object.freeze({
  equities: 0.6,
  fixedIncome: 0.4,
  realEstate: 0,
  cash: 0,
  other: 0,
});

/**
 * How the `equities` bucket is split across the four equity return assumptions.
 *
 * Registered as a `stated` assumption (`equity_sub_allocation`), not derived, and the register
 * entry says why in the same words as this comment.
 *
 * Source: it approximates a global market-cap-weighted equity portfolio — 60% US / 40% ex-US,
 * with emerging markets a slice of the ex-US half. That is the shape of MSCI ACWI, and it is
 * the shape every broad target-date fund lands near.
 */
export const EQUITY_SUB_WEIGHTS = Object.freeze({
  usLargeCap: 0.5,
  usSmallCap: 0.1,
  intlDeveloped: 0.25,
  emergingMarkets: 0.15,
});

/**
 * How the `realEstate` bucket splits across the two real-estate assumptions.
 *
 * Source: an even split between directly-held property and listed REITs, because the bucket
 * genuinely mixes both and nothing in the classifier tells them apart — `VNQ` and a rental
 * duplex both land in `realEstate`. Registered with `equity_sub_allocation` as the same class
 * of stated split.
 */
export const REAL_ESTATE_SUB_WEIGHTS = Object.freeze({
  direct: 0.5,
  listedReits: 0.5,
});

/**
 * How the `other` bucket is priced: half at the equity blend, half at bonds.
 *
 * `other` is the classifier's explicit *we could not tell* bucket (crypto, derivatives,
 * unrecognised securities). Pricing it at a balanced blend is a deliberately unopinionated
 * choice for holdings we have failed to identify — it neither flatters nor punishes the
 * household for our own classifier's gap.
 */
export const OTHER_BLEND_WEIGHTS = Object.freeze({
  equities: 0.5,
  fixedIncome: 0.5,
});

/**
 * The eight asset classes the growth model actually prices, in a fixed order.
 *
 * These are exactly the eight `return*` fields of `ProjectionAssumptions` — the five
 * allocation buckets are a *user-facing* grouping, and every one of them decomposes into some
 * of these.
 */
export const ASSET_CLASS_KEYS = [
  "returnUsLargeCap",
  "returnUsSmallCap",
  "returnIntlDeveloped",
  "returnEmergingMarkets",
  "returnUsAggregateBonds",
  "returnRealEstate",
  "returnListedReits",
  "returnCash",
] as const;

/** One of the eight priced classes. Also a key of `ProjectionAssumptions`. */
export type AssetClassKey = (typeof ASSET_CLASS_KEYS)[number];

/** A weight per priced class. Sums to the same total as the allocation it came from. */
export type AssetClassWeights = Readonly<Record<AssetClassKey, number>>;

/**
 * The one expansion — five user-facing buckets into the eight priced classes.
 *
 * Why this function exists rather than two parallel blends.
 */
export function expandAllocation(allocation: AssetAllocation): AssetClassWeights {
  const eq = allocation.equities + allocation.other * OTHER_BLEND_WEIGHTS.equities;
  const fi = allocation.fixedIncome + allocation.other * OTHER_BLEND_WEIGHTS.fixedIncome;
  return {
    returnUsLargeCap: eq * EQUITY_SUB_WEIGHTS.usLargeCap,
    returnUsSmallCap: eq * EQUITY_SUB_WEIGHTS.usSmallCap,
    returnIntlDeveloped: eq * EQUITY_SUB_WEIGHTS.intlDeveloped,
    returnEmergingMarkets: eq * EQUITY_SUB_WEIGHTS.emergingMarkets,
    returnUsAggregateBonds: fi,
    returnRealEstate: allocation.realEstate * REAL_ESTATE_SUB_WEIGHTS.direct,
    returnListedReits: allocation.realEstate * REAL_ESTATE_SUB_WEIGHTS.listedReits,
    returnCash: allocation.cash,
  };
}

/** The expected return of the equity bucket alone, at `EQUITY_SUB_WEIGHTS`. */
export function equityBlendedReturn(assumptions: ProjectionAssumptions): number {
  return (
    assumptions.returnUsLargeCap * EQUITY_SUB_WEIGHTS.usLargeCap +
    assumptions.returnUsSmallCap * EQUITY_SUB_WEIGHTS.usSmallCap +
    assumptions.returnIntlDeveloped * EQUITY_SUB_WEIGHTS.intlDeveloped +
    assumptions.returnEmergingMarkets * EQUITY_SUB_WEIGHTS.emergingMarkets
  );
}

/** The expected annual return of a whole allocation. */
export function computeBlendedReturn(
  assumptions: ProjectionAssumptions,
  allocation: AssetAllocation,
): number {
  const w = expandAllocation(allocation);
  let total = 0;
  for (const key of ASSET_CLASS_KEYS) total += w[key] * assumptions[key];
  return total;
}

/**
 * What share of a class's EXPECTED total return arrives as distributed income — dividends,
 * coupons, interest, rent — rather than as price appreciation.
 *
 * REGISTERED AS A `stated` ASSUMPTION (`dividend_yield`).
 */
export const INCOME_SHARE_OF_RETURN: Readonly<Record<AssetClassKey, number>> = Object.freeze({
  returnUsLargeCap: 0.25,
  returnUsSmallCap: 0.25,
  returnIntlDeveloped: 0.45,
  returnEmergingMarkets: 0.45,
  returnUsAggregateBonds: 1.0,
  returnRealEstate: 0.6,
  returnListedReits: 0.9,
  returnCash: 1.0,
});

/**
 * The share of a portfolio's value distributed as taxable investment income each year, derived
 * from the household's own allocation.
 */
export function computeDividendYield(
  assumptions: ProjectionAssumptions,
  allocation: AssetAllocation,
): number {
  const w = expandAllocation(allocation);
  let total = 0;
  for (const key of ASSET_CLASS_KEYS) {
    total += w[key] * assumptions[key] * INCOME_SHARE_OF_RETURN[key];
  }
  return Math.max(0, total);
}
