import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionAssumptions,
  type ProjectionMember,
  type ProjectionSnapshot,
} from "../../planning/projection-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

// ── Fixtures ────────────────────────────────────────────────────────────────
//
// Every return is ZERO and so is inflation.

function assumptions(overrides: Partial<ProjectionAssumptions> = {}): ProjectionAssumptions {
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
    retirementSpendingPct: 1,
    spendingGrowthRate: 0,
    savingsToInvestmentsPct: 0.6,
    ...overrides,
  };
}

function member(overrides: Partial<ProjectionMember> = {}): ProjectionMember {
  return {
    memberId: "m1",
    name: "Primary",
    currentAge: 40,
    retirementAge: 95, // far out: the accumulation path applies throughout
    currentAnnualSalary: 200_000,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    salaryByYear: {},
    incomeSources: [
      { label: "Salary", type: "W2_SALARY", annualAmount: 200_000, growthRate: 0, annualBonus: 0, startYear: null, endYear: null, amountByYear: {}, stopsAtRetirement: true },
    ],
    ...overrides,
  };
}

function snapshot(overrides: Partial<ProjectionSnapshot> = {}): ProjectionSnapshot {
  return {
    totalAssets: 100_000,
    totalLiabilities: 0,
    investmentAssets: 100_000,
    cashAssets: 0,
    currentAnnualSpending: 60_000,
    currentAnnualIncome: 200_000,
    assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    assetAllocationBasis: "HOLDINGS",
    taxableAssets: 100_000,
    taxDeferredAssets: 0,
    taxExemptAssets: 0,
    assumedTaxPoolAccountCount: 0,
    ...overrides,
  };
}

function input(overrides: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: assumptions(),
    members: [member()],
    milestones: [],
    snapshot: snapshot(),
    projectionYears: 10,

    taxConfig: statedTaxBasis("SINGLE", "TX"),
    ...overrides,
  };
}

/**
 * Re-pinned by attribution. The three proportional cases ran on the default $200,000 single
 * earner, whose tax-exempt share was landed UNCAPPED. Item 2 caps it — a Roth IRA by §219's
 * $7,500 and the §408A(c)(3) phase-out on the year's AGI (single 2026: $153,000–$168,000; this
 * earner's AGI ≈ $183,270 → $0 in 2026, overflow to taxable WITH basis), so 50 / 30 / 20 came
 * out 70 / 30 / 0. These cases are about the DESTINATION following the household's own pools,
 * not about the Roth limit, so they run on an earner every limit leaves alone: $120,000 of
 * pay, $60,000 of spending → investable ≈ $20.9K a year, a 20% Roth share ≈ $4.2K under $7,500
 * and an AGI ≈ $113.7K under $153,000; the 30% deferral ≈ $6.3K under §402(g).
 */
const UNCAPPED_EARNER = member({
  currentAnnualSalary: 120_000,
  incomeSources: [
    { label: "Salary", type: "W2_SALARY", annualAmount: 120_000, growthRate: 0, annualBonus: 0, startYear: null, endYear: null, amountByYear: {}, stopsAtRetirement: true },
  ],
});

describe("where this year's investable savings land", () => {
  it("does not create a tax-deferred pool for a household that has none", () => {
    // THE `underwater` CASE, in miniature: filing SINGLE, no retirement account of any kind.
    const result = runProjection(input());

    expect(result.years.length).toBeGreaterThan(0);
    for (const y of result.years) {
      expect(y.taxDeferredAccountBalance).toBe(0);
      expect(y.taxExemptAccountBalance).toBe(0);
    }
    // And it is saving — the zeros above are a destination, not an absence.
    const last = result.years[result.years.length - 1];
    expect(last.taxableAccountBalance).toBeGreaterThan(100_000);
  });

  it("never draws from, or issues an RMD against, a pool it did not invent", () => {
    // The downstream half of the same defect. On `underwater` the manufactured pool was later
    // DRAWN from ($405,798) and had RMDs issued against it ($20,146) — an account that does
    // not exist funding a retirement and generating taxable income.
    const result = runProjection(
      input({ members: [member({ currentAge: 70 })], projectionYears: 20 }),
    );

    for (const y of result.years) {
      expect(y.withdrawalByPool.taxDeferred).toBe(0);
      expect(y.withdrawalByPool.taxExempt).toBe(0);
      expect(y.rmdAmount).toBe(0);
    }
  });

  it("follows the household's OWN pool proportions, share for share", () => {
    // 50 / 30 / 20 in, 50 / 30 / 20 out.
    const result = runProjection(
      input({
        members: [UNCAPPED_EARNER],
        snapshot: snapshot({
          taxableAssets: 50_000,
          taxDeferredAssets: 30_000,
          taxExemptAssets: 20_000,
        }),
      }),
    );

    const y0 = result.years[0];
    const grewTaxable = y0.taxableAccountBalance - 50_000;
    const grewDeferred = y0.taxDeferredAccountBalance - 30_000;
    const grewExempt = y0.taxExemptAccountBalance - 20_000;
    const grewTotal = grewTaxable + grewDeferred + grewExempt;

    expect(grewTotal).toBeGreaterThan(0);
    // Literal shares, not "sums to one".
    expect(grewTaxable / grewTotal).toBeCloseTo(0.5, 10);
    expect(grewDeferred / grewTotal).toBeCloseTo(0.3, 10);
    expect(grewExempt / grewTotal).toBeCloseTo(0.2, 10);
  });

  it("keeps following them in a LATER year, at the proportions of that year", () => {
    const result = runProjection(
      input({
        members: [UNCAPPED_EARNER],
        snapshot: snapshot({
          taxableAssets: 50_000,
          taxDeferredAssets: 30_000,
          taxExemptAssets: 20_000,
        }),
      }),
    );

    const last = result.years[result.years.length - 1];
    const total =
      last.taxableAccountBalance + last.taxDeferredAccountBalance + last.taxExemptAccountBalance;
    expect(last.taxableAccountBalance / total).toBeCloseTo(0.5, 8);
    expect(last.taxDeferredAccountBalance / total).toBeCloseTo(0.3, 8);
    expect(last.taxExemptAccountBalance / total).toBeCloseTo(0.2, 8);
  });

  it("puts everything in taxable when there are no pools to follow", () => {
    // Nothing on file to be proportional TO. Taxable is the only pool that needs no account we
    // have not been told about, so the money goes there and the other two stay at exactly
    // zero. Asserting nothing beats a friendlier split.
    const result = runProjection(
      input({
        snapshot: snapshot({
          totalAssets: 0,
          investmentAssets: 0,
          taxableAssets: 0,
          taxDeferredAssets: 0,
          taxExemptAssets: 0,
        }),
      }),
    );

    const y0 = result.years[0];
    expect(y0.taxableAccountBalance).toBeGreaterThan(0);
    expect(y0.taxDeferredAccountBalance).toBe(0);
    expect(y0.taxExemptAccountBalance).toBe(0);
  });

  it("sends every dollar to the sheltered pools when taxable is the empty one (under the cap)", () => {
    const earner = member({
      currentAnnualSalary: 110_000,
      incomeSources: [
        { label: "Salary", type: "W2_SALARY", annualAmount: 110_000, growthRate: 0, annualBonus: 0, startYear: null, endYear: null, amountByYear: {}, stopsAtRetirement: true },
      ],
    });
    const result = runProjection(
      input({
        members: [earner],
        snapshot: snapshot({
          taxableAssets: 0,
          taxDeferredAssets: 80_000,
          taxExemptAssets: 20_000,
        }),
      }),
    );

    const y0 = result.years[0];
    expect(y0.taxableAccountBalance).toBe(0);
    const grewDeferred = y0.taxDeferredAccountBalance - 80_000;
    const grewExempt = y0.taxExemptAccountBalance - 20_000;
    expect(grewDeferred).toBeGreaterThan(0);
    expect(grewDeferred / (grewDeferred + grewExempt)).toBeCloseTo(0.8, 10);
  });

  it("does not change the destination when the filing status is removed", () => {
    // The inversion itself.
    const withStatus = runProjection(
      input({
        members: [UNCAPPED_EARNER],
        snapshot: snapshot({
          taxableAssets: 50_000,
          taxDeferredAssets: 30_000,
          taxExemptAssets: 20_000,
        }),
      }),
    );
    const withoutStatus = runProjection(
      input({
        members: [UNCAPPED_EARNER],
        snapshot: snapshot({
          taxableAssets: 50_000,
          taxDeferredAssets: 30_000,
          taxExemptAssets: 20_000,
        }),
        taxConfig: undefined,
      }),
    );

    // Taxes differ, so net savings differ — the SHARES are what must agree.
    for (let i = 0; i < withStatus.years.length; i++) {
      const a = withStatus.years[i];
      const b = withoutStatus.years[i];
      const aTotal =
        a.taxableAccountBalance + a.taxDeferredAccountBalance + a.taxExemptAccountBalance;
      const bTotal =
        b.taxableAccountBalance + b.taxDeferredAccountBalance + b.taxExemptAccountBalance;
      expect(a.taxDeferredAccountBalance / aTotal).toBeCloseTo(
        b.taxDeferredAccountBalance / bTotal,
        8,
      );
      expect(a.taxExemptAccountBalance / aTotal).toBeCloseTo(
        b.taxExemptAccountBalance / bTotal,
        8,
      );
    }
  });

  it("still conserves the investable share — the identity, kept as ONE check of seven", () => {
    const result = runProjection(
      input({
        snapshot: snapshot({
          taxableAssets: 50_000,
          taxDeferredAssets: 30_000,
          taxExemptAssets: 20_000,
        }),
      }),
    );
    const y0 = result.years[0];
    const grew =
      y0.taxableAccountBalance +
      y0.taxDeferredAccountBalance +
      y0.taxExemptAccountBalance -
      100_000;
    expect(grew).toBeCloseTo(y0.netSavings * 0.6, 6);
  });
});
