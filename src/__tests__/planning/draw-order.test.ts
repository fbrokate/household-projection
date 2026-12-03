/** One draw order, and the two household-facing copies that had already DRIFTED. */

import { describe, it, expect } from "vitest";
import { HOUSEHOLD_DRAW_ORDER, type DrawPoolKey } from "../../planning/draw-order.js";
import { runProjection, type ProjectionInput, type ProjectionYear } from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const CURRENT_YEAR = 2026;

/**
 * A retiree who has to sell something every year and holds all four pools, so every step of
 * the order is exercised in one run.
 */
function drawingHousehold(): ProjectionInput {
  return {
    assumptions: defaultProjectionAssumptions(),
    members: [
      {
        memberId: "m1",
        name: "Ro",
        currentAge: 70,
        retirementAge: 60,
        currentAnnualSalary: 0,
        salaryGrowthRate: 0,
        ssBenefitMonthly: 1_200,
        ssClaimingAge: 67,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    snapshot: {
      totalAssets: 700_000,
      totalLiabilities: 0,
      investmentAssets: 600_000,
      taxableAssets: 200_000,
      taxDeferredAssets: 300_000,
      taxExemptAssets: 100_000,
      cashAssets: 100_000,
      currentAnnualIncome: 14_400,
      currentAnnualSpending: 150_000,
      assetAllocation: { equities: 0.4, fixedIncome: 0.6, realEstate: 0, cash: 0, other: 0 },
    },
    projectionYears: 30,
    milestones: [],
    taxConfig: statedTaxBasis("SINGLE", "CA"),
  } as ProjectionInput;
}

/** The balance a pool holds at the end of `y`, by the key the order names. */
function balanceOf(y: ProjectionYear, pool: DrawPoolKey): number {
  switch (pool) {
    case "cash":
      return y.cashAssets;
    case "taxable":
      return y.taxableAccountBalance;
    case "taxDeferred":
      return y.taxDeferredAccountBalance;
    case "taxExempt":
      return y.taxExemptAccountBalance;
  }
}

describe("HOUSEHOLD_DRAW_ORDER", () => {
  it("the ENGINE empties the pools in this order — the constant is bound to behaviour, not to a comment", () => {
    const { years } = runProjection(drawingHousehold(), { currentYear: CURRENT_YEAR });
    const order = HOUSEHOLD_DRAW_ORDER.map((s) => s.pool);

    // The year each pool is first exhausted. A pool later in the order may never be reached;
    // one earlier in it must always be exhausted first.
    const exhausted = order.map((pool) => {
      const i = years.findIndex((y) => balanceOf(y, pool) <= 0.01);
      return i === -1 ? Number.POSITIVE_INFINITY : i;
    });
    // Every pool on this household IS eventually exhausted — otherwise the assertion below
    // would pass vacuously.
    for (const e of exhausted) expect(e).toBeLessThan(years.length);
    for (let i = 1; i < exhausted.length; i++) {
      expect(exhausted[i - 1]!).toBeLessThanOrEqual(exhausted[i]!);
    }

    // And the strict statement: a pool is never drawn while an earlier one still holds money.
    for (const y of years) {
      for (let i = 1; i < order.length; i++) {
        const drewLater = y.withdrawalByPool[order[i]!] > 0.01;
        if (!drewLater) continue;
        for (let j = 0; j < i; j++) {
          expect(balanceOf(y, order[j]!)).toBeLessThan(0.02);
        }
      }
    }
  });
});
