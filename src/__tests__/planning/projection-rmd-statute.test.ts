/**
 * RMDs in the projection engine — the statutory age, the pool it comes out of, and the divisor
 * it is computed with.
 */
import { describe, it, expect } from "vitest";
import { runProjection, type ProjectionInput } from "../../planning/projection-engine.js";
import { RMD_TABLE } from "../../tax/tax-data.js";

/** Nothing grows, nothing is contributed. The RMD is the only moving part. */
const INERT_ASSUMPTIONS = {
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
  savingsToInvestmentsPct: 0,
};

const OPENING_TAXABLE = 100_000;
const OPENING_DEFERRED = 500_000;

function retireeAged(currentAge: number): ProjectionInput {
  return {
    assumptions: INERT_ASSUMPTIONS,
    members: [
      {
        memberId: "m1",
        name: "Retiree",
        currentAge,
        retirementAge: 65,
        currentAnnualSalary: 0,
        salaryGrowthRate: 0,
        annualBonusEstimate: 0,
        // Comfortably covers spending, so no deficit draw competes with the RMD.
        ssBenefitMonthly: 5_000,
        ssClaimingAge: 62,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    milestones: [],
    snapshot: {
      totalAssets: 600_000,
      totalLiabilities: 0,
      investmentAssets: 600_000,
      cashAssets: 0,
      currentAnnualSpending: 50_000,
      currentAnnualIncome: 60_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
      taxableAssets: OPENING_TAXABLE,
      taxDeferredAssets: OPENING_DEFERRED,
      taxExemptAssets: 0,
    },
    projectionYears: 12,
  };
}

/** The first year an RMD is actually taken, or null. */
function firstRmdYear(currentAge: number, currentYear: number) {
  const result = runProjection(retireeAged(currentAge), { currentYear });
  // Control: a deficit draw would make every pool assertion below ambiguous.
  for (const y of result.years) {
    expect(
      y.withdrawalByPool.total,
      "the fixture started drawing to cover a deficit — every pool assertion in this file is now measuring two things at once. Fix the fixture, not the assertion.",
    ).toBe(0);
  }
  return result.years.find((y) => y.rmdAmount > 0) ?? null;
}

describe("the applicable age steps with BIRTH YEAR (SECURE 2.0 §107)", () => {
  it("a household born 1959 begins at 73", () => {
    // 70 years old in 2029 → born 1959, the last birth year in the 73 band.
    const first = firstRmdYear(70, 2029);
    expect(first).not.toBeNull();
    expect(first!.age).toBe(73);
    expect(first!.year).toBe(2032);
  });

  it("a household born 1960 begins at 75 — TWO YEARS LATER, on the same ages", () => {
    // Same age, one calendar year on: born 1960, the first birth year in the 75 band.
    const first = firstRmdYear(70, 2030);
    expect(first).not.toBeNull();
    expect(first!.age).toBe(75);
    expect(first!.year).toBe(2035);
  });

  it("no distribution is taken in any year before the applicable age", () => {
    const result = runProjection(retireeAged(70), { currentYear: 2030 });
    const early = result.years.filter((y) => y.age != null && y.age < 75);
    expect(early.length).toBeGreaterThan(0); // control: the window exists
    for (const y of early) {
      expect(y.rmdAmount, `an RMD fired at age ${y.age}, before the applicable age of 75`).toBe(0);
    }
  });
});

describe("the distribution leaves the TAX-DEFERRED pool", () => {
  it("reduces tax-deferred by exactly the distribution and leaves taxable untouched", () => {
    const result = runProjection(retireeAged(70), { currentYear: 2029 });
    const rows = result.years;
    const firstIdx = rows.findIndex((y) => y.rmdAmount > 0);
    expect(firstIdx).toBeGreaterThan(0); // control: an RMD year exists, and has a predecessor

    for (let i = firstIdx; i < rows.length; i++) {
      const prev = rows[i - 1];
      const y = rows[i];
      expect(
        y.taxDeferredAccountBalance,
        `year ${y.year}: the tax-deferred pool did not fall by the distribution — the RMD is coming out of somewhere else.`,
      ).toBeCloseTo(prev.taxDeferredAccountBalance - y.rmdAmount, 6);
      expect(
        y.taxableAccountBalance,
        `year ${y.year}: the taxable pool moved. Nothing in this fixture can move it except an RMD drawn from the wrong pool.`,
      ).toBeCloseTo(OPENING_TAXABLE, 6);
    }
  });

  it("stops once the tax-deferred pool is gone, rather than distributing from thin air", () => {
    const result = runProjection(retireeAged(70), { currentYear: 2029 });
    for (const y of result.years) {
      expect(y.taxDeferredAccountBalance).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("the divisor is the Uniform Lifetime Table's, not a fallback literal", () => {
  it("year one at age 73 is the opening balance over 26.5", () => {
    const first = firstRmdYear(70, 2029)!;
    expect(RMD_TABLE[73]).toBe(26.5); // control: the table row this pins

    expect(first.rmdAmount).toBeCloseTo(18_867.9245283019, 6);
    expect(first.rmdAmount).toBeCloseTo(OPENING_DEFERRED / 26.5, 9);
  });

  it("year one at age 75 is the opening balance over 24.6 — a DIFFERENT divisor", () => {
    const first = firstRmdYear(70, 2030)!;
    expect(RMD_TABLE[75]).toBe(24.6);
    // 500,000 / 24.6 = 20,325.203252032520...
    expect(first.rmdAmount).toBeCloseTo(20_325.2032520325, 6);
  });
});
