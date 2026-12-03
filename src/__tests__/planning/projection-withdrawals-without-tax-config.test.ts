import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionAssumptions,
  type ProjectionMember,
  type ProjectionSnapshot,
} from "../../planning/projection-engine.js";

function makeAssumptions(): ProjectionAssumptions {
  return {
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
    retirementSpendingPct: 1.0,
    spendingGrowthRate: 0,
    savingsToInvestmentsPct: 0.6,
  };
}

/** Retired, so spending exceeds income and the household must draw down. */
function retiredMember(currentAge = 70): ProjectionMember {
  return {
    memberId: "primary",
    name: "Retiree",
    currentAge,
    retirementAge: 60, // already retired
    currentAnnualSalary: 0,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 67,
    salaryByYear: {},
    incomeSources: [],
  };
}

function snapshot(overrides: Partial<ProjectionSnapshot> = {}): ProjectionSnapshot {
  return {
    totalAssets: 1_000_000,
    totalLiabilities: 0,
    investmentAssets: 1_000_000,
    cashAssets: 0,
    // Spending with no income → a $60k/yr deficit the portfolio must cover.
    currentAnnualSpending: 60_000,
    // Not read by the engine's arithmetic — `currentAnnualIncome` appears nowhere in the year
    // loop, so this value cannot move a single number below. It IS read by
    // `resolveProjectionCompleteness`: a snapshot reporting zero income AND zero spending is
    // the shape of a household with no transactions on file, and the engine now declines to
    // project one.
    currentAnnualIncome: 90_000,
    assetAllocation: { equities: 1, fixedIncome: 0, realEstate: 0, cash: 0, other: 0 },
    taxableAssets: 400_000,
    taxDeferredAssets: 500_000,
    taxExemptAssets: 100_000,
    ...overrides,
  };
}

function run(input: Partial<ProjectionInput> = {}, years = 2) {
  return runProjection({
    assumptions: makeAssumptions(),
    members: [retiredMember()],
    milestones: [],
    snapshot: snapshot(),
    projectionYears: years,
    ...input,
  });
}

describe("withdrawals without a tax config", () => {
  it("RECORDS a withdrawal for a household with no filing status", () => {
    // No `taxConfig` — exactly the seeded demo's state.
    const y0 = run().years[0];

    expect(y0.withdrawalByPool.total).toBeGreaterThan(0);
    // The precise defect: all four fields zero at every year.
    expect(y0.withdrawalByPool).not.toEqual({
      taxable: 0,
      taxDeferred: 0,
      taxExempt: 0,
      total: 0,
    });
  });

  it("draws the deficit in the ordinary order — taxable first", () => {
    const y0 = run().years[0];

    // $60k deficit against $400k of taxable: entirely from taxable, nothing touched in the
    // sheltered pools.
    expect(y0.withdrawalByPool.taxable).toBeCloseTo(60_000, 2);
    expect(y0.withdrawalByPool.taxDeferred).toBe(0);
    expect(y0.withdrawalByPool.taxExempt).toBe(0);
    expect(y0.taxableAccountBalance).toBeCloseTo(340_000, 2);
    expect(y0.taxDeferredAccountBalance).toBeCloseTo(500_000, 2);
  });

  it("spills into tax-deferred only once taxable is exhausted", () => {
    const y0 = run({
      snapshot: snapshot({
        taxableAssets: 25_000,
        currentAnnualSpending: 60_000,
      }),
    }).years[0];

    expect(y0.withdrawalByPool.taxable).toBeCloseTo(25_000, 2);
    expect(y0.withdrawalByPool.taxDeferred).toBeCloseTo(35_000, 2);
    expect(y0.withdrawalByPool.taxExempt).toBe(0);
    expect(y0.withdrawalByPool.total).toBeCloseTo(60_000, 2);
  });

  it("computes an RMD without a filing status — §401(a)(9) does not ask for one", () => {
    // Age 75 with a tax-deferred balance. The RMD divisor for 75 is 24.6.
    const y0 = run({ members: [retiredMember(75)] }).years[0];

    expect(y0.rmdAmount).toBeGreaterThan(0);
    // 500,000 / 24.6 = 20,325.20
    expect(y0.rmdAmount).toBeCloseTo(500_000 / 24.6, 2);
  });

  it("does not invent an RMD before the start age", () => {
    const y0 = run({ members: [retiredMember(60)] }).years[0];
    expect(y0.rmdAmount).toBe(0);
  });

  it("does not invent an RMD when there is no tax-deferred balance", () => {
    const y0 = run({
      members: [retiredMember(75)],
      snapshot: snapshot({ taxDeferredAssets: 0, taxableAssets: 900_000 }),
    }).years[0];

    expect(y0.rmdAmount).toBe(0);
  });

  it("keeps the ACCUMULATION allocator gated on taxConfig — the reasoning intact", () => {
    // An accumulating household with no tax config. New savings must be spread in the pools'
    // EXISTING proportions, never by the 40/40/20 contribution policy, which asserts something
    // about a household we were never told.
    const accumulating = runProjection({
      assumptions: makeAssumptions(),
      members: [
        { ...retiredMember(40), retirementAge: 95, currentAnnualSalary: 0 },
      ],
      milestones: [],
      snapshot: snapshot({
        currentAnnualSpending: 0,
        // 50/50 split, no exempt — so a 40/40/20 allocator would be visible.
        taxableAssets: 500_000,
        taxDeferredAssets: 500_000,
        taxExemptAssets: 0,
      }),
      projectionYears: 1,
    }).years[0];

    // No income and no spending → no savings to allocate, so the shares hold.
    expect(accumulating.taxExemptAccountBalance).toBe(0);
    expect(accumulating.taxableAccountBalance).toBeCloseTo(
      accumulating.taxDeferredAccountBalance,
      2,
    );
  });

  it("still reports zero withdrawals for a household that is saving", () => {
    const y0 = runProjection({
      assumptions: makeAssumptions(),
      members: [{ ...retiredMember(40), retirementAge: 95 }],
      milestones: [],
      snapshot: snapshot({ currentAnnualSpending: 0 }),
      projectionYears: 1,
    }).years[0];

    expect(y0.withdrawalByPool.total).toBe(0);
  });

  it("does NOT let an RMD manufacture net worth", () => {
    // `currentAssets` and the three pools are separate accumulators. Taking an RMD reduced
    // `taxDeferredPool`, and nothing reduced `currentAssets` — while adding it to
    // `grossIncome` fed `netSavings`, which `currentAssets` then ADDED. Every distribution
    // inflated net worth by its own amount, and it compounded. On the seeded demo that was
    // worth ~$1.5M on the horizon peak.
    //
    // A household that saves everything it draws must end the year with the same net worth
    // whether or not an RMD was forced out of it.
    const base = {
      assumptions: makeAssumptions(),
      milestones: [],
      // No spending and no income, so the ONLY cash movement is the RMD.
      snapshot: snapshot({ currentAnnualSpending: 0 }),
      projectionYears: 1,
    };

    const withRmd = runProjection({ ...base, members: [retiredMember(75)] }).years[0];
    const beforeRmdAge = runProjection({ ...base, members: [retiredMember(70)] }).years[0];

    expect(withRmd.rmdAmount).toBeGreaterThan(0);
    expect(beforeRmdAge.rmdAmount).toBe(0);
    // The distribution moved money between pools; it did not create any.
    expect(withRmd.netWorth).toBeCloseTo(beforeRmdAge.netWorth, 2);
    expect(withRmd.totalAssets).toBeCloseTo(beforeRmdAge.totalAssets, 2);
  });

  it("leaves a genuinely single-pool household alone", () => {
    const y0 = runProjection({
      assumptions: makeAssumptions(),
      members: [retiredMember()],
      milestones: [],
      snapshot: {
        ...snapshot(),
        taxableAssets: undefined,
        taxDeferredAssets: undefined,
        taxExemptAssets: undefined,
      },
      projectionYears: 1,
    }).years[0];

    expect(y0.taxDeferredAccountBalance).toBe(0);
    expect(y0.taxExemptAccountBalance).toBe(0);
    expect(y0.rmdAmount).toBe(0);
  });
});
