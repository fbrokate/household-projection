import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionAssumptions,
  type ProjectionMember,
  type ProjectionSnapshot,
} from "../../planning/projection-engine.js";

function makeAssumptions(returnRate: number): ProjectionAssumptions {
  return {
    inflationRate: 0,
    ssBenefitReduction: 0,
    returnUsLargeCap: returnRate,
    returnUsSmallCap: returnRate,
    returnIntlDeveloped: returnRate,
    returnEmergingMarkets: returnRate,
    returnUsAggregateBonds: returnRate,
    returnRealEstate: returnRate,
    returnCash: returnRate,
    returnListedReits: returnRate,
    retirementSpendingPct: 1.0,
    spendingGrowthRate: 0,
    savingsToInvestmentsPct: 0.6,
  };
}

function makeMember(overrides?: Partial<ProjectionMember>): ProjectionMember {
  return {
    memberId: "primary",
    name: "Test User",
    currentAge: 35,
    retirementAge: 95, // far out, so the accumulation path applies throughout
    currentAnnualSalary: 0,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    salaryByYear: {},
    incomeSources: [],
    ...overrides,
  };
}

function makeSnapshot(overrides?: Partial<ProjectionSnapshot>): ProjectionSnapshot {
  return {
    totalAssets: 1_000_000,
    totalLiabilities: 0,
    investmentAssets: 1_000_000,
    cashAssets: 0,
    currentAnnualSpending: 0,
    // Not read by the engine's arithmetic — `currentAnnualIncome` appears nowhere in the year
    // loop, so this value cannot move a single number below. It IS read by
    // `resolveProjectionCompleteness`: a snapshot reporting zero income AND zero spending is
    // the shape of a household with no transactions on file, and the engine now declines to
    // project one.
    currentAnnualIncome: 90_000,
    assetAllocation: {
      equities: 0.6,
      fixedIncome: 0.3,
      realEstate: 0,
      cash: 0.1,
      other: 0,
    },
    ...overrides,
  };
}

function makeInput(overrides?: Partial<ProjectionInput>): ProjectionInput {
  return {
    assumptions: makeAssumptions(0.07),
    members: [makeMember()],
    milestones: [],
    snapshot: makeSnapshot(),
    projectionYears: 20,
    // NOTE: no taxConfig — this is the default household state and the branch the bug lived
    // in.
    ...overrides,
  };
}

const DEMO_SPLIT = {
  taxableAssets: 715_969.76,
  taxDeferredAssets: 116_327.1,
  taxExemptAssets: 51_469.72,
};

describe("three-pool split survives a projection without a taxConfig", () => {
  it("does not zero the sheltered pools in year 0", () => {
    const result = runProjection(
      makeInput({
        snapshot: makeSnapshot({
          ...DEMO_SPLIT,
          totalAssets: 883_766.58,
          investmentAssets: 883_766.58,
        }),
      }),
    );
    const y0 = result.years[0];
    expect(y0.taxDeferredAccountBalance).toBeGreaterThan(0);
    expect(y0.taxExemptAccountBalance).toBeGreaterThan(0);
  });

  it("does not zero the sheltered pools at ANY year of the horizon", () => {
    // The old code re-zeroed them on every iteration, so a year-0-only check would not have
    // caught a partial regression.
    const result = runProjection(
      makeInput({
        snapshot: makeSnapshot({
          ...DEMO_SPLIT,
          totalAssets: 883_766.58,
          investmentAssets: 883_766.58,
        }),
      }),
    );
    for (const y of result.years) {
      expect(y.taxDeferredAccountBalance).toBeGreaterThan(0);
      expect(y.taxExemptAccountBalance).toBeGreaterThan(0);
    }
  });

  it("preserves the pools' PROPORTIONS — no balance is invented or discarded", () => {
    const result = runProjection(
      makeInput({
        snapshot: makeSnapshot({
          ...DEMO_SPLIT,
          totalAssets: 883_766.58,
          investmentAssets: 883_766.58,
        }),
      }),
    );
    const priorTotal =
      DEMO_SPLIT.taxableAssets +
      DEMO_SPLIT.taxDeferredAssets +
      DEMO_SPLIT.taxExemptAssets;
    const expectedDeferredShare = DEMO_SPLIT.taxDeferredAssets / priorTotal;
    const expectedExemptShare = DEMO_SPLIT.taxExemptAssets / priorTotal;

    for (const y of result.years) {
      const total =
        y.taxableAccountBalance +
        y.taxDeferredAccountBalance +
        y.taxExemptAccountBalance;
      expect(y.taxDeferredAccountBalance / total).toBeCloseTo(
        expectedDeferredShare,
        6,
      );
      expect(y.taxExemptAccountBalance / total).toBeCloseTo(
        expectedExemptShare,
        6,
      );
    }
  });

  it("leaves NET WORTH untouched — this fix moves money between pools, not into or out of them", () => {
    const base = makeSnapshot({
      totalAssets: 883_766.58,
      investmentAssets: 883_766.58,
    });
    const withoutSplit = runProjection(makeInput({ snapshot: base }));
    const withSplit = runProjection(
      makeInput({ snapshot: { ...base, ...DEMO_SPLIT } }),
    );
    for (let i = 0; i < withoutSplit.years.length; i++) {
      expect(withSplit.years[i].netWorth).toBeCloseTo(
        withoutSplit.years[i].netWorth,
        6,
      );
    }
  });

  it("still collapses to a single taxable pool when no split was supplied", () => {
    // The backward-compatible behaviour must be unchanged for callers that genuinely have
    // nothing to preserve.
    const result = runProjection(makeInput());
    for (const y of result.years) {
      expect(y.taxDeferredAccountBalance).toBe(0);
      expect(y.taxExemptAccountBalance).toBe(0);
    }
  });

  it("collapses to taxable when a split is supplied but every pool is zero", () => {
    const result = runProjection(
      makeInput({
        snapshot: makeSnapshot({
          taxableAssets: 0,
          taxDeferredAssets: 0,
          taxExemptAssets: 0,
          totalAssets: 0,
          investmentAssets: 0,
          currentAnnualIncome: 120_000,
        }),
      }),
    );
    // No division by zero, no NaN leaking into the output.
    for (const y of result.years) {
      expect(Number.isFinite(y.taxableAccountBalance)).toBe(true);
      expect(y.taxDeferredAccountBalance).toBe(0);
      expect(y.taxExemptAccountBalance).toBe(0);
    }
  });
});
