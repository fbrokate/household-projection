import { describe, it, expect } from "vitest";
import {
  applyCostLinesForYear,
  firstActiveYearOfLines,
  isOrphanedLotLine,
  summarizeCostLines,
  type CostLine,
} from "../../planning/cost-lines.js";
import {
  isTypedIncomeLine,
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const YEAR = 2026;

const memberA: ProjectionMember = {
  memberId: "A",
  name: "A",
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
      id: "a-pay",
      label: "Salary",
      type: "W2_SALARY",
      annualAmount: 200_000,
      growthRate: 0,
      annualBonus: 0,
      startYear: null,
      endYear: null,
      amountByYear: {},
      stopsAtRetirement: true,
    },
  ],
};

function inflow(over: Partial<CostLine> = {}): CostLine {
  return {
    kind: "ONE_OFF_INFLOW",
    label: "Cash at the closing",
    amount: 500_000,
    share: null,
    startsAtYear: YEAR,
    startsAtMonth: 6,
    runsForMonths: null,
    priceYear: YEAR,
    ...over,
  };
}

const ORPHAN: Partial<CostLine> = { namesLot: true, exitPayment: "CLOSING_CASH" };

function row(l: CostLine): ProjectionMilestone {
  return {
    name: "The exit",
    milestoneId: "ms-exit",
    type: "WINDFALL",
    triggerYear: YEAR,
    triggerAge: null,
    anchor: "YEAR",
    memberId: "A",
    costLines: [l],
  };
}

function input(milestones: ProjectionMilestone[]): ProjectionInput {
  return {
    assumptions: {
      inflationRate: 0.025,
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
    members: [memberA],
    milestones,
    snapshot: {
      totalAssets: 0,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 0,
      currentAnnualIncome: 0,
      currentAnnualSpending: 60_000,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
    },
    projectionYears: 5,
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "TX"),
  } as ProjectionInput;
}

/** The figures an orphan must not move, every year of the run. */
const figures = (i: ProjectionInput) =>
  runProjection(i, { currentYear: YEAR }).years.map((y) => ({
    year: y.year,
    grossIncome: y.grossIncome,
    totalTax: y.totalTax,
    netWorth: y.netWorth,
  }));

describe("the engine", () => {
  const none = figures(input([]));

  it("an orphaned exit line adds $0 to gross income, tax and net worth, every year", () => {
    expect(figures(input([row(inflow(ORPHAN))]))).toEqual(none);
  });

  it("an orphaned typed income line is no income of any type (the typed-income path calls the predicate)", () => {
    const typed = inflow({
      ...ORPHAN,
      kind: "MONTHLY_INCOME",
      exitPayment: null,
      amount: 2_000,
      runsForMonths: 12,
      incomeType: "W2_SALARY",
    });
    expect(figures(input([{ ...row(typed), type: "CUSTOM" }]))).toEqual(none);
  });

  it("CONTROL — an ordinary ONE_OFF_INFLOW (no marker, no lot) still pays its $500,000", () => {
    const withIt = figures(input([row(inflow())]));
    const y = withIt.find((r) => r.year === YEAR)!;
    const base = none.find((r) => r.year === YEAR)!;
    expect(Math.round(y.netWorth - base.netWorth)).toBe(500_000);
  });

  it("CONTROL — a marker WITH its lot is not an orphan (the predicate reads both)", () => {
    expect(isOrphanedLotLine({ namesLot: true, equityLotId: "lot-1" })).toBe(false);
    expect(isOrphanedLotLine({ namesLot: true, equityLotId: null })).toBe(true);
    expect(isOrphanedLotLine({ equityLotId: null })).toBe(false);
    expect(isOrphanedLotLine({})).toBe(false);
  });
});

describe("every reader of lines calls the one predicate", () => {
  it("isTypedIncomeLine: an orphaned typed line is not typed income; its lotted twin is", () => {
    const typed = inflow({ kind: "MONTHLY_INCOME", amount: 2_000, runsForMonths: 12, incomeType: "W2_SALARY" });
    expect(isTypedIncomeLine({ type: "CUSTOM" }, { ...typed, namesLot: true, equityLotId: null })).toBe(false);
    expect(isTypedIncomeLine({ type: "CUSTOM" }, { ...typed, namesLot: true, equityLotId: "lot-1" })).toBe(true);
  });

  it("applyCostLinesForYear: the orphan lands nothing; the ordinary inflow lands $500,000", () => {
    expect(applyCostLinesForYear([inflow(ORPHAN)], YEAR, YEAR, YEAR).oneTimeWindfall).toBe(0);
    expect(applyCostLinesForYear([inflow()], YEAR, YEAR, YEAR).oneTimeWindfall).toBe(500_000);
  });

  it("summarizeCostLines: the orphan is no windfall; the ordinary inflow is", () => {
    expect(summarizeCostLines([inflow(ORPHAN)]).oneTimeWindfall).toBeNull();
    expect(summarizeCostLines([inflow()]).oneTimeWindfall).toBe(500_000);
  });

  it("firstActiveYearOfLines: the orphan is never active; the ordinary inflow is active in its year", () => {
    const at = (o: { namesLot?: boolean; equityLotId?: string | null }) =>
      firstActiveYearOfLines(
        [{ kind: "ONE_OFF_INFLOW", amount: 500_000, startMonthIndex: YEAR * 12 + 5, runsForMonths: null, ...o }],
        YEAR,
      );
    expect(at({ namesLot: true, equityLotId: null })).toBeNull();
    expect(at({})).toBe(YEAR);
  });
});
