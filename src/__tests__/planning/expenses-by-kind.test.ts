/**
 * The year's outflow in four slices, and the identity that binds them.
 *
 * `ProjectionYear.expensesByKind` is the engine's own arithmetic EXPOSED. Before it existed
 * the Expenses lens could only get its goals slice by running the whole engine a SECOND time
 * with every milestone removed and subtracting, and the one-off half of that slice by
 * replaying the engine's trigger-year rule over the milestone list.
 */

import { describe, it, expect } from "vitest";
import { applyCostLinesForYear, linePricingFor } from "../../planning/cost-lines.js";
import { milestoneFromImpact } from "../../planning/cost-lines.js";
import { runProjection, type ProjectionInput } from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const CURRENT_YEAR = 2026;

/**
 * A household whose arithmetic can be done in the head: no inflation, no real spending growth,
 * no market return, every dollar of saving invested.
 *
 * The rates are zeroed so the KAT below is HAND-verified rather than transcribed from a run.
 */
function flatAssumptions() {
  return {
    ...defaultProjectionAssumptions(),
    inflationRate: 0,
    spendingGrowthRate: 0,
    returnUsLargeCap: 0,
    returnUsSmallCap: 0,
    returnIntlDeveloped: 0,
    returnEmergingMarkets: 0,
    returnUsAggregateBonds: 0,
    returnRealEstate: 0,
    returnCash: 0,
    returnListedReits: 0,
    savingsToInvestmentsPct: 1,
  };
}

function input(over: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: defaultProjectionAssumptions(),
    members: [
      {
        memberId: "m1",
        name: "Alex",
        currentAge: 40,
        retirementAge: 65,
        currentAnnualSalary: 200_000,
        salaryGrowthRate: 0,
        ssBenefitMonthly: 0,
        ssClaimingAge: 67,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    snapshot: {
      totalAssets: 100_000,
      totalLiabilities: 0,
      investmentAssets: 100_000,
      taxableAssets: 100_000,
      taxDeferredAssets: 0,
      taxExemptAssets: 0,
      cashAssets: 0,
      currentAnnualIncome: 200_000,
      currentAnnualSpending: 100_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    },
    projectionYears: 3,
    milestones: [],
    ...over,
  } as ProjectionInput;
}

/** `Σ ms.oneTimeCost` for the milestones the engine fires in `year`. */
function oneTimeCostFor(inp: ProjectionInput, year: number): number {
  const age0 = inp.members[0]?.currentAge ?? null;
  let total = 0;
  for (const ms of inp.milestones) {
    const msYear =
      ms.triggerYear ??
      (ms.triggerAge != null && age0 != null ? CURRENT_YEAR + (ms.triggerAge - age0) : null);
    // Read from the lines.
    total += applyCostLinesForYear(
      ms.costLines,
      ms.triggerYear,
      msYear,
      year,
      undefined,
      linePricingFor(ms.type, inp.assumptions.inflationRate, CURRENT_YEAR),
    ).oneTimeCost;
  }
  return total;
}

// `additionalDebtService(y, inSpending)` Used to sit here — the engine charged only
// `debtService − credit` on top of spending. The credit is retired: the ledger charges every
// payment, so the identity reads `debtService`.

/** Every term is dollars; a cent of drift is float, a dollar of drift is a defect. */
const CENT = 0.01;

const LOANS = [
  { label: "Mortgage", balance: 320_000, annualRateRatio: 0.065, monthlyPayment: 2_400 },
  { label: "Auto", balance: 18_000, annualRateRatio: 0.079, monthlyPayment: 460 },
];

const MILESTONES = [
  milestoneFromImpact({
    name: "Baby",
    type: "FAMILY",
    triggerYear: 2028,
    triggerAge: null,
    oneTimeCost: 8_000,
    oneTimeWindfall: null,
    monthlyIncomeChange: null,
    monthlyExpenseChange: 500,
    assetChange: null,
    liabilityChange: null,
    durationMonths: null,
  }),
  milestoneFromImpact({
    name: "Home purchase",
    type: "HOME",
    triggerYear: 2029,
    triggerAge: null,
    oneTimeCost: 35_000,
    oneTimeWindfall: null,
    monthlyIncomeChange: null,
    monthlyExpenseChange: null,
    assetChange: 350_000,
    liabilityChange: 300_000,
    durationMonths: null,
  }),
  milestoneFromImpact({
    name: "Inheritance",
    type: "WINDFALL",
    triggerYear: 2030,
    triggerAge: null,
    oneTimeCost: null,
    oneTimeWindfall: 120_000,
    monthlyIncomeChange: null,
    monthlyExpenseChange: null,
    assetChange: null,
    liabilityChange: null,
    durationMonths: null,
  }),
];

describe("ProjectionYear.expensesByKind", () => {
  it("living + goals + debtPayments + taxes = totalExpenses + additionalDebtService + oneTimeCost + totalTax, in EVERY year", () => {
    const inp = input({
      projectionYears: 40,
      milestones: MILESTONES,
      taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "CA"),
      snapshot: {
        ...input().snapshot,
        totalAssets: 1_400_000,
        totalLiabilities: LOANS.reduce((s, d) => s + d.balance, 0),
        investmentAssets: 900_000,
        taxableAssets: 300_000,
        taxDeferredAssets: 500_000,
        taxExemptAssets: 100_000,
        cashAssets: 80_000,
        debts: LOANS.map((d) => ({ ...d })),
        debtExtraMonthly: 250,
      },
      members: [{ ...input().members[0]!, ssBenefitMonthly: 2_400 }],
    });
    const { years } = runProjection(inp, { currentYear: CURRENT_YEAR });
    expect(years).toHaveLength(40);

    for (const y of years) {
      const lhs =
        y.expensesByKind.living +
        y.expensesByKind.goals +
        y.expensesByKind.debtPayments +
        y.expensesByKind.taxes;
      const rhs =
        y.totalExpenses + y.debtService + y.oneTimeCost + y.totalTax;
      expect(Math.abs(lhs - rhs)).toBeLessThan(CENT);
    }
  });

  it("the identity holds with NO tax config, NO debt and NO milestones — every slice a real zero, not an absent one", () => {
    const { years } = runProjection(input({ projectionYears: 25 }), { currentYear: CURRENT_YEAR });
    for (const y of years) {
      expect(y.expensesByKind.goals).toBe(0);
      expect(y.expensesByKind.debtPayments).toBe(0);
      expect(y.expensesByKind.taxes).toBe(0);
      expect(y.oneTimeCost).toBe(0);
      expect(y.expensesByKind.living).toBeCloseTo(y.totalExpenses, 6);
    }
  });

  it("`goals` carries the ONE-OFF as well as the ongoing effect — the half a with-minus-without subtraction cannot see", () => {
    const inp = input({ projectionYears: 8, milestones: MILESTONES });
    const { years } = runProjection(inp, { currentYear: CURRENT_YEAR });
    const at = (yr: number) => years.find((y) => y.year === yr)!;

    const off = runProjection({ ...inp, milestones: [] }, { currentYear: CURRENT_YEAR });
    const offAt = (yr: number) => off.years.find((y) => y.year === yr)!;

    // 2027 — nothing has fired yet.
    expect(at(2027).expensesByKind.goals).toBe(0);
    // 2028 — the Baby's $8,000 one-off PLUS its $500/month ongoing effect. The subtraction
    // sees only the second.
    const g2 = Math.pow(1 + inp.assumptions.inflationRate, 2);
    const ongoing2028 = at(2028).totalExpenses - offAt(2028).totalExpenses;
    expect(ongoing2028).toBeCloseTo(6_000 * g2, 6);
    expect(at(2028).oneTimeCost).toBeCloseTo(8_000 * g2, 6);
    expect(at(2028).expensesByKind.goals).toBeCloseTo((6_000 + 8_000) * g2, 6);
    // 2029 — the home purchase's $35,000, on top of the Baby effect that continues. This is
    // the year an earlier version drew without the purchase in it.
    const home2029 = 35_000 * Math.pow(1 + inp.assumptions.inflationRate, 3);
    expect(at(2029).oneTimeCost).toBeCloseTo(home2029, 6);
    expect(at(2029).expensesByKind.goals).toBeCloseTo(
      at(2029).totalExpenses - offAt(2029).totalExpenses + home2029,
      6,
    );
    expect(at(2029).expensesByKind.goals).toBeGreaterThan(home2029);
    // 2030 — a WINDFALL is not an expense. `oneTimeCost` is the cost half only.
    expect(at(2030).oneTimeCost).toBe(0);
  });

  it("a two-year fixture, every slice verified by hand", () => {
    // No inflation, no spending growth, no returns, no tax, no debt. Spending is $100,000
    // flat.
    const { years } = runProjection(
      input({
        assumptions: flatAssumptions(),
        projectionYears: 2,
        milestones: [
          milestoneFromImpact({
            name: "Baby",
            type: "FAMILY",
            triggerYear: 2027,
            triggerAge: null,
            oneTimeCost: 8_000,
            oneTimeWindfall: null,
            monthlyIncomeChange: null,
            monthlyExpenseChange: 500,
            assetChange: null,
            liabilityChange: null,
            durationMonths: null,
          }),
        ],
      }),
      { currentYear: CURRENT_YEAR },
    );

    expect(years[0]!.totalExpenses).toBeCloseTo(100_000, 6);
    expect(years[0]!.expensesByKind).toEqual({
      living: 100_000,
      goals: 0,
      debtPayments: 0,
      taxes: 0,
    });
    expect(years[0]!.oneTimeCost).toBe(0);

    expect(years[1]!.totalExpenses).toBeCloseTo(106_000, 6);
    expect(years[1]!.oneTimeCost).toBe(8_000);
    expect(years[1]!.expensesByKind.living).toBeCloseTo(100_000, 6);
    expect(years[1]!.expensesByKind.goals).toBeCloseTo(14_000, 6);
    expect(years[1]!.expensesByKind.debtPayments).toBe(0);
    expect(years[1]!.expensesByKind.taxes).toBe(0);
  });

  it("`debtPayments` is the FULL debt service, and `living` is the spending handed over", () => {
    const y = runProjection(
      input({
        projectionYears: 5,
        snapshot: { ...input().snapshot, totalLiabilities: LOANS[0]!.balance, debts: [{ ...LOANS[0]! }] },
      }),
      { currentYear: CURRENT_YEAR },
    ).years[0]!;
    expect(y.expensesByKind.debtPayments).toBeCloseTo(y.debtService, 6);
    expect(y.debtService).toBeCloseTo(28_800, 6);
    expect(y.expensesByKind.living).toBeCloseTo(y.totalExpenses, 6);
  });

  it("a loan that is paid off stops costing anything — the payment ends with the loan", () => {
    const { years } = runProjection(
      input({
        projectionYears: 12,
        snapshot: {
          ...input().snapshot,
          totalLiabilities: 18_000,
          debts: [{ label: "Auto", balance: 18_000, annualRateRatio: 0.079, monthlyPayment: 460 }],
        },
      }),
      { currentYear: CURRENT_YEAR },
    );
    const paidOff = years.filter((y) => y.debtService === 0);
    expect(paidOff.length).toBeGreaterThan(0);
    for (const y of years) {
      const lhs = y.expensesByKind.living + y.expensesByKind.goals + y.expensesByKind.debtPayments + y.expensesByKind.taxes;
      expect(Math.abs(lhs - (y.totalExpenses + y.debtService + y.oneTimeCost + y.totalTax))).toBeLessThan(CENT);
    }
    expect(paidOff[0]!.expensesByKind.debtPayments).toBe(0);
  });

  it("the one-off cost is published as its own number as well as inside `goals`, so a mark can never double-count it", () => {
    const inp = input({ projectionYears: 8, milestones: MILESTONES });
    const { years } = runProjection(inp, { currentYear: CURRENT_YEAR });
    for (const y of years) {
      expect(y.oneTimeCost).toBeCloseTo(oneTimeCostFor(inp, y.year), 9);
      expect(y.expensesByKind.goals).toBeGreaterThanOrEqual(y.oneTimeCost - CENT);
    }
  });
});
