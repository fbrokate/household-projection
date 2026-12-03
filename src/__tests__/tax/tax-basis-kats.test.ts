import { describe, it, expect } from "vitest";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import { resolveTaxBasis } from "../../tax/tax-basis.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
} from "../../planning/projection-engine.js";
import { statedTaxBasis } from "./fixtures/stated-tax-basis.js";

// These are kat constants, not the seed — stated here so nobody chases them.
const ALEX = 148_800;
const SAM = 129_600;
const WAGES = ALEX + SAM; // 278,400 — the KAT's wage base, not dual-earner's deposits

// ── (A) the hand arithmetic ───────────────────────────────────────────────────
//
// FEDERAL (Rev. Proc. 2024-40 brackets; OBBBA standard deduction, MFJ)
//   AGI 278,400 − standard deduction 31,500 = taxable 246,900
//   10% ×  23,850                         =  2,385.00
//   12% × (96,950 − 23,850)   =  73,100   =  8,772.00
//   22% × (206,700 − 96,950)  = 109,750   = 24,145.00
//   24% × (246,900 − 206,700) =  40,200   =  9,648.00
//                                  income tax 44,950.00
//   AMT: 26% × (278,400 AMTI − 137,000 exemption) = 36,764 < 44,950 → 0
//   Additional Medicare: (278,400 − 250,000) × 0.9% = 255.60 (on Form 1040)
//   federalTotalTax = 44,950.00 + 255.60                     = 45,205.60
const FEDERAL_INCOME_TAX = 44_950.0;
const FEDERAL_TOTAL = 45_205.6;
// NEW YORK (IT-201-I 2025, MFJ)
//   NY AGI 278,400 − NY standard deduction 16,050 = NY taxable 262,350
//   Rate schedule:
//     4.00% × 17,150                       =    686.00
//     4.50% × (23,600 − 17,150)  =  6,450  =    290.25
//     5.25% × (27,900 − 23,600)  =  4,300  =    225.75
//     5.50% × (161,550 − 27,900) = 133,650 =  7,350.75
//     6.00% × (262,350 − 161,550) = 100,800 = 6,048.00
//                                   schedule 14,600.75
//   NY AGI > $107,650 and taxable in the $161,550–$323,200 band → worksheet:
//     + recapture base 333 + incremental benefit 807 × min(278,400 − 161,550, 50,000)/50,000 (= 1)
//   NY tax = 14,600.75 + 333 + 807                           = 15,740.75
//   (check: a flat 6% of 262,350 = 15,741 — full recapture at this AGI)
const NY_TAX = 15_740.75;
// New york city (NYC Admin. Code §11-1701, MFJ schedule, base = NY taxable 262,350)
//   3.078% × 21,600 = 664.848 · 3.762% × 23,400 = 880.308 · 3.819% × 45,000 = 1,718.55
//   3.876% × (262,350 − 90,000) = 172,350 × 0.03876 = 6,680.286
//   NYC tax                                                  = 9,943.992
const NYC_TAX = 9_943.992;
// FICA (per earner; both under the 176,100 base)
//   Social Security 6.2% × 278,400 = 17,260.80 · Medicare 1.45% × 278,400 = 4,036.80
//   ficaTax = 17,260.80 + 4,036.80 + 255.60 (Additional Medicare) = 21,553.20
const FICA = 21_553.2;
// totalTax = federalTotalTax + NY + NYC + SS + Medicare
//          = 45,205.60 + 15,740.75 + 9,943.992 + 17,260.80 + 4,036.80 = 92,187.942
const TOTAL = 92_187.942;

const NY_NYC_MFJ = statedTaxBasis("MARRIED_FILING_JOINTLY", "NY", "NYC");

describe("(A) two-earner MFJ in NY + NYC, TY2025 — every leg from the statute", () => {
  const r = computeAnnualTax(
    {
      ...emptyTaxableIncome(),
      w2Wages: WAGES,
      earners: [
        { w2Wages: ALEX, selfEmploymentIncome: 0 },
        { w2Wages: SAM, selfEmploymentIncome: 0 },
      ],
    },
    NY_NYC_MFJ.filingStatus,
    NY_NYC_MFJ.stateCode,
    2025,
    undefined,
    NY_NYC_MFJ.cityCode,
  );

  it("federal income tax 44,950.00; federal total 45,205.60", () => {
    expect(r.federalIncomeTax).toBeCloseTo(FEDERAL_INCOME_TAX, 2);
    expect(r.federalTotalTax).toBeCloseTo(FEDERAL_TOTAL, 2);
  });
  it("New York 15,740.75", () => expect(r.stateTax).toBeCloseTo(NY_TAX, 2));
  it("New York City 9,943.99", () => expect(r.cityTax).toBeCloseTo(NYC_TAX, 2));
  it("FICA 21,553.20", () => expect(r.ficaTax).toBeCloseTo(FICA, 2));
  it("total 92,187.94", () => expect(r.totalTax).toBeCloseTo(TOTAL, 2));
});

// ── (B) the projection reads the same basis ─────────────────────────────────

const ZERO_RETURNS = {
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

function earner(id: string, salary: number, age = 35, retirementAge = 95): ProjectionMember {
  return {
    memberId: id,
    name: id,
    currentAge: age,
    retirementAge,
    currentAnnualSalary: salary,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    salaryByYear: {},
    incomeSources: [],
  };
}

function twoEarners(taxConfig: ProjectionInput["taxConfig"]): ProjectionInput {
  return {
    assumptions: ZERO_RETURNS,
    members: [earner("alex", ALEX), earner("sam", SAM)],
    milestones: [],
    snapshot: {
      totalAssets: 0,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 0,
      currentAnnualSpending: 80_000,
      currentAnnualIncome: WAGES,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
    },
    projectionYears: 2,
    taxConfig,
  };
}

describe("(B) one basis, two readers — the projection's year-1 tax IS the hand figure", () => {
  it("year 1 (2025) totalTax = 92,187.94, the city included", () => {
    const y1 = runProjection(twoEarners(NY_NYC_MFJ), { currentYear: 2025 }).years[0];
    expect(y1.year).toBe(2025);
    expect(y1.totalTax).toBeCloseTo(TOTAL, 2);
    expect(y1.stateTax).toBeCloseTo(NY_TAX, 2);
  });
});

describe("a retiree's deferred draw is grossed up at the NYC-inclusive rate", () => {
  const NEED = 120_000;
  const year = 2025;
  const input: ProjectionInput = {
    assumptions: ZERO_RETURNS,
    // Retired, below RMD age, no Social Security: the whole need is a deferred draw.
    members: [earner("ada", 0, 70, 65), earner("chidi", 0, 70, 65)],
    milestones: [],
    snapshot: {
      totalAssets: 3_000_000,
      totalLiabilities: 0,
      investmentAssets: 3_000_000,
      cashAssets: 0,
      currentAnnualSpending: NEED,
      currentAnnualIncome: 1, // a known household (completeness); no income is taxed
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
      taxableAssets: 0,
      taxDeferredAssets: 3_000_000,
      taxExemptAssets: 0,
    },
    projectionYears: 2,
    taxConfig: NY_NYC_MFJ,
  };

  /** Independent solve: the draw D with D − tax(D) = NEED, by bisection. */
  function solvedDraw(cityCode: string | null): number {
    const tax = (d: number) =>
      computeAnnualTax({ ...emptyTaxableIncome(), pensionIncome: d }, "MARRIED_FILING_JOINTLY", "NY", year, undefined, cityCode)
        .totalTax;
    let lo = NEED;
    let hi = NEED * 3;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2;
      if (mid - tax(mid) < NEED) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  it("the engine's deferred draw nets exactly the need after NY AND NYC tax", () => {
    const y1 = runProjection(input, { currentYear: year }).years[0];
    const withCity = solvedDraw("NYC");
    const withoutCity = solvedDraw(null);

    expect(withCity - withoutCity).toBeGreaterThan(1_000);
    expect(y1.withdrawalByPool.taxDeferred).toBeCloseTo(withCity, 0);
    expect(y1.totalTax).toBeCloseTo(withCity - NEED, 0);
  });
});

describe("a retiree's taxable (brokerage) draw is grossed up at the NYC-inclusive rate", () => {
  const NEED = 120_000;
  const year = 2025;
  const input: ProjectionInput = {
    assumptions: ZERO_RETURNS,
    members: [earner("ada", 0, 70, 65), earner("chidi", 0, 70, 65)],
    milestones: [],
    snapshot: {
      totalAssets: 3_000_000,
      totalLiabilities: 0,
      investmentAssets: 3_000_000,
      cashAssets: 0,
      currentAnnualSpending: NEED,
      currentAnnualIncome: 1,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
      taxableAssets: 3_000_000,
      taxDeferredAssets: 0,
      taxExemptAssets: 0,
      taxableBasisRatio: 0, // every dollar sold is gain
    },
    projectionYears: 2,
    taxConfig: NY_NYC_MFJ,
  };

  function solvedGainDraw(cityCode: string | null): number {
    const tax = (d: number) =>
      computeAnnualTax(
        { ...emptyTaxableIncome(), longTermCapitalGains: d },
        "MARRIED_FILING_JOINTLY",
        "NY",
        year,
        undefined,
        cityCode,
      ).totalTax;
    let lo = NEED;
    let hi = NEED * 3;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2;
      if (mid - tax(mid) < NEED) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  it("the engine's taxable draw nets exactly the need after NY AND NYC tax on the gain", () => {
    const y1 = runProjection(input, { currentYear: year }).years[0];
    const withCity = solvedGainDraw("NYC");
    const withoutCity = solvedGainDraw(null);
    expect(withCity - withoutCity).toBeGreaterThan(1_000);
    expect(y1.unfundedShortfall).toBeCloseTo(0, 0);
    expect(y1.withdrawalByPool.taxable).toBeCloseTo(withCity, 0);
    expect(y1.totalTax).toBeCloseTo(withCity - NEED, 0);
  });
});

// ── (D) stated vs defaulted, when the derivation agrees ──────────────────────

describe("(D) a DEFAULTED MFJ runs identical to a STATED MFJ (a stated spouse, no status)", () => {
  it("identical years; only the basis says how it was arrived at", () => {
    const now = new Date("2026-09-14T12:00:00Z");

    const adult = { isDependent: false, relationship: "SELF", dateOfBirth: new Date("1990-01-01") };
    const spouse = { isDependent: false, relationship: "SPOUSE", dateOfBirth: new Date("1990-01-01") };
    const defaulted = resolveTaxBasis({
      taxFilingStatus: null,
      taxState: "NY",
      taxCity: "NYC",
      members: [adult, spouse],
      plansMarriage: false,
      now,
    });
    expect(defaulted.filing).toBe("DEFAULTED");
    expect(defaulted.filingStatus).toBe("MARRIED_FILING_JOINTLY");
    const a = runProjection(twoEarners(defaulted), { currentYear: 2026 });
    const b = runProjection(twoEarners(NY_NYC_MFJ), { currentYear: 2026 });
    expect(a.years).toEqual(b.years);
    expect(a.summary).toEqual(b.summary);
  });
});
