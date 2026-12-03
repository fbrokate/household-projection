/**
 * EXAMPLE INPUT. The eight returns are the 10-year expected returns of the BlackRock Investment
 * Institute Capital Market Assumptions, November 2025, a published set. The other five are
 * conventions (see `assumption-register.ts`). Replace them with your own.
 */

import type { ProjectionAssumptions } from "./projection-engine.js";

/** The sourced inflation figure — Rate, source and vintage in one place. */
export const SOURCED_INFLATION: Readonly<{
  /** Annual rate as a RATIO (0.025 = 2.5%), not a percent. */
  rate: number;
  /** Who says so. */
  source: string;
  /** WHEN they said so. */
  vintage: string;
}> = Object.freeze({
  rate: 0.025,
  // Not a citation.
  source: "house long-run figure",
  vintage: "undated",
});

export const DEFAULT_PROJECTION_ASSUMPTIONS: Readonly<ProjectionAssumptions> =
  Object.freeze({
    inflationRate: SOURCED_INFLATION.rate,
    ssBenefitReduction: 0.0,
    returnUsLargeCap: 0.052,
    returnUsSmallCap: 0.045,
    returnIntlDeveloped: 0.071,
    returnEmergingMarkets: 0.059,
    returnUsAggregateBonds: 0.041,
    returnRealEstate: 0.058,
    returnCash: 0.038,
    returnListedReits: 0.062,
    retirementSpendingPct: 0.8,
    spendingGrowthRate: 0.005,
    savingsToInvestmentsPct: 0.6,
  });

export function defaultProjectionAssumptions(): ProjectionAssumptions {
  return { ...DEFAULT_PROJECTION_ASSUMPTIONS };
}
