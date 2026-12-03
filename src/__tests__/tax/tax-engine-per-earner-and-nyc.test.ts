import { describe, it, expect } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
} from "../../planning/projection-engine.js";
import { statedTaxBasis } from "./fixtures/stated-tax-basis.js";

const Y = 2025;
const wages = (w2Wages: number, extra: Partial<TaxableIncome> = {}): TaxableIncome => ({
  ...emptyTaxableIncome(),
  w2Wages,
  ...extra,
});

// ── (a) Social Security wage base — per earner ──

describe("the Social Security wage base caps EACH earner, not the household", () => {
  // Two earners, both under the base: every dollar is SS-taxable.
  //   SS        = (148,800 + 129,600) × 6.2%        = 278,400 × 0.062 = 17,260.80
  //   Medicare  = 278,400 × 1.45%                                      =  4,036.80
  //   Addl Med  = (278,400 − 250,000) × 0.9%                           =    255.60
  //   ficaTax                                                          = 21,553.20
  const twoEarners = wages(278_400, {
    earners: [
      { w2Wages: 148_800, selfEmploymentIncome: 0 },
      { w2Wages: 129_600, selfEmploymentIncome: 0 },
    ],
  });

  it("two earners under the base: SS on all 278,400 → FICA 21,553.20", () => {
    const r = computeAnnualTax(twoEarners, "MARRIED_FILING_JOINTLY", null, Y);
    expect(r.ficaTax).toBeCloseTo(21_553.2, 2);
  });

  it("the same wages with no earner split stay on the household-total path (one base)", () => {
    // SS = min(278,400, 176,100) × 6.2% = 10,918.20; + 4,036.80 + 255.60 = 15,210.60
    const r = computeAnnualTax(wages(278_400), "MARRIED_FILING_JOINTLY", null, Y);
    expect(r.ficaTax).toBeCloseTo(15_210.6, 2);
  });

  it("one earner over the base is capped alone: 176,100 × 6.2% + 50,000 × 6.2%", () => {
    //   SS       = 10,918.20 + 3,100.00                 = 14,018.20
    //   Medicare = 250,000 × 1.45%                      =  3,625.00
    //   Addl Med = (250,000 − 250,000) × 0.9%           =      0.00
    const r = computeAnnualTax(
      wages(250_000, {
        earners: [
          { w2Wages: 200_000, selfEmploymentIncome: 0 },
          { w2Wages: 50_000, selfEmploymentIncome: 0 },
        ],
      }),
      "MARRIED_FILING_JOINTLY",
      null,
      Y,
    );
    expect(r.ficaTax).toBeCloseTo(17_643.2, 2);
  });

  it("a spouse's self-employment room is the base less HER OWN wages, not the household's", () => {
    // Earner A: W-2 200,000. Earner B: SE 12,000, no wages.
    //   SE taxable (B) = 12,000 × 92.35%              = 11,082.00
    //   SE SS  (B)     = min(11,082, 176,100 − 0) × 12.4% = 1,374.168
    //   SE Med (B)     = 11,082 × 2.9%                  =   321.378
    //   SE tax                                          = 1,695.546
    // Household path: room = max(0, 176,100 − 200,000) = 0 → SE tax 321.378.
    const perEarner = computeAnnualTax(
      wages(200_000, {
        selfEmploymentIncome: 12_000,
        earners: [
          { w2Wages: 200_000, selfEmploymentIncome: 0 },
          { w2Wages: 0, selfEmploymentIncome: 12_000 },
        ],
      }),
      "MARRIED_FILING_JOINTLY",
      null,
      Y,
    );
    expect(perEarner.selfEmploymentTax).toBeCloseTo(1_695.546, 3);

    const household = computeAnnualTax(
      wages(200_000, { selfEmploymentIncome: 12_000 }),
      "MARRIED_FILING_JOINTLY",
      null,
      Y,
    );
    expect(household.selfEmploymentTax).toBeCloseTo(321.378, 3);
  });

  it("household dollars the earner entries do not account for are ONE further earner", () => {
    // Entries cover 100,000 of 300,000 wages. Remainder 200,000 is its own earner:
    //   SS = 100,000 × 6.2% + 176,100 × 6.2% = 6,200 + 10,918.20 = 17,118.20
    //   Med = 300,000 × 1.45% = 4,350; Addl = 50,000 × 0.9% = 450
    const r = computeAnnualTax(
      wages(300_000, { earners: [{ w2Wages: 100_000, selfEmploymentIncome: 0 }] }),
      "MARRIED_FILING_JOINTLY",
      null,
      Y,
    );
    expect(r.ficaTax).toBeCloseTo(21_918.2, 2);
  });
});

// ── (b) NYC — statutory base, own schedules, unindexed ──

describe("NYC resident tax on NY taxable income, NYC's own schedule", () => {
  it("MFJ, 278,400 wages (dual-earner's shape): NYC 9,943.99, not the old 10,541.12", () => {
    // NY taxable income = 278,400 − 16,050 = 262,350
    //   3.078% × 21,600                    =    664.848
    //   3.762% × (45,000 − 21,600) = 23,400 =    880.308
    //   3.819% × (90,000 − 45,000) = 45,000 =  1,718.550
    //   3.876% × (262,350 − 90,000) = 172,350 = 6,680.286
    //                                        ------------
    //   NYC                                   =  9,943.992
    // Old shape: federal AGI 278,400 on doubled single bands =
    //   738.72 + 978.12 + 1,909.50 + 178,400 × 3.876% (6,914.784) = 10,541.124
    const r = computeAnnualTax(wages(278_400), "MARRIED_FILING_JOINTLY", "NY", Y, undefined, "NYC");
    expect(r.cityTax).toBeCloseTo(9_943.992, 2);
  });

  it("head of household has its own bands (14,400 / 30,000 / 60,000) on the NY walk's base", () => {
    const r = computeAnnualTax(wages(100_000), "HEAD_OF_HOUSEHOLD", "NY", Y, undefined, "NYC");
    expect(r.cityTax).toBeCloseTo(3_292.092, 2);
  });

  // Was Escalated to fin: the statute's NY HOH standard deduction is 11,200 (NY Tax Law
  // §614(c)). Row 304 gave `STATE_TAX_RULES.NY` its `hohStandardDeduction`, so this passes —
  // flipped from `it.fails` to `it`.
  it("statute: HOH, 100,000 → NY taxable 88,800 → NYC 3,292.09", () => {
    //   14,400 × 3.078% = 443.232; 15,600 × 3.762% = 586.872;
    //   30,000 × 3.819% = 1,145.70; 28,800 × 3.876% = 1,116.288 → 3,292.092
    const r = computeAnnualTax(wages(100_000), "HEAD_OF_HOUSEHOLD", "NY", Y, undefined, "NYC");
    expect(r.cityTax).toBeCloseTo(3_292.092, 2);
  });

  it("qualifying surviving spouse files on the MFJ schedule; MFS on the single one", () => {
    const mfj = computeAnnualTax(wages(278_400), "MARRIED_FILING_JOINTLY", "NY", Y, undefined, "NYC");
    const qss = computeAnnualTax(wages(278_400), "QUALIFYING_WIDOW", "NY", Y, undefined, "NYC");
    expect(qss.cityTax).toBeCloseTo(mfj.cityTax, 6);
    // MFS: NY taxable = 100,000 − 8,000 = 92,000 → the single schedule's 3,441.09
    const mfs = computeAnnualTax(wages(100_000), "MARRIED_FILING_SEPARATELY", "NY", Y, undefined, "NYC");
    expect(mfs.cityTax).toBeCloseTo(3_441.09, 2);
  });

  it("the bands are NOT indexed: a 2040 return uses the same 21,600 / 45,000 / 90,000", () => {
    const year = 2040;
    const nyTaxable = 400_000 - 16_050;
    const expected =
      21_600 * 0.03078 + 23_400 * 0.03762 + 45_000 * 0.03819 + (nyTaxable - 90_000) * 0.03876;
    const r = computeAnnualTax(wages(400_000), "MARRIED_FILING_JOINTLY", "NY", year, undefined, "NYC");
    expect(r.cityTax).toBeCloseTo(expected, 2);
  });
});

// ── The projection passes per-earner wages ──

function member(id: string, salary: number): ProjectionMember {
  return {
    memberId: id,
    name: id,
    currentAge: 35,
    retirementAge: 95,
    currentAnnualSalary: salary,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    salaryByYear: {},
    incomeSources: [],
  };
}

function twoEarnerInput(): ProjectionInput {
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
      retirementSpendingPct: 1,
      spendingGrowthRate: 0,
      savingsToInvestmentsPct: 0,
    },
    members: [member("alex", 148_800), member("sam", 129_600)],
    milestones: [],
    snapshot: {
      totalAssets: 0,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 0,
      currentAnnualSpending: 60_000,
      currentAnnualIncome: 278_400,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
    },
    projectionYears: 2,
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", null),
  };
}

describe("in the projection — each member's wages are their own earner", () => {
  it("year 1 FICA on 148,800 + 129,600 is 21,553.20 (SS on every dollar)", () => {
    const y1 = runProjection(twoEarnerInput()).years[0];
    // Both earners under any year's base, no investment income → NIIT 0, SE 0.
    expect(y1.ficaTax).toBeCloseTo(21_553.2, 2);
  });
});
