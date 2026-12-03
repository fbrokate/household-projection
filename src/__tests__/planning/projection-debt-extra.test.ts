import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionDebt,
  type ProjectionInput,
} from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";

const CURRENT_YEAR = 2026;

const MORTGAGE: ProjectionDebt = {
  label: "Mortgage",
  balance: 300_000,
  annualRateRatio: 0.035,
  monthlyPayment: 1_800,
};
/** Higher rate, smaller balance — the avalanche must reach THIS one first. */
const CARD_LOAN: ProjectionDebt = {
  label: "Personal loan",
  balance: 12_000,
  annualRateRatio: 0.185,
  monthlyPayment: 350,
};

function input(over: {
  debts?: ProjectionDebt[];
  debtExtraMonthly?: number;
  projectionYears?: number;
} = {}): ProjectionInput {
  return {
    assumptions: defaultProjectionAssumptions(),
    members: [
      {
        memberId: "m1",
        name: "Alex",
        currentAge: 40,
        retirementAge: 65,
        currentAnnualSalary: 150_000,
        salaryGrowthRate: 0.03,
        annualBonusEstimate: 0,
        ssBenefitMonthly: 0,
        ssClaimingAge: 67,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    milestones: [],
    snapshot: {
      totalAssets: 800_000,
      totalLiabilities: (over.debts ?? [MORTGAGE, CARD_LOAN]).reduce(
        (s, d) => s + d.balance,
        0,
      ),
      investmentAssets: 400_000,
      cashAssets: 50_000,
      currentAnnualSpending: 70_000,
      currentAnnualIncome: 150_000,
      assetAllocation: {
        equities: 0.7,
        fixedIncome: 0.25,
        realEstate: 0,
        cash: 0.05,
        other: 0,
      },
      taxableAssets: 400_000,
      taxDeferredAssets: 0,
      taxExemptAssets: 0,
      debts: over.debts ?? [MORTGAGE, CARD_LOAN],
      debtExtraMonthly: over.debtExtraMonthly,
    },
    projectionYears: over.projectionYears ?? 30,
  };
}

const liabilitiesAt = (i: ProjectionInput, index: number) =>
  runProjection(i, { currentYear: CURRENT_YEAR }).years[index].totalLiabilities;

// ── 1 · Zero changes nothing ──

describe("zero is the untouched path — no household's ledger moves", () => {
  it("absent, zero and a negative all produce the IDENTICAL year series", () => {
    // `toEqual` on the whole series, not a spot check. `debtService` is a floating-point sum;
    // a re-associated sum differs in the last ulp, and the spot check would not see it.
    const absent = runProjection(input(), { currentYear: CURRENT_YEAR });
    for (const extra of [0, -50]) {
      const other = runProjection(input({ debtExtraMonthly: extra }), {
        currentYear: CURRENT_YEAR,
      });
      expect(other.years, String(extra)).toEqual(absent.years);
      expect(other.summary, String(extra)).toEqual(absent.summary);
    }
  });

  it("a household with NO amortising debt is untouched whatever the dial says", () => {
    const none = runProjection(input({ debts: [] }), { currentYear: CURRENT_YEAR });
    const paying = runProjection(input({ debts: [], debtExtraMonthly: 500 }), {
      currentYear: CURRENT_YEAR,
    });
    expect(paying.years).toEqual(none.years);
  });

  it("a non-finite amount is a PRODUCER defect and throws, rather than NaN-ing the curve", () => {
    // `Math.max(0, NaN)` is NaN, and NaN propagates through every subsequent year and
    // serialises to a curve of JSON nulls behind a plausible year-one figure.
    expect(() =>
      runProjection(input({ debtExtraMonthly: Number.NaN }), { currentYear: CURRENT_YEAR }),
    ).toThrow(/debtExtraMonthly/);
  });
});

// ── 2 · The avalanche ──

describe("the extra retires debt faster, highest rate first", () => {
  it("pays the balance down further than the schedule alone", () => {
    const scheduled = liabilitiesAt(input(), 2);
    const extra = liabilitiesAt(input({ debtExtraMonthly: 500 }), 2);
    expect(extra).toBeLessThan(scheduled);

    expect(scheduled - extra).toBeGreaterThan(CARD_LOAN.balance);
    expect(scheduled - extra).toBeLessThan(500 * 36 + CARD_LOAN.balance);
  });

  it("reaches the HIGHEST-RATE debt first — not the biggest, not the first listed", () => {
    const withExtra = runProjection(input({ debtExtraMonthly: 500 }), {
      currentYear: CURRENT_YEAR,
    });
    const mortgageOnly = runProjection(
      input({ debts: [MORTGAGE], debtExtraMonthly: 0 }),
      { currentYear: CURRENT_YEAR },
    );

    expect(withExtra.years[2].totalLiabilities).toBeLessThan(
      mortgageOnly.years[2].totalLiabilities,
    );
    // …and the interest paid falls, which is the point of paying the dear one first.
    const totalInterest = (r: ReturnType<typeof runProjection>) =>
      r.years.reduce((s, y) => s + y.debtInterest, 0);
    expect(totalInterest(withExtra)).toBeLessThan(
      totalInterest(runProjection(input(), { currentYear: CURRENT_YEAR })),
    );
  });

  it("CASCADES to the next debt once one is retired, rather than being lost", () => {
    // A $2,000/mo extra clears the $12,000 loan inside the first year with money to spare. If
    // the remainder were dropped, the mortgage would track its own schedule exactly.
    const cascading = liabilitiesAt(input({ debtExtraMonthly: 2_000 }), 1);
    const mortgageAlone = liabilitiesAt(input({ debts: [MORTGAGE] }), 1);
    expect(cascading).toBeLessThan(mortgageAlone);
  });

  it("never overpays a debt into a negative balance", () => {
    const r = runProjection(
      input({ debts: [CARD_LOAN], debtExtraMonthly: 5_000 }),
      { currentYear: CURRENT_YEAR },
    );
    for (const y of r.years) {
      expect(y.totalLiabilities, String(y.year)).toBeGreaterThanOrEqual(0);
    }
    // And it is genuinely paid off inside the first year, not merely floored.
    expect(r.years[1].totalLiabilities).toBe(0);
  });

  it("the debt service CHARGED includes the extra — it is money that left", () => {
    const scheduled = runProjection(input(), { currentYear: CURRENT_YEAR });
    const extra = runProjection(input({ debtExtraMonthly: 500 }), {
      currentYear: CURRENT_YEAR,
    });
    // $6,000 of extra in year one, on top of the same scheduled payments.
    expect(extra.years[0].debtService - scheduled.years[0].debtService).toBeCloseTo(
      6_000,
      6,
    );
  });
});

describe("the freed scheduled payment is NOT rolled into the extra", () => {
  it("the extra stays exactly what the household said, after a debt retires", () => {
    const both = runProjection(input({ debtExtraMonthly: 500 }), {
      currentYear: CURRENT_YEAR,
    });
    const loanYears = both.years.findIndex((y) => y.debtService < 1_800 * 12 + 6_000 + 1);
    expect(loanYears).toBeGreaterThan(0);
    // From the first full year after the loan retires, debt service is exactly the mortgage
    // payment plus the stated extra — no rolled-in $350.
    const settled = both.years[loanYears + 1];
    expect(settled.debtService).toBeCloseTo(1_800 * 12 + 6_000, 6);
  });
});
