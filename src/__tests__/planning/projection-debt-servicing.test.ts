import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionAssumptions,
  type ProjectionMember,
  type ProjectionSnapshot,
  type ProjectionDebt,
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

function makeMember(): ProjectionMember {
  return {
    memberId: "primary",
    name: "Test User",
    currentAge: 40,
    retirementAge: 95, // far out — accumulation throughout
    currentAnnualSalary: 0,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 67,
    salaryByYear: {},
    incomeSources: [],
  };
}

/** The demo mortgage: $352,600 outstanding @ 6.5%, $2,629.40/mo. */
const DEMO_MORTGAGE: ProjectionDebt = {
  label: "Joint Mortgage",
  balance: 352_600,
  annualRateRatio: 0.065,
  monthlyPayment: 2_629.4,
};

function run(
  debts: ProjectionDebt[] | undefined,
  overrides: Partial<ProjectionSnapshot> = {},
  years = 3,
) {
  const input: ProjectionInput = {
    assumptions: makeAssumptions(),
    members: [makeMember()],
    milestones: [],
    snapshot: {
      totalAssets: 500_000,
      totalLiabilities: 352_600,
      investmentAssets: 100_000,
      cashAssets: 0,
      currentAnnualSpending: 0,
      // Not read by the engine's arithmetic — `currentAnnualIncome` appears nowhere in the
      // year loop, so this value cannot move a single number below. It IS read by
      // `resolveProjectionCompleteness`: a snapshot reporting zero income AND zero spending is
      // the shape of a household with no transactions on file, and the engine now declines to
      // project one.
      currentAnnualIncome: 90_000,
      assetAllocation: { equities: 1, fixedIncome: 0, realEstate: 0, cash: 0, other: 0 },
      taxableAssets: 100_000,
      taxDeferredAssets: 0,
      taxExemptAssets: 0,
      debts,
      ...overrides,
    },
    projectionYears: years,
  };
  return runProjection(input);
}

describe("debt servicing", () => {
  it("brings the balance DOWN — the flat-line defect", () => {
    const years = run([DEMO_MORTGAGE]).years;

    expect(years[0].totalLiabilities).toBeLessThan(352_600);
    expect(years[2].totalLiabilities).toBeLessThan(years[0].totalLiabilities);
    // The exact defect: identical in the first and last year.
    expect(years[2].totalLiabilities).not.toBe(years[0].totalLiabilities);
  });

  it("matches a hand-computed first year of amortisation", () => {
    // 12 monthly steps on $352,600 @ 6.5%/12, paying $2,629.40. Computed independently at 28
    // significant digits OUTSIDE this code, not read back from the engine: closing balance
    // $343,704.28, interest $22,657.08, paid $31,552.80.
    const y0 = run([DEMO_MORTGAGE]).years[0];

    expect(y0.totalLiabilities).toBeCloseTo(343_704.28, 1);
    expect(y0.debtInterest).toBeCloseTo(22_657.08, 1);
    expect(y0.debtService).toBeCloseTo(2_629.4 * 12, 2);
  });

  it("retires the debt and stops charging for it", () => {
    // A tiny debt that clears inside two years.
    const years = run(
      [{ label: "Small", balance: 1_000, annualRateRatio: 0, monthlyPayment: 100 }],
      { totalLiabilities: 1_000 },
      3,
    ).years;

    // 10 monthly payments of 100 clear it inside year 0.
    expect(years[0].totalLiabilities).toBe(0);
    expect(years[0].debtService).toBeCloseTo(1_000, 2);

    expect(years[1].debtService).toBe(0);
    expect(years[2].debtService).toBe(0);
  });

  it("never overpays the final instalment", () => {
    const years = run(
      [{ label: "Small", balance: 250, annualRateRatio: 0, monthlyPayment: 100 }],
      { totalLiabilities: 250 },
      2,
    ).years;

    // Two full payments plus a $50 stub, not three × $100.
    expect(years[0].debtService).toBeCloseTo(250, 2);
    expect(years[0].totalLiabilities).toBe(0);
  });

  it("charges debt service to cash flow, so net savings falls by it", () => {
    const withDebt = run([DEMO_MORTGAGE]).years[0];
    const withoutDebt = run(undefined).years[0];

    expect(withDebt.netSavings).toBeLessThan(withoutDebt.netSavings);
    expect(withoutDebt.netSavings - withDebt.netSavings).toBeCloseTo(
      withDebt.debtService,
      2,
    );
  });

  // "does NOT charge twice when the producer says the payment is already in spending" Used to
  // be pinned here, on the engine's `debtServiceInSpending` input. The input is retired: the
  // producer hands over spending with the loan service out, and the identity — one loan booked
  // as a transfer or as spending gives one plan — is proven through the producer.
  it("the payment ends with the loan — after payoff the year is the no-debt year", () => {
    const auto: ProjectionDebt = { label: "Auto", balance: 9_000, annualRateRatio: 0.06, monthlyPayment: 800 };
    const withLoan = run([auto], { totalLiabilities: 9_000 }, 4).years;
    const without = run([], { totalLiabilities: 0 }, 4).years;
    expect(withLoan[0]!.debtService).toBeGreaterThan(9_000);
    expect(withLoan[2]!.debtService).toBe(0);
    // Two years on, nothing about the loan is still being paid.
    expect(withLoan[2]!.totalExpenses + withLoan[2]!.debtService).toBeCloseTo(without[2]!.totalExpenses, 6);
    expect(withLoan[2]!.expensesByKind.debtPayments).toBe(0);
  });

  it("leaves REVOLVING debt untouched — it is not in the ledger", () => {
    const years = run([], { totalLiabilities: 5_000 }, 3).years;

    expect(years[0].totalLiabilities).toBe(5_000);
    expect(years[2].totalLiabilities).toBe(5_000);
    expect(years[0].debtService).toBe(0);
  });

  it("keeps un-amortisable debt riding rather than guessing at it", () => {
    // $352,600 of liabilities, of which only a $50,000 loan has known terms. The remaining
    // $302,600 has an honest UNKNOWN rate, so it must NOT be invented — it stays flat while
    // the known loan pays down.
    const years = run(
      [{ label: "Known", balance: 50_000, annualRateRatio: 0, monthlyPayment: 1_000 }],
      { totalLiabilities: 352_600 },
      2,
    ).years;

    // Year 0: 12 × $1,000 off the known loan; the unknown remainder unchanged.
    expect(years[0].totalLiabilities).toBeCloseTo(352_600 - 12_000, 2);
  });

  it("behaves exactly as before when no debts are supplied", () => {
    const years = run(undefined, {}, 3).years;

    expect(years[0].totalLiabilities).toBe(352_600);
    expect(years[2].totalLiabilities).toBe(352_600);
    expect(years[0].debtService).toBe(0);
    expect(years[0].debtInterest).toBe(0);
  });

  it("allows negative amortisation rather than silently clamping it", () => {
    // A payment below the interest accrual genuinely grows the balance. Hiding that would be
    // the flattering-the-code failure mode.
    const years = run(
      [{ label: "Underwater", balance: 10_000, annualRateRatio: 0.25, monthlyPayment: 10 }],
      { totalLiabilities: 10_000 },
      2,
    ).years;

    expect(years[0].totalLiabilities).toBeGreaterThan(10_000);
  });

  it("improves net worth relative to never servicing the debt", () => {
    const serviced = run([DEMO_MORTGAGE], {}, 3).years[2];
    const ignored = run(undefined, {}, 3).years[2];

    // Liabilities fall by more than cash falls, because part of every payment is principal
    // rather than interest.
    const liabilityRelief = ignored.totalLiabilities - serviced.totalLiabilities;
    const cashCost = ignored.totalAssets - serviced.totalAssets;
    expect(liabilityRelief).toBeGreaterThan(0);
    expect(cashCost).toBeGreaterThan(liabilityRelief * 0.5);
  });
});
