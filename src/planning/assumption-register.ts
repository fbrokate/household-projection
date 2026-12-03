/**
 * The assumption register — every number the projection runs on that the household did not
 * state, with where it comes from and how settled it is.
 *
 * An assumption without a source is listed as `pending`, never dressed as sourced.
 */

import type { ProjectionAssumptions } from "./projection-engine.js";
import { SOURCED_RETURN_CITATION } from "./return-posture.js";
import { EQUITY_SUB_WEIGHTS } from "./asset-allocation.js";
import { ASSET_VOLATILITY } from "./asset-risk.js";
import { SOURCED_INFLATION } from "./projection-defaults.js";
import { PLANNING_HORIZON_SOURCE } from "./projection-horizon.js";
import { SOURCED_REAL_WAGE_DIFFERENTIAL } from "./social-security-benefit.js";

/** An ISO calendar date, `YYYY-MM-DD`. */
export type IsoDate = string;

/** How much of `asOf` the source actually states. */
export type AsOfGrain = "day" | "month" | "year";

/**
 * - `published` — a figure somebody else publishes
 * - `statute`   — a figure fixed by law
 * - `house`     — a convention chosen here, stated as such
 */
export type AsOfBasis = "published" | "statute" | "house";

export type AssumptionCitation =
  | {
      readonly status: "cited";
      readonly publisher: string;
      /** When the figure is as of — for a period, the period's last day. */
      readonly asOf: IsoDate;
      readonly asOfGrain: AsOfGrain;
      readonly basis: AsOfBasis;
    }
  | {
      /** Recomputed from the household's own data on every run; carries no vintage. */
      readonly status: "observed";
      readonly publisher: string;
    }
  | {
      /** In use, and not sourced. Replace it or state your own. */
      readonly status: "pending";
    };

export type AssumptionClass = "dial" | "advanced" | "stated";

export interface AssumptionEntry {
  readonly id: string;
  readonly label: string;
  readonly class: AssumptionClass;
  /** The `ProjectionAssumptions` field it fills, or `null` when it lives in code. */
  readonly field: keyof ProjectionAssumptions | null;
  /** The shipped default, in words. */
  readonly currentDefault: string;
  readonly source: string;
  readonly citation: AssumptionCitation;
}

/** Every field of `ProjectionAssumptions`. A new field fails to compile until it is listed. */
export const PROJECTION_ASSUMPTION_KEYS: Readonly<Record<keyof ProjectionAssumptions, true>> = {
  inflationRate: true,
  ssBenefitReduction: true,
  returnUsLargeCap: true,
  returnUsSmallCap: true,
  returnIntlDeveloped: true,
  returnEmergingMarkets: true,
  returnUsAggregateBonds: true,
  returnRealEstate: true,
  returnCash: true,
  returnListedReits: true,
  retirementSpendingPct: true,
  spendingGrowthRate: true,
  savingsToInvestmentsPct: true,
} as const;

const pct = (ratio: number): string => `${+(ratio * 100).toFixed(4)}%`;

const PENDING: AssumptionCitation = Object.freeze({ status: "pending" });
const house = (asOf: IsoDate): AssumptionCitation =>
  Object.freeze({ status: "cited", basis: "house", publisher: "This library", asOf, asOfGrain: "day" });

const CMA_SOURCE =
  "BlackRock Investment Institute, Capital Market Assumptions, November 2025, 10-year expected return. Example input: replace with your own set.";

const returnEntry = (
  id: string,
  label: string,
  field: keyof ProjectionAssumptions,
  currentDefault: string,
): AssumptionEntry => ({
  id,
  label,
  class: "advanced",
  field,
  currentDefault,
  source: CMA_SOURCE,
  citation: SOURCED_RETURN_CITATION,
});

export const ASSUMPTION_REGISTER: readonly AssumptionEntry[] = Object.freeze([
  {
    id: "retirement_spending_pct",
    label: "Spending in retirement, as a share of spending today",
    class: "dial",
    field: "retirementSpendingPct",
    currentDefault: "80%",
    source: "A common planning rule of thumb, not a measurement. Not sourced.",
    citation: PENDING,
  },
  {
    id: "savings_to_investments",
    label: "Share of each year's surplus that is invested",
    class: "dial",
    field: "savingsToInvestmentsPct",
    currentDefault: "60%",
    source: "A convention. The rest stays in cash. Not sourced.",
    citation: PENDING,
  },
  {
    id: "spending_growth",
    label: "Real spending growth",
    class: "advanced",
    field: "spendingGrowthRate",
    currentDefault: "0.5% a year above inflation",
    source:
      "A convention. The highest-leverage number in the engine over a long horizon: state your own. Not sourced.",
    citation: PENDING,
  },
  {
    id: "inflation",
    label: "Inflation",
    class: "advanced",
    field: "inflationRate",
    currentDefault: `${(SOURCED_INFLATION.rate * 100).toFixed(1)}%`,
    source: `${SOURCED_INFLATION.source} (${SOURCED_INFLATION.vintage}). Replace it with a dated source.`,
    citation: PENDING,
  },
  returnEntry("return_us_large_cap", "US large cap return", "returnUsLargeCap", "5.2%"),
  returnEntry("return_us_small_cap", "US small cap return", "returnUsSmallCap", "4.5%"),
  returnEntry("return_intl_developed", "International developed return", "returnIntlDeveloped", "7.1%"),
  returnEntry("return_emerging_markets", "Emerging markets return", "returnEmergingMarkets", "5.9%"),
  returnEntry("return_us_aggregate_bonds", "US aggregate bond return", "returnUsAggregateBonds", "4.1%"),
  returnEntry("return_real_estate", "Real estate return", "returnRealEstate", "5.8%"),
  returnEntry("return_cash", "Cash return", "returnCash", "3.8%"),
  returnEntry("return_listed_reits", "Listed REIT return", "returnListedReits", "6.2%"),
  {
    id: "ss_benefit_reduction",
    label: "Share of the promised Social Security benefit not counted on",
    class: "advanced",
    field: "ssBenefitReduction",
    currentDefault: "0%",
    source: "A position: the plan counts on the full promised benefit. Contestable by design.",
    citation: house("2026-09-19"),
  },
  {
    id: "planning_horizon",
    label: "How far ahead the plan runs",
    class: "stated",
    field: null,
    currentDefault: "to age 95 for the youngest adult",
    source: PLANNING_HORIZON_SOURCE,
    citation: {
      status: "cited",
      basis: "published",
      publisher: "Social Security Administration",
      asOf: "2023-12-31",
      asOfGrain: "year",
    },
  },
  {
    id: "ss_wage_indexing",
    label: "Growth of a Social Security benefit before it starts",
    class: "stated",
    field: null,
    currentDefault: "1.13 points a year faster than prices until 60, then with prices from 62",
    source: `${SOURCED_REAL_WAGE_DIFFERENTIAL.source} (${SOURCED_REAL_WAGE_DIFFERENTIAL.vintage}).`,
    citation: {
      status: "cited",
      basis: "published",
      publisher: "Social Security Trustees",
      asOf: "2025-12-31",
      asOfGrain: "year",
    },
  },
  {
    id: "rmd_rules",
    label: "Required minimum distributions",
    class: "stated",
    field: null,
    currentDefault:
      "age 73 if born 1951–1959, age 75 if born 1960 or later; IRS Uniform Lifetime Table",
    source: "SECURE 2.0 Act §107; Treas. Reg. §1.401(a)(9)-9(c).",
    citation: {
      status: "cited",
      basis: "statute",
      publisher: "SECURE 2.0 Act (U.S. law)",
      asOf: "2022-12-29",
      asOfGrain: "day",
    },
  },
  {
    id: "withdrawal_sequence",
    label: "Order accounts are drawn down",
    class: "stated",
    field: null,
    currentDefault: "cash, then taxable, then tax-deferred, then tax-exempt",
    source: "The conventional order. Not the tax-optimal one for every household.",
    citation: house("2026-09-03"),
  },
  {
    id: "cash_floor",
    label: "Cash kept back",
    class: "stated",
    field: null,
    currentDefault: "none — every dollar of cash is drawable",
    source: "Deliberately not modelled: an emergency fund is a preference with no defensible default.",
    citation: house("2026-09-03"),
  },
  {
    id: "noninvestable_growth",
    label: "Growth of homes and other assets that are not invested",
    class: "stated",
    field: null,
    currentDefault: "at the inflation rate — flat in real terms",
    source: "The neutral choice for assets with no return data.",
    citation: house("2026-08-28"),
  },
  {
    id: "debt_order",
    label: "Which loan an extra payment reaches first",
    class: "dial",
    field: null,
    currentDefault: "AVALANCHE — the highest rate first",
    source: "A convention; SNOWBALL is the alternative.",
    citation: house("2026-09-03"),
  },
  {
    id: "return_volatility",
    label: "Annual volatility per asset class",
    class: "stated",
    field: null,
    currentDefault: Object.entries(ASSET_VOLATILITY)
      .map(([key, sigma]) => `${key} ${pct(sigma)}`)
      .join(", "),
    source:
      "House judgement, cross-checked against public annual return series. No vendor table is reproduced.",
    citation: house("2026-09-03"),
  },
  {
    id: "equity_sub_allocation",
    label: "How an equity balance splits when only the total is known",
    class: "stated",
    field: null,
    currentDefault: `US large ${pct(EQUITY_SUB_WEIGHTS.usLargeCap)}, US small ${pct(EQUITY_SUB_WEIGHTS.usSmallCap)}, international ${pct(EQUITY_SUB_WEIGHTS.intlDeveloped)}, emerging ${pct(EQUITY_SUB_WEIGHTS.emergingMarkets)}`,
    source: "A house convention used only where a holding does not say which market it is in.",
    citation: house("2026-09-03"),
  },
  {
    id: "asset_correlation",
    label: "Correlation between asset classes",
    class: "stated",
    field: null,
    currentDefault: "see ASSET_CORRELATIONS — a reason and an A/B/C confidence grade on every pair",
    source:
      "House judgement with the argument written on each entry. No vendor matrix is used or reproduced.",
    citation: house("2026-09-03"),
  },
] satisfies AssumptionEntry[]);

/** Look an entry up by id, or by the `ProjectionAssumptions` field it fills. */
export function findAssumption(idOrField: string): AssumptionEntry | null {
  return (
    ASSUMPTION_REGISTER.find((e) => e.id === idOrField || e.field === idOrField) ?? null
  );
}
