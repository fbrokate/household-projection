/** Inflation is DETERMINISTIC across Monte Carlo paths. */

import { describe, it, expect } from "vitest";
import { runProjection, type ProjectionInput } from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";

const YEARS = 15;
const INFLATION = 0.03;

function input(): ProjectionInput {
  return {
    assumptions: { ...defaultProjectionAssumptions(), inflationRate: INFLATION },
    members: [
      {
        memberId: "m1",
        name: "Test",
        currentAge: 40,
        retirementAge: 65,
        currentAnnualSalary: 120_000,
        salaryGrowthRate: 0.03,
        annualBonusEstimate: 0,
        ssBenefitMonthly: 0,
        ssClaimingAge: 67,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    milestones: [],
    snapshot: {
      totalAssets: 500_000,
      totalLiabilities: 0,
      investmentAssets: 400_000,
      cashAssets: 0,
      currentAnnualSpending: 80_000,
      currentAnnualIncome: 120_000,
      assetAllocation: { equities: 0.7, fixedIncome: 0.25, realEstate: 0, cash: 0.05, other: 0 },
    },
    projectionYears: YEARS,
  };
}

describe("cumulativeInflation does not depend on the sampled returns", () => {
  const boom = new Array<number>(YEARS).fill(0.25);
  const bust = new Array<number>(YEARS).fill(-0.15);
  const deterministic = runProjection(input(), { currentYear: 2026 });
  const boomRun = runProjection(input(), { currentYear: 2026, annualReturns: boom });
  const bustRun = runProjection(input(), { currentYear: 2026, annualReturns: bust });

  it("CONTROL — the sampled returns genuinely moved the paths", () => {
    const last = YEARS - 1;
    expect(boomRun.years[last].netWorth).toBeGreaterThan(deterministic.years[last].netWorth);
    expect(bustRun.years[last].netWorth).toBeLessThan(deterministic.years[last].netWorth);
  });

  it("the inflation path is identical on every path, and equals (1 + i)^year", () => {
    expect(boomRun.years).toHaveLength(YEARS);
    for (let i = 0; i < YEARS; i++) {
      const expected = Math.pow(1 + INFLATION, i);
      expect(deterministic.years[i].cumulativeInflation).toBeCloseTo(expected, 12);
      expect(boomRun.years[i].cumulativeInflation).toBe(deterministic.years[i].cumulativeInflation);
      expect(bustRun.years[i].cumulativeInflation).toBe(deterministic.years[i].cumulativeInflation);
    }
  });

  it("year 0 is exactly 1 — the deflator can never be zero", () => {
    expect(deterministic.years[0].cumulativeInflation).toBe(1);
  });
});
