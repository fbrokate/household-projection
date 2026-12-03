/**
 * Form 8959 Part II through the projection.
 *
 * Household (constructed, hand): MFJ 2026, Texas, inflation 0. A earns W-2
 * 300,000; B has SE income 40,000 ÷ 0.9235 (Schedule SE line 6 = 40,000).
 *   · Part I = 0.9% × (300,000 − 250,000) = 450.00 — withheld by A's employer;
 *   · Part II: line 11 = max(0, 250,000 − 300,000) = 0 → line 12 = 40,000 → 360.00;
 *   · SS 6.2% × 184,500 = 11,439.00 · Medicare 1.45% × 300,000 = 4,350.00;
 *   · SE tax 15.3% × 40,000 = 6,120.00 (B has the whole wage base).
 *
 * Guards, each red by reverting its own line in `projection-engine.ts`:
 *   · the year's `ficaTax` bucket without Part II → 22,359.00, red;
 *   · `federalReturn.additionalMedicareTax` read from the TaxResult's total
 *     (Parts I + II) instead of Part I (§3101(b)(2), the part withheld) → 810.00, red;
 *   · the unanswered delivered-pay cap's WITHOUT-run read (`without.additionalMedicareParts
 *     .wages`) back to the total → the without-run's Part II 333.45 over-credited, red.
 */
import { describe, expect, it } from "vitest";
import { runProjection, type ProjectionInput, type ProjectionMember } from "../../planning/projection-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const YEAR = 2026;

function member(id: string, type: "W2_SALARY" | "SELF_EMPLOYMENT", amount: number): ProjectionMember {
  return {
    memberId: id,
    name: id,
    currentAge: 45,
    retirementAge: 65,
    currentAnnualSalary: 0,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    salaryByYear: {},
    incomeSources: [
      {
        id: `${id}-pay`,
        label: "Pay",
        type,
        annualAmount: amount,
        growthRate: 0,
        annualBonus: 0,
        startYear: null,
        endYear: null,
        amountByYear: {},
        stopsAtRetirement: true,
      },
    ],
  };
}

const INPUT = {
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
  members: [member("A", "W2_SALARY", 300_000), member("B", "SELF_EMPLOYMENT", 40_000 / 0.9235)],
  milestones: [],
  snapshot: {
    totalAssets: 1_000_000,
    totalLiabilities: 0,
    investmentAssets: 0,
    cashAssets: 1_000_000,
    currentAnnualIncome: 0,
    currentAnnualSpending: 30_000,
    assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
  },
  projectionYears: 2,
  taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "TX"),
} as ProjectionInput;

describe("Part II through the projection", () => {
  const y = runProjection(INPUT, { currentYear: YEAR }).years[0]!;

  it("the year's federal return carries §3101(b)(2)'s Additional Medicare only — Part I, 450.00", () => {
    expect(y.federalReturn.additionalMedicareTax).toBeCloseTo(450, 2);
  });

  it("the year's FICA bucket folds ALL the Additional Medicare: 11,439 + 4,350 + 450 + 360 + SE 6,120 = 22,719.00", () => {
    expect(y.ficaTax).toBeCloseTo(22_719, 2);
  });
});

/**
 * The unanswered delivered pay's credit is capped at the pay's Δ(line 24
 * − Part I), and BOTH runs subtract Part I only.
 *
 * Household (constructed, hand): MFJ 2026, Texas. A earns W-2 10,000 and $20,000 of
 * RSUs vest to A in June, delivered, the flat-rate question unanswered; B has SE
 * income 300,000 (net SE earnings 277,050; SE tax 30,912.45, half 15,456.23).
 *   · §199A's overall limit binds in both runs (QBI 284,543.78 > TI before QBI), so the
 *     pay raises taxable income by 80% of itself: 209,875.02 → 225,875.02 — 1,524.98 at
 *     22% + 14,475.02 at 24% = Δ income tax 3,809.50;
 *   · Part II: line 11 = 250,000 − 10,000 = 240,000 → 333.45; with the pay 220,000 →
 *     513.45 (Δ 180.00). Part I 0 both runs. Δ line 24 = 3,989.50;
 *   · the flat 22% withholds 4,400.00 > 3,989.50, so the cap BINDS: the credit is the
 *     payroll (SS 1,240 + Medicare 290 = 1,530.00) + 3,989.50 = 5,519.50.
 * Reading the without-run's total Additional Medicare (Parts I + II) instead of Part I
 * over-credits by its Part II: 5,852.95.
 */
describe("the unanswered pay's cap reads Part I on both runs", () => {
  const lot = {
    id: "lot-1", memberId: "A", issuerName: "Acme Inc", kind: "RSU", shares: 10_000,
    grantedOn: null, grantedMonthOnly: false, acquiredOn: null, acquiredMonthOnly: false,
    pricePaidPerShare: null, valueAtAcquisitionPerShare: null, costBasisTotal: null,
    fmv409aPerShare: null, fmv409aOn: null, election83b: null, qsbsAnswer: null,
    section1244Answer: null, vestingStartsOn: null, vestingStartsMonthOnly: false,
    vestingMonths: null, cliffMonths: null, vestingEveryMonths: null,
    exerciseWindowDays: null, sourceType: "STATED_ESTIMATE", workStates: [],
  };
  const household = (vest: boolean): ProjectionInput =>
    ({
      ...INPUT,
      members: [member("A", "W2_SALARY", 10_000), member("B", "SELF_EMPLOYMENT", 300_000)],
      milestones: vest
        ? [
            {
              name: "The vest", milestoneId: "ms-vest", type: "WINDFALL", triggerYear: YEAR,
              triggerAge: null, anchor: "YEAR", memberId: "A",
              costLines: [
                {
                  id: "pay-1", kind: "ONE_OFF_INFLOW", label: "RSUs", amount: 20_000, share: null,
                  startsAtYear: YEAR, startsAtMonth: 6, runsForMonths: null, priceYear: YEAR,
                  incomeType: "W2_SALARY", equityLotId: "lot-1", namesLot: true,
                },
              ],
            },
          ]
        : [],
      equityLots: { "lot-1": lot },
    }) as unknown as ProjectionInput;
  const a = runProjection(household(true), { currentYear: YEAR }).years[0]!;
  const b = runProjection(household(false), { currentYear: YEAR }).years[0]!;

  it("Δ line 24 3,989.50 (income tax 3,809.50 + Part II 180.00); Δ FICA bucket 1,710.00", () => {
    expect(a.federalReturn.totalTax - b.federalReturn.totalTax).toBeCloseTo(3_989.5, 2);
    expect(a.federalReturn.additionalMedicareTax - b.federalReturn.additionalMedicareTax).toBeCloseTo(0, 6);
    expect(a.ficaTax - b.ficaTax).toBeCloseTo(1_240 + 290 + 180, 2);
  });

  it("the cap binds: the credit is 1,530.00 + 3,989.50 = 5,519.50, not the 22%'s 4,400 nor 5,852.95", () => {
    expect(a.grossIncome - b.grossIncome).toBeCloseTo(5_519.5, 2);
  });
});
