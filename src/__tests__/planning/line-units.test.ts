import { describe, it, expect } from "vitest";
import {
  applyCostLinesForYear,
  linePricingFor,
  NOMINAL_MILESTONE_TYPES,
  type CostLine,
} from "../../planning/cost-lines.js";
import { milestoneLoansOf } from "../../planning/milestone-loans.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";

const YEAR = 2026;
const I = 0.03;

const line = (over: Partial<CostLine> & Pick<CostLine, "kind">): CostLine => ({
  label: over.kind,
  amount: null,
  share: null,
  startsAtYear: YEAR,
  startsAtMonth: 1,
  runsForMonths: null,
  ...over,
});

function row(
  type: string,
  costLines: CostLine[],
  over: Partial<ProjectionMilestone> = {},
): ProjectionMilestone {
  return { name: type, type, triggerYear: null, triggerAge: null, anchor: "YEAR", memberId: null, costLines, ...over };
}

function input(milestones: ProjectionMilestone[], over: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: { ...defaultProjectionAssumptions(), inflationRate: I, spendingGrowthRate: 0.005, retirementSpendingPct: 0.7 },
    members: [
      {
        memberId: "m1",
        name: "Alex",
        currentAge: 58,
        retirementAge: 63,
        currentAnnualSalary: 250_000,
        salaryGrowthRate: 0,
        ssBenefitMonthly: 2_500,
        ssClaimingAge: 67,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    snapshot: {
      totalAssets: 2_000_000,
      totalLiabilities: 0,
      investmentAssets: 1_900_000,
      cashAssets: 100_000,
      currentAnnualIncome: 250_000,
      currentAnnualSpending: 80_268,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    },
    projectionYears: 20,
    milestones,
    ...over,
  } as ProjectionInput;
}

const pricing = (type = "CHILD_BIRTH") => linePricingFor(type, I, YEAR);

describe("a line grows from the year it was WRITTEN", () => {
  it("a $1,200 monthly line typed in 2026 costs 1,200 × 12 × 1.03⁴ in 2030; typed in 2028, × 1.03²", () => {
    const typed2026 = [line({ kind: "MONTHLY_EXPENSE", amount: 1_200, priceYear: 2026 })];
    const typed2028 = [line({ kind: "MONTHLY_EXPENSE", amount: 1_200, priceYear: 2028 })];
    expect(applyCostLinesForYear(typed2026, YEAR, YEAR, 2030, undefined, pricing()).ongoingExpense).toBeCloseTo(14_400 * 1.03 ** 4, 9);
    expect(applyCostLinesForYear(typed2028, YEAR, YEAR, 2030, undefined, pricing()).ongoingExpense).toBeCloseTo(14_400 * 1.03 ** 2, 9);
  });

  it("a line with no price year is priced in the plan's first year", () => {
    const l = [line({ kind: "ONE_OFF_COST", amount: 10_000, startsAtYear: 2029 })];
    expect(applyCostLinesForYear(l, 2029, 2029, 2029, undefined, pricing()).oneTimeCost).toBeCloseTo(10_000 * 1.03 ** 3, 9);
  });

  it("no pricing handed = face value", () => {
    const l = [line({ kind: "MONTHLY_EXPENSE", amount: 1_200, priceYear: 2026 })];
    expect(applyCostLinesForYear(l, YEAR, YEAR, 2030).ongoingExpense).toBe(14_400);
  });

  it("through the engine: a flat line reads FLAT in today's money, every year", () => {
    const years = runProjection(
      input([row("CHILD_BIRTH", [line({ kind: "MONTHLY_EXPENSE", amount: 1_000, priceYear: YEAR })], { triggerYear: YEAR })]),
      { currentYear: YEAR },
    ).years;
    for (const y of years) {
      expect(y.expensesByKind.goals / y.cumulativeInflation, `${y.year}`).toBeCloseTo(12_000, 6);
    }
  });
});

describe("one milestone's lines scale together", () => {
  it("house = down payment + loan in the year a 2026-priced purchase lands in 2029", () => {
    const lines = [
      line({ kind: "ASSET_CHANGE", amount: 600_000, startsAtYear: 2029, startsAtMonth: 6, priceYear: 2026 }),
      line({ kind: "ONE_OFF_COST", amount: 120_000, startsAtYear: 2029, startsAtMonth: 6, priceYear: 2026 }),
      line({ kind: "LIABILITY_CHANGE", amount: 480_000, startsAtYear: 2029, startsAtMonth: 6, annualRate: 0.065, termMonths: 360, priceYear: 2026 }),
    ];
    const ms = row("HOME_PURCHASE", lines, { triggerYear: 2029 });
    const effect = applyCostLinesForYear(lines, 2029, 2029, 2029, undefined, pricing("HOME_PURCHASE"));
    const [loan] = milestoneLoansOf([ms], [], YEAR, I);
    const f = 1.03 ** 3;
    expect(effect.assetChange).toBeCloseTo(600_000 * f, 6);
    expect(effect.oneTimeCost).toBeCloseTo(120_000 * f, 6);
    expect(loan!.balance).toBeCloseTo(480_000 * f, 6);
    expect(effect.assetChange).toBeCloseTo(effect.oneTimeCost + loan!.balance, 6);
  });

  it("a milestone's lines share ONE price year — the earliest any of them was written, the loan included", () => {
    const lines = [
      line({ kind: "ASSET_CHANGE", amount: 100, startsAtYear: 2029, priceYear: 2026 }),
      line({ kind: "ONE_OFF_COST", amount: 100, startsAtYear: 2029, priceYear: 2027 }),
      line({ kind: "LIABILITY_CHANGE", amount: 100, startsAtYear: 2029, annualRate: 0.06, termMonths: 360, priceYear: 2028 }),
    ];
    const e = applyCostLinesForYear(lines, 2029, 2029, 2029, undefined, pricing("HOME_PURCHASE"));
    expect(e.assetChange).toBeCloseTo(e.oneTimeCost, 9);
    // …and that year is the EARLIEST (2026 → 2029 = ×1.03³), not the latest.
    expect(e.assetChange).toBeCloseTo(100 * 1.03 ** 3, 9);
    const [loan] = milestoneLoansOf([row("HOME_PURCHASE", lines, { triggerYear: 2029 })], [], YEAR, I);
    expect(loan!.balance).toBeCloseTo(100 * 1.03 ** 3, 9);
  });
});

describe("the exemptions", () => {
  it("a DEBT_PAYOFF row's extra a month is nominal: the same dollars every year", () => {
    expect(NOMINAL_MILESTONE_TYPES.has("DEBT_PAYOFF")).toBe(true);
    const l = [line({ kind: "MONTHLY_EXPENSE", amount: 586, runsForMonths: 60, priceYear: 2026 })];
    for (const y of [2026, 2028, 2030]) {
      expect(applyCostLinesForYear(l, YEAR, YEAR, y, undefined, linePricingFor("DEBT_PAYOFF", I, YEAR)).ongoingExpense).toBe(586 * 12);
    }
    const years = runProjection(input([row("DEBT_PAYOFF", l, { triggerYear: YEAR })]), { currentYear: YEAR }).years;
    expect(years[0]!.expensesByKind.goals).toBeCloseTo(586 * 12, 6);
    expect(years[4]!.expensesByKind.goals).toBeCloseTo(586 * 12, 6);
  });
});

describe("an offset of observed spend rides the living base", () => {
  const RENT = 2_450;

  it("a renter who buys: the rent is gone TO THE CENT in every later year, before and after retirement", () => {
    // Run A: observed spending with the rent in it, and the offset from Jan 2027. Run B:
    // observed spending that never had the rent. From 2027 on, A's spending IS B's — through
    // creep, the step-down at 63 (2031) and a spending share from 2035 — because the offset
    // came off the BASE.
    const stage = row(
      "RETIREMENT",
      [line({ kind: "SPENDING_SHARE", share: 0.85, startsAtYear: 2035, priceYear: YEAR })],
      { triggerYear: 2035 },
    );
    const buys = row(
      "HOME_PURCHASE",
      [line({ kind: "OBSERVED_SPEND_OFFSET", amount: RENT, startsAtYear: 2027, priceYear: YEAR })],
      { triggerYear: 2027 },
    );
    const a = runProjection(input([buys, stage]), { currentYear: YEAR }).years;
    const b = runProjection(
      input([stage], {
        snapshot: { ...input([]).snapshot, currentAnnualSpending: 80_268 - RENT * 12 },
      }),
      { currentYear: YEAR },
    ).years;
    expect(a[0]!.totalExpenses).toBeGreaterThan(b[0]!.totalExpenses); // 2026: still renting
    for (let i = 1; i < a.length; i++) {
      expect(Math.abs(a[i]!.totalExpenses - b[i]!.totalExpenses), `${a[i]!.year}`).toBeLessThan(0.01);
    }
    // And the checks the KAT is about are live: a retired year and a share year.
    expect(a.some((y) => y.year >= 2031)).toBe(true);
    expect(a.some((y) => y.year >= 2035)).toBe(true);
  });

  it("the purchase YEAR removes exactly its months of rent: June 2028 → 7 × $2,450, then 12 a year", () => {
    const l = [line({ kind: "OBSERVED_SPEND_OFFSET", amount: RENT, startsAtYear: 2028, startsAtMonth: 6, priceYear: YEAR })];
    const at = (y: number) => applyCostLinesForYear(l, 2028, 2028, y, undefined, pricing("HOME_PURCHASE")).observedSpendOffset;
    expect(at(2027)).toBe(0);
    expect(at(2028)).toBeCloseTo(7 * RENT, 9);
    expect(at(2029)).toBeCloseTo(12 * RENT, 9);
  });

  it("an offset typed in an earlier year is carried to the plan's first-year dollars (the base's unit)", () => {
    const l = [line({ kind: "OBSERVED_SPEND_OFFSET", amount: 1_000, priceYear: 2024 })];
    expect(applyCostLinesForYear(l, YEAR, YEAR, 2030, undefined, pricing()).observedSpendOffset).toBeCloseTo(12_000 * 1.03 ** 2, 9);
  });
});
