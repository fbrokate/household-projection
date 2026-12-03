import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionAssumptions,
  type ProjectionMember,
  type ProjectionSnapshot,
} from "../../planning/projection-engine.js";

/** Every return set to `rate`, so the blend is exactly `rate` whatever the mix. */
function makeAssumptions(rate: number, inflation = 0): ProjectionAssumptions {
  return {
    inflationRate: inflation,
    ssBenefitReduction: 0,
    returnUsLargeCap: rate,
    returnUsSmallCap: rate,
    returnIntlDeveloped: rate,
    returnEmergingMarkets: rate,
    returnUsAggregateBonds: rate,
    returnRealEstate: rate,
    returnCash: rate,
    returnListedReits: rate,
    retirementSpendingPct: 1.0,
    spendingGrowthRate: 0,
    savingsToInvestmentsPct: 0.6,
  };
}

/** A member with no income and no spending, so nothing but growth moves. */
function makeMember(): ProjectionMember {
  return {
    memberId: "primary",
    name: "Test User",
    currentAge: 40,
    retirementAge: 95, // far out — the accumulation path applies throughout
    currentAnnualSalary: 0,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 67,
    salaryByYear: {},
    incomeSources: [],
  };
}

/**
 * $1,000,000 of assets: $200,000 invested, $800,000 in a house.
 *
 * The pools carry ONLY the investable $200k — that is the producer contract this change
 * established, and the split below is what a correct producer emits.
 */
function makeSnapshot(overrides?: Partial<ProjectionSnapshot>): ProjectionSnapshot {
  return {
    totalAssets: 1_000_000,
    totalLiabilities: 0,
    investmentAssets: 200_000,
    cashAssets: 0,
    currentAnnualSpending: 0,
    // Not read by the engine's arithmetic — `currentAnnualIncome` appears nowhere in the year
    // loop, so this value cannot move a single number below. It IS read by
    // `resolveProjectionCompleteness`: a snapshot reporting zero income AND zero spending is
    // the shape of a household with no transactions on file, and the engine now declines to
    // project one.
    currentAnnualIncome: 90_000,
    assetAllocation: { equities: 1, fixedIncome: 0, realEstate: 0, cash: 0, other: 0 },
    taxableAssets: 200_000,
    taxDeferredAssets: 0,
    taxExemptAssets: 0,
    ...overrides,
  };
}

function run(input: Partial<ProjectionInput> = {}) {
  const full: ProjectionInput = {
    assumptions: makeAssumptions(0.1),
    members: [makeMember()],
    milestones: [],
    snapshot: makeSnapshot(),
    projectionYears: 2,
    ...input,
  };
  return runProjection(full);
}

describe("investable base — only portfolios earn market returns", () => {
  it("grows ONLY the investable pool at the market return", () => {
    const result = run();
    const y0 = result.years[0];

    // 10% on the $200k portfolio.
    expect(Math.round(y0.investmentGrowth)).toBe(20_000);
    expect(Math.round(y0.investmentGrowth)).not.toBe(100_000);
    expect(Math.round(y0.investmentAssets)).toBe(220_000);
  });

  it("does not fold the house into the reported investmentAssets", () => {
    const y0 = run().years[0];
    // $800k of house must never appear inside a field named investmentAssets.
    expect(y0.investmentAssets).toBeLessThan(300_000);
  });

  it("holds non-investable assets flat when inflation is zero", () => {
    const y0 = run().years[0];

    // Portfolio 200k → 220k; house 800k unchanged. Total 1.02M, not 1.1M.
    expect(Math.round(y0.totalAssets)).toBe(1_020_000);
    expect(Math.round(y0.netWorth)).toBe(1_020_000);
  });

  it("grows non-investable assets at INFLATION — the declared modelling choice", () => {
    const result = run({ assumptions: makeAssumptions(0.1, 0.03) });
    const y0 = result.years[0];

    // Portfolio: 200k × 1.10 = 220k. House: 800k × 1.03 = 824k. Total 1,044,000.
    expect(Math.round(y0.totalAssets)).toBe(1_044_000);
    // The house's 24k of appreciation is NOT investment growth.
    expect(Math.round(y0.investmentGrowth)).toBe(20_000);
  });

  it("compounds the two tracks independently across years", () => {
    const result = run({ assumptions: makeAssumptions(0.1, 0.03), projectionYears: 3 });
    const y2 = result.years[2];

    // Portfolio: 200k × 1.1³ = 266,200. House: 800k × 1.03³ = 874,181.6.
    expect(Math.round(y2.investmentAssets)).toBe(266_200);
    expect(Math.round(y2.totalAssets)).toBe(266_200 + 874_182);
  });

  it("treats a household with no non-investable assets identically to before", () => {
    // totalAssets === investable → nothing lands in the non-investable track, so
    // this change must be a no-op for a pure-portfolio household.
    const result = run({
      snapshot: makeSnapshot({ totalAssets: 200_000 }),
      assumptions: makeAssumptions(0.1, 0.03),
    });
    const y0 = result.years[0];

    expect(Math.round(y0.totalAssets)).toBe(220_000);
    expect(Math.round(y0.investmentGrowth)).toBe(20_000);
  });

  it("never lets the non-investable track go negative when pools exceed totalAssets", () => {
    // A defensive case: if a producer ever emits pools larger than totalAssets the remainder
    // is negative, and a negative track would SUBTRACT growth.
    const result = run({
      snapshot: makeSnapshot({ totalAssets: 100_000, investmentAssets: 200_000 }),
      assumptions: makeAssumptions(0.1, 0.03),
    });
    const y0 = result.years[0];

    // Portfolio still grows; the non-investable track contributes nothing rather than a
    // negative amount.
    expect(Math.round(y0.investmentGrowth)).toBe(20_000);
    expect(y0.totalAssets).toBeGreaterThan(100_000);
  });

  it("still honours the legacy single-pool path where no split is supplied", () => {
    // No taxableAssets → `hasTaxPools` is false and the pool falls back to
    // `snapshot.investmentAssets`, which is ALREADY investable-only. The house must still be
    // excluded from market growth on this path.
    const result = run({
      snapshot: {
        ...makeSnapshot(),
        taxableAssets: undefined,
        taxDeferredAssets: undefined,
        taxExemptAssets: undefined,
      },
      assumptions: makeAssumptions(0.1, 0),
    });
    const y0 = result.years[0];

    expect(Math.round(y0.investmentGrowth)).toBe(20_000);
    expect(Math.round(y0.totalAssets)).toBe(1_020_000);
  });
});
