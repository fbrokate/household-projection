import { describe, it, expect } from "vitest";
import { runProjection, type ProjectionInput } from "../../planning/projection-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

/**
 * A household retired at the plan's first year (65 / stop 65).
 *
 * `retirementSpendingPct: 0.8` Does not reach this household: a household already retired at
 * year 0 is living its answer, so the engine applies no step-down and year-1 living is the
 * full `currentAnnualSpending`. Every assertion below is about the ORDER pools are drawn in,
 * never the expense level — which is why the file stayed green through the move and why the
 * 0.8 is now inert here.
 */
function makeRetiredInput(): ProjectionInput {
  return {
    assumptions: {
      inflationRate: 0.025,
      ssBenefitReduction: 0,
      returnUsLargeCap: 0.07,
      returnUsSmallCap: 0.08,
      returnIntlDeveloped: 0.06,
      returnEmergingMarkets: 0.065,
      returnUsAggregateBonds: 0.04,
      returnRealEstate: 0.06,
      returnCash: 0.02,
      returnListedReits: 0.06,
      retirementSpendingPct: 0.8,
      spendingGrowthRate: 0.005,
      savingsToInvestmentsPct: 0.6,
    },
    members: [
      {
        memberId: "m1",
        name: "Retiree",
        currentAge: 65,
        retirementAge: 65,
        currentAnnualSalary: 0,
        salaryGrowthRate: 0,
        annualBonusEstimate: 0,
        ssBenefitMonthly: 2000,
        ssClaimingAge: 67,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    milestones: [],
    snapshot: {
      totalAssets: 1500000,
      totalLiabilities: 0,
      investmentAssets: 1200000,
      cashAssets: 0,
      currentAnnualSpending: 80000,
      currentAnnualIncome: 24000,
      assetAllocation: { equities: 0.5, fixedIncome: 0.4, realEstate: 0, cash: 0.1, other: 0 },
      taxableAssets: 300000,
      taxDeferredAssets: 600000,
      taxExemptAssets: 300000,
    },
    projectionYears: 25,
    taxConfig: statedTaxBasis("SINGLE", null),
  };
}

describe("ProjectionYear.withdrawalByPool", () => {
  it("has zero withdrawals during accumulation phase", () => {
    const input: ProjectionInput = {
      assumptions: {
        inflationRate: 0.025,
        ssBenefitReduction: 0,
        returnUsLargeCap: 0.07,
        returnUsSmallCap: 0.08,
        returnIntlDeveloped: 0.06,
        returnEmergingMarkets: 0.065,
        returnUsAggregateBonds: 0.04,
        returnRealEstate: 0.06,
        returnCash: 0.02,
        returnListedReits: 0.06,
        retirementSpendingPct: 0.8,
        spendingGrowthRate: 0.005,
        savingsToInvestmentsPct: 0.6,
      },
      members: [
        {
          memberId: "m1",
          name: "Worker",
          currentAge: 30,
          retirementAge: 65,
          currentAnnualSalary: 100000,
          salaryGrowthRate: 0.03,
          annualBonusEstimate: 0,
          ssBenefitMonthly: 2000,
          ssClaimingAge: 67,
          salaryByYear: {},
          incomeSources: [],
        },
      ],
      milestones: [],
      snapshot: {
        totalAssets: 200000,
        totalLiabilities: 0,
        investmentAssets: 150000,
        cashAssets: 0,
        currentAnnualSpending: 60000,
        currentAnnualIncome: 100000,
        assetAllocation: { equities: 0.7, fixedIncome: 0.2, realEstate: 0, cash: 0.1, other: 0 },
      },
      projectionYears: 5,
    };

    const result = runProjection(input);
    for (const year of result.years) {
      expect(year.withdrawalByPool).toBeDefined();
      expect(year.withdrawalByPool.total).toBe(0);
      expect(year.withdrawalByPool.taxable).toBe(0);
      expect(year.withdrawalByPool.taxDeferred).toBe(0);
      expect(year.withdrawalByPool.taxExempt).toBe(0);
    }
  });

  it("exhausts the taxable pool BEFORE opening the tax-deferred one", () => {
    const result = runProjection(makeRetiredInput(), { currentYear: 2026 });
    const rows = result.years;

    const taxableOnlyYears = rows.filter(
      (y) => y.withdrawalByPool.taxable > 0 && y.withdrawalByPool.taxDeferred === 0,
    );
    const deferredYears = rows.filter((y) => y.withdrawalByPool.taxDeferred > 0);
    expect(
      taxableOnlyYears.length,
      "the fixture no longer has any taxable-only draw years — it cannot demonstrate ordering.",
    ).toBeGreaterThan(0);
    expect(
      deferredYears.length,
      "the fixture no longer exhausts the taxable pool — it cannot demonstrate ordering.",
    ).toBeGreaterThan(0);

    // ── The invariant: the tax-deferred pool is NEVER touched while a dollar of
    //    taxable remains. Reversing the sequence breaks this on year one.
    for (const y of rows) {
      if (y.withdrawalByPool.taxDeferred > 0) {
        expect(
          y.taxableAccountBalance,
          `year ${y.year}: drew $${y.withdrawalByPool.taxDeferred.toFixed(0)} from tax-deferred while $${y.taxableAccountBalance.toFixed(0)} of taxable was still available.`,
        ).toBeCloseTo(0, 6);
      }
    }

    // ── And the same rule one pool along: tax-exempt is last. The gross-up
    //    residual can spill into it in a year the deferred pool is ALSO being
    //    drawn (documented in the engine), so the rule is that it is never the
    //    only pool touched while taxable or deferred money is still available.
    for (const y of rows) {
      if (y.withdrawalByPool.taxExempt > 0) {
        expect(
          y.withdrawalByPool.taxDeferred > 0 || y.taxDeferredAccountBalance === 0,
          `year ${y.year}: drew from tax-exempt while $${y.taxDeferredAccountBalance.toFixed(0)} sat untouched in tax-deferred.`,
        ).toBe(true);
      }
    }

    // ── The first draw year is a taxable-only draw, stated as a literal.
    const first = rows[0];
    expect(first.year).toBe(2026);
    expect(first.withdrawalByPool.total).toBeGreaterThan(0);
    expect(first.withdrawalByPool.taxDeferred).toBe(0);
    expect(first.withdrawalByPool.taxExempt).toBe(0);
    expect(first.withdrawalByPool.taxable).toBe(first.withdrawalByPool.total);
  });

  it("the per-pool draws sum to the reported total, every year", () => {
    const result = runProjection(makeRetiredInput(), { currentYear: 2026 });
    expect(result.years.length).toBe(25);
    for (const y of result.years) {
      expect(y.withdrawalByPool.total, `year ${y.year}`).toBeCloseTo(
        y.withdrawalByPool.taxable +
          y.withdrawalByPool.taxDeferred +
          y.withdrawalByPool.taxExempt,
        6,
      );
    }
  });

  it("reports a portfolio draw on withdrawalByPool and NOT as income", () => {
    const result = runProjection(makeRetiredInput());
    const year0 = result.years[0];

    expect(year0.withdrawalByPool.total).toBeGreaterThan(0);
    expect(
      year0.incomeBySource.some((s) => s.label.includes("Portfolio")),
      "a portfolio draw must not appear in the gross-income decomposition",
    ).toBe(false);
    expect(year0.withdrawalByPool.total).toBeCloseTo(
      year0.withdrawalByPool.taxable +
        year0.withdrawalByPool.taxDeferred +
        year0.withdrawalByPool.taxExempt,
      6,
    );
  });
});
