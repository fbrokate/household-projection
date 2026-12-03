/**
 * Two balance-sheet line kinds, with terms.
 *
 * KATs, through `runProjection` (the engine's own year loop):
 *   · a HOME_PURCHASE row — the house appears in its year (non-invested half and
 *     total), the loan amortises at its terms from its month, `debtByLoan`
 *     carries it under the line's label, its payment is in `debtService` and
 *     `expensesByKind.debtPayments`
 *   · a sale row — ASSET_CHANGE −X with ONE_OFF_INFLOW +X — changes net worth by
 *     nothing in its year (the house becomes money; nothing is invented)
 *   · a LIABILITY_CHANGE with no terms is a static liability
 *   · `amortizedMonthlyPayment` / `impliedAnnualRate` — the one representation
 */
import { describe, it, expect } from "vitest";
import { applyCostLinesForYear, type CostLine } from "../../planning/cost-lines.js";
import {
  amortizedMonthlyPayment,
  impliedAnnualRate,
  milestoneLoansOf,
} from "../../planning/milestone-loans.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";

const YEAR = 2026;

// Priced in the YEAR they land. A line's amount is today's money in its price year and grows
// with the plan from there; these KATs are about the balance-sheet mechanics, so each line is
// priced in its own start year and reads at face value where it lands.
const line = (over: Partial<CostLine> & Pick<CostLine, "kind" | "amount">): CostLine => ({
  label: over.kind,
  share: null,
  startsAtYear: 2028,
  startsAtMonth: 3,
  runsForMonths: null,
  priceYear: over.startsAtYear ?? 2028,
  ...over,
});

function row(name: string, costLines: CostLine[]): ProjectionMilestone {
  return { name, type: "HOME_PURCHASE", triggerYear: 2028, triggerAge: null, anchor: "YEAR", memberId: null, costLines };
}

function input(milestones: ProjectionMilestone[], over: Partial<ProjectionInput["snapshot"]> = {}): ProjectionInput {
  return {
    assumptions: { ...defaultProjectionAssumptions(), inflationRate: 0.03 },
    members: [
      {
        memberId: "m1",
        name: "Alex",
        currentAge: 35,
        retirementAge: 65,
        currentAnnualSalary: 300_000,
        salaryGrowthRate: 0,
        ssBenefitMonthly: 0,
        ssClaimingAge: 70,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    snapshot: {
      totalAssets: 1_000_000,
      totalLiabilities: 0,
      investmentAssets: 900_000,
      cashAssets: 100_000,
      currentAnnualIncome: 300_000,
      currentAnnualSpending: 120_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
      ...over,
    },
    projectionYears: 10,
    milestones,
  } as ProjectionInput;
}

const house = (y: { totalAssets: number; investmentAssets: number; cashAssets: number }) =>
  y.totalAssets - y.investmentAssets - y.cashAssets;

describe("applyCostLinesForYear — the two kinds fire once, in their month's year", () => {
  const lines = [
    line({ kind: "ASSET_CHANGE", amount: 300_000 }),
    line({ kind: "LIABILITY_CHANGE", amount: 50_000 }), // termless → static
    line({ kind: "LIABILITY_CHANGE", amount: 240_000, annualRate: 0.065, termMonths: 360 }), // a ledger loan
  ];
  it("in 2028: the asset, and ONLY the termless liability as static", () => {
    const e = applyCostLinesForYear(lines, 2028, 2028, 2028);
    expect(e.assetChange).toBe(300_000);
    expect(e.staticLiabilityChange).toBe(50_000);
  });
  it("in any other year: nothing", () => {
    const e = applyCostLinesForYear(lines, 2028, 2028, 2029);
    expect(e.assetChange).toBe(0);
    expect(e.staticLiabilityChange).toBe(0);
  });
});

describe("a HOME_PURCHASE row: the house in its year, the loan at its terms", () => {
  const PRICE = 300_000;
  const LOAN = 240_000;
  const RATE = 0.065;
  const buy = row("Buy a home", [
    line({ kind: "ONE_OFF_COST", amount: 60_000, label: "Down payment" }),
    line({ kind: "ASSET_CHANGE", amount: PRICE, label: "The home" }),
    line({ kind: "LIABILITY_CHANGE", amount: LOAN, label: "New mortgage", annualRate: RATE, termMonths: 360 }),
  ]);
  const withIt = runProjection(input([buy]), { currentYear: YEAR }).years;
  const without = runProjection(input([]), { currentYear: YEAR }).years;
  const at = (ys: typeof withIt, y: number) => ys.find((r) => r.year === y)!;
  const payment = amortizedMonthlyPayment(LOAN, RATE, 360);

  it("the non-invested half gains the house in 2028 — not before — and grows at inflation after", () => {
    expect(house(at(withIt, 2027))).toBeCloseTo(house(at(without, 2027)), 4);
    expect(house(at(withIt, 2028)) - house(at(without, 2028))).toBeCloseTo(PRICE, 4);
    expect(house(at(withIt, 2029)) - house(at(without, 2029))).toBeCloseTo(PRICE * 1.03, 4);
  });

  it("debtByLoan carries the loan under the line's label, 0 until March 2028", () => {
    expect(at(withIt, 2027).debtByLoan.map((d) => d.label)).toEqual(["New mortgage"]);
    expect(at(withIt, 2027).debtByLoan[0]!.balance).toBe(0);
    let b = LOAN;
    for (let m = 0; m < 10; m++) b = b + b * (RATE / 12) - payment;
    expect(at(withIt, 2028).debtByLoan[0]!.balance).toBeCloseTo(b, 4);
  });

  it("its payment is in debtService and expensesByKind.debtPayments — ten in 2028, twelve in 2029", () => {
    expect(at(withIt, 2028).debtService).toBeCloseTo(10 * payment, 4);
    expect(at(withIt, 2029).expensesByKind.debtPayments).toBeCloseTo(12 * payment, 4);
  });

  it("the liability is the loan's balance (nothing static)", () => {
    expect(at(withIt, 2029).totalLiabilities).toBeCloseTo(at(withIt, 2029).debtByLoan[0]!.balance, 4);
  });
});

/**
 * A row the plan cannot place adds neither half. An unanchored row (anchor YEAR, no year)
 * resolves to no effect: `applyCostLinesForYear` drops its house, and the ledger must drop its
 * loan too. Mutation that reddens it: `milestoneLoansOf` registering the loan on `anchorYear
 * ?? baseYear`.
 */
describe("an UNANCHORED home purchase adds neither the house nor the loan", () => {
  const unplaced: ProjectionMilestone = {
    ...row("Home Purchase", [
      line({ kind: "ASSET_CHANGE", amount: 500_000, label: "The home" }),
      line({ kind: "LIABILITY_CHANGE", amount: 400_000, label: "Mortgage", annualRate: 0.065, termMonths: 360 }),
    ]),
    triggerYear: null,
  };

  it("no loan is registered", () => {
    expect(milestoneLoansOf([unplaced], input([]).members, YEAR, 0)).toEqual([]);
  });

  it("the run is the run without the row — no house, no loan, no payment", () => {
    const withIt = runProjection(input([unplaced]), { currentYear: YEAR }).years;
    const without = runProjection(input([]), { currentYear: YEAR }).years;
    for (let i = 0; i < without.length; i++) {
      expect(withIt[i]!.debtByLoan).toEqual([]);
      expect(withIt[i]!.netWorth).toBe(without[i]!.netWorth);
      expect(withIt[i]!.debtService).toBe(without[i]!.debtService);
    }
  });
});

describe("a sale row — ASSET_CHANGE −X with its ONE_OFF_INFLOW +X", () => {
  it("nets to zero change in net worth in its year: the house becomes money, nothing is invented", () => {
    const sale = row("Sell the condo", [
      line({ kind: "ASSET_CHANGE", amount: -200_000, label: "The condo" }),
      line({ kind: "ONE_OFF_INFLOW", amount: 200_000, label: "Sale proceeds" }),
    ]);
    // A household that holds a $400K condo (non-invested) and saves nothing.
    const snap = { totalAssets: 1_000_000, investmentAssets: 500_000, cashAssets: 100_000, currentAnnualSpending: 300_000 };
    const withIt = runProjection(input([sale], snap), { currentYear: YEAR }).years;
    const without = runProjection(input([], snap), { currentYear: YEAR }).years;
    const y = (ys: typeof withIt) => ys.find((r) => r.year === 2028)!;
    // The inflow is taxed nowhere here (no tax config) and lands in the pools the same year
    // the half loses the condo, so net worth moves by growth only.
    expect(y(withIt).netWorth - y(without).netWorth).toBeCloseTo(0, -2);
    expect(house(y(without)) - house(y(withIt))).toBeCloseTo(200_000, 4);
  });
});

describe("a LIABILITY_CHANGE with no terms is a static liability", () => {
  it("adds to totalLiabilities from its year and never amortises", () => {
    const owed = row("A debt", [line({ kind: "LIABILITY_CHANGE", amount: 25_000 })]);
    const years = runProjection(input([owed]), { currentYear: YEAR }).years;
    expect(years.find((r) => r.year === 2027)!.totalLiabilities).toBe(0);
    expect(years.find((r) => r.year === 2028)!.totalLiabilities).toBe(25_000);
    expect(years.find((r) => r.year === 2035)!.totalLiabilities).toBe(25_000);
    expect(years.find((r) => r.year === 2030)!.debtByLoan).toEqual([]);
  });
});

describe("the one representation — rate and term, never a stored payment", () => {
  it("amortizedMonthlyPayment: $240K at 6.5% over 30 years; 0% is principal over term", () => {
    expect(amortizedMonthlyPayment(240_000, 0.065, 360)).toBeCloseTo(1_516.96, 2);
    expect(amortizedMonthlyPayment(36_000, 0, 60)).toBe(600);
  });
  it("impliedAnnualRate inverts it — and the 0% case is exactly 0", () => {
    expect(impliedAnnualRate(240_000, amortizedMonthlyPayment(240_000, 0.065, 360), 360)!).toBeCloseTo(0.065, 6);
    expect(impliedAnnualRate(36_000, 600, 60)).toBe(0);
    expect(impliedAnnualRate(36_000, 500, 60)).toBeNull(); // does not cover principal
  });
  it("milestoneLoansOf places a row's loans in milestone then line order, at their month", () => {
    const loans = milestoneLoansOf(
      [
        row("A", [line({ kind: "LIABILITY_CHANGE", amount: 10_000, label: "Loan A", annualRate: 0.05, termMonths: 60 })]),
        row("B", [line({ kind: "LIABILITY_CHANGE", amount: 20_000, label: "Loan B", annualRate: 0.04, termMonths: 48, startsAtMonth: 7 })]),
      ],
      [{ memberId: "m1", currentAge: 35, retirementAge: 65 }],
      YEAR,
      0,
    );
    expect(loans.map((l) => [l.label, l.startsAtMonthIndex])).toEqual([
      ["Loan A", 2028 * 12 + 2],
      ["Loan B", 2028 * 12 + 6],
    ]);
  });
});
