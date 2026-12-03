import { describe, expect, it, vi } from "vitest";
import type { TaxableIncome } from "../../tax/tax-engine.js";

vi.mock("../../tax/tax-engine.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../tax/tax-engine.js")>();
  return { ...actual, computeAnnualTax: vi.fn(actual.computeAnnualTax) };
});

import { computeAnnualTax } from "../../tax/tax-engine.js";
import { runProjection, type ProjectionInput } from "../../planning/projection-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const YEAR = 2026;

function input(withVest: boolean): ProjectionInput {
  return {
    assumptions: {
      inflationRate: 0,
      ssBenefitReduction: 0,
      returnUsLargeCap: 0,
      returnUsSmallCap: 0,
      returnIntlDeveloped: 0,
      returnEmergingMarkets: 0,
      returnUsAggregateBonds: 0,
      returnRealEstate: 0,
      returnCash: 0,
      returnListedReits: 0,
      retirementSpendingPct: 0.8,
      spendingGrowthRate: 0,
      savingsToInvestmentsPct: 0,
    },
    members: [
      {
        memberId: "A",
        name: "A",
        currentAge: 45,
        retirementAge: 65,
        currentAnnualSalary: 0,
        salaryGrowthRate: 0,
        annualBonusEstimate: 0,
        ssBenefitMonthly: 0,
        ssClaimingAge: 70,
        salaryByYear: {},
        incomeSources: [
          { id: "a-pay", label: "Salary", type: "W2_SALARY", annualAmount: 180_000, growthRate: 0, annualBonus: 0, startYear: null, endYear: null, amountByYear: {}, stopsAtRetirement: true },
          // Investment income on file, so the NII base is not trivially zero.
          { id: "a-int", label: "Interest", type: "INVESTMENT", annualAmount: 20_000, growthRate: 0, annualBonus: 0, startYear: null, endYear: null, amountByYear: {}, stopsAtRetirement: false },
        ],
      },
    ],
    milestones: withVest
      ? [
          {
            name: "The exit",
            milestoneId: "ms-exit",
            type: "WINDFALL",
            triggerYear: YEAR,
            triggerAge: null,
            anchor: "YEAR",
            memberId: "A",
            costLines: [
              { id: "v", kind: "ONE_OFF_INFLOW", label: "RSUs", amount: 400_000, share: null, startsAtYear: YEAR, startsAtMonth: 6, runsForMonths: null, priceYear: YEAR, incomeType: "W2_SALARY", equityLotId: "lot-1", namesLot: true },
            ],
          },
        ]
      : [],
    snapshot: {
      totalAssets: 1_000_000,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 1_000_000,
      currentAnnualIncome: 0,
      currentAnnualSpending: 30_000,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
    },
    projectionYears: 1,
    taxConfig: statedTaxBasis("SINGLE", "TX"),
  } as ProjectionInput;
}

/**
 * The income the year's tax was made on — the call carrying the most wages (a probe takes pay
 * OUT, never in).
 */
function finalIncome(withVest: boolean): TaxableIncome {
  const spy = vi.mocked(computeAnnualTax);
  spy.mockClear();
  runProjection(input(withVest), { currentYear: YEAR });
  const calls = spy.mock.calls.filter((c) => c[3] === YEAR);
  return calls.map((c) => c[0]).reduce((a, b) => (b.w2Wages > a.w2Wages ? b : a));
}

describe("the vest is wages; the NII base does not move", () => {
  it("investmentIncome is identical with and without the $400,000 vest", () => {
    const without = finalIncome(false);
    const withIt = finalIncome(true);
    expect(without.investmentIncome).toBeGreaterThan(0);
    expect(withIt.investmentIncome).toBe(without.investmentIncome);
  });
  it("w2Wages rises by exactly the vest, on member A's earner row", () => {
    const without = finalIncome(false);
    const withIt = finalIncome(true);
    expect(withIt.w2Wages - without.w2Wages).toBe(400_000);
    expect(withIt.earners).toHaveLength(1);
    expect(withIt.earners![0]!.w2Wages).toBe(580_000);
  });
});
