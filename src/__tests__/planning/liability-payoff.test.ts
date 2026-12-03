/**
 * A sale retires its mortgage.
 *
 * The census measured the defect: a `LIABILITY_CHANGE` is positive only, so a home sale could
 * not retire the loan on the home it sold, and the sold home's mortgage kept being paid for
 * decades. `LIABILITY_PAYOFF` names the liability (`toAccountId`); the LEDGER pays its
 * projected balance in the line's month and services it never again.
 */
import { describe, it, expect } from "vitest";
import { applyCostLinesForYear, type CostLine } from "../../planning/cost-lines.js";
import { milestonePayoffsOf } from "../../planning/milestone-loans.js";
import {
  runProjection,
  type ProjectionDebt,
  type ProjectionInput,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";

const YEAR = 2026;
const RATE = 0.065;
const BALANCE = 300_000;
const PAYMENT = 2_400;
const MORTGAGE: ProjectionDebt = {
  id: "account:mortgage-1",
  label: "Mortgage",
  balance: BALANCE,
  annualRateRatio: RATE,
  monthlyPayment: PAYMENT,
};
/** June 2030 — the sale's month. */
const SALE_MONTH = 2030 * 12 + 5;

const line = (over: Partial<CostLine> & Pick<CostLine, "kind" | "amount">): CostLine => ({
  label: over.kind,
  share: null,
  startsAtYear: 2030,
  startsAtMonth: 6,
  runsForMonths: null,
  priceYear: 2030,
  ...over,
});

function sale(payoffAccount: string | null): ProjectionMilestone {
  return {
    name: "Selling the house",
    type: "HOME_SALE",
    triggerYear: 2030,
    triggerAge: null,
    anchor: "YEAR",
    memberId: null,
    costLines: [
      line({ kind: "ASSET_CHANGE", amount: -600_000, label: "The house" }),
      line({ kind: "ONE_OFF_INFLOW", amount: 564_000, label: "What the sale brings in" }),
      ...(payoffAccount == null
        ? []
        : [line({ kind: "LIABILITY_PAYOFF", amount: null, toAccountId: payoffAccount, label: "The mortgage" })]),
    ],
  };
}

function input(
  milestones: ProjectionMilestone[],
  over: Partial<ProjectionInput["snapshot"]> = {},
): ProjectionInput {
  return {
    assumptions: { ...defaultProjectionAssumptions(), inflationRate: 0.03 },
    members: [
      {
        memberId: "m1",
        name: "Alex",
        currentAge: 45,
        retirementAge: 65,
        currentAnnualSalary: 220_000,
        salaryGrowthRate: 0,
        ssBenefitMonthly: 0,
        ssClaimingAge: 70,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    snapshot: {
      totalAssets: 1_300_000,
      totalLiabilities: BALANCE,
      investmentAssets: 600_000,
      cashAssets: 100_000,
      currentAnnualIncome: 220_000,
      currentAnnualSpending: 80_000,
      assetAllocation: { equities: 0.7, fixedIncome: 0.25, realEstate: 0, cash: 0.05, other: 0 },
      debts: [{ ...MORTGAGE }],
      ...over,
    },
    projectionYears: 30,
    milestones,
  } as ProjectionInput;
}

/** The ledger's own recursion, replayed from January 2026 to the start of `toMonth`. */
function balanceAtStartOf(toMonth: number): number {
  let b = BALANCE;
  for (let mi = YEAR * 12; mi < toMonth; mi++) {
    const interest = b * (RATE / 12);
    const payment = Math.min(PAYMENT, b + interest);
    b = b + interest - payment;
    if (b < 0.01) b = 0;
  }
  return b;
}

const at = (years: ReturnType<typeof runProjection>["years"], y: number) => years.find((r) => r.year === y)!;

describe("a sale with a LIABILITY_PAYOFF retires the loan in its month", () => {
  const withSale = runProjection(input([sale("mortgage-1")]), { currentYear: YEAR }).years;
  const keepsLoan = runProjection(input([sale(null)]), { currentYear: YEAR }).years;
  const owedAtSale = balanceAtStartOf(SALE_MONTH);

  it("the payoff is the ledger's projected balance that month: 2030's service = 5 payments + that balance", () => {
    expect(owedAtSale).toBeGreaterThan(200_000);
    expect(at(withSale, 2030).debtService).toBeCloseTo(5 * PAYMENT + owedAtSale, 4);
  });

  it("no payment after startsAt — the loan reads 0 from 2030 and is never serviced again", () => {
    for (const r of withSale.filter((y) => y.year >= 2030)) {
      expect(r.debtByLoan[0]!.balance).toBe(0);
      if (r.year > 2030) expect(r.debtService).toBe(0);
    }
    // The control: without the payoff the sold home's loan keeps being paid.
    expect(at(keepsLoan, 2031).debtService).toBeCloseTo(12 * PAYMENT, 4);
  });

  it("before the sale the two plans are the same plan", () => {
    for (const y of [2026, 2027, 2028, 2029]) {
      expect(at(withSale, y).debtService).toBe(at(keepsLoan, y).debtService);
      expect(at(withSale, y).netWorth).toBe(at(keepsLoan, y).netWorth);
    }
  });

  it("the payoff is principal repaid: Δ totalLiabilities = liabilitiesTaken − principalRepaid, every year", () => {
    let prev = BALANCE;
    for (const r of withSale) {
      expect(r.totalLiabilities - prev).toBeCloseTo(r.liabilitiesTaken - r.principalRepaid, 4);
      prev = r.totalLiabilities;
    }
  });

  it("the payoff swaps cash for debt one-for-one: 2030 differs only by the interest no longer charged", () => {
    // Bounded, not computed: the gap is the June–December interest the kept loan accrues (at
    // most 7 × June's), less the return the paid-out cash forgoes.
    const gap = at(withSale, 2030).netWorth - at(keepsLoan, 2030).netWorth;
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(7 * owedAtSale * (RATE / 12));
    expect(at(withSale, 2040).netWorth).toBeGreaterThan(at(keepsLoan, 2040).netWorth);
  });
});

describe("the avalanche path (the debt dial moved) retires it the same way", () => {
  const dial = { debtExtraMonthly: 200 };
  const { years } = runProjection(input([sale("mortgage-1")], dial), { currentYear: YEAR });

  it("nothing is serviced after the sale month, extra included", () => {
    for (const r of years.filter((y) => y.year > 2030)) expect(r.debtService).toBe(0);
    expect(at(years, 2030).debtByLoan[0]!.balance).toBe(0);
  });

  it("the payoff equals what the dialled ledger still held that month", () => {
    let b = BALANCE;
    let paid = 0;
    for (let mi = YEAR * 12; mi < SALE_MONTH; mi++) {
      const interest = b * (RATE / 12);
      const payment = Math.min(PAYMENT, b + interest);
      b = b + interest - payment;
      const extra = Math.min(200, b);
      b -= extra;
      if (mi >= 2030 * 12) paid += payment + extra;
    }
    expect(at(years, 2030).debtService).toBeCloseTo(paid + b, 4);
  });
});

describe("a riding liability (no terms on file) is retired from the static half", () => {
  const HELOC = 40_000;
  const riding = { totalLiabilities: BALANCE + HELOC, ridingDebtBalances: { "account:heloc-1": HELOC } };
  const both = (payoff: ProjectionMilestone) => runProjection(input([payoff], riding), { currentYear: YEAR }).years;
  const helocSale: ProjectionMilestone = {
    ...sale(null),
    costLines: [...sale(null).costLines, line({ kind: "LIABILITY_PAYOFF", amount: null, toAccountId: "heloc-1" })],
  };
  const withSale = both(helocSale);
  const keeps = both(sale(null));

  it("totalLiabilities drops by the riding balance in the sale's year, and stays down", () => {
    for (const y of [2030, 2035, 2045]) {
      expect(at(keeps, y).totalLiabilities - at(withSale, y).totalLiabilities).toBeCloseTo(HELOC, 4);
    }
    expect(at(keeps, 2029).totalLiabilities).toBe(at(withSale, 2029).totalLiabilities);
  });

  it("paid as principal: debtService carries it once, and the flow identity holds", () => {
    expect(at(withSale, 2030).debtService - at(keeps, 2030).debtService).toBeCloseTo(HELOC, 4);
    let prev = BALANCE + HELOC;
    for (const r of withSale) {
      expect(r.totalLiabilities - prev).toBeCloseTo(r.liabilitiesTaken - r.principalRepaid, 4);
      prev = r.totalLiabilities;
    }
  });
});

describe("no payoff → the untouched path, bit for bit", () => {
  it("the riding map is read only by a payoff", () => {
    const plain = runProjection(input([sale(null)]), { currentYear: YEAR }).years;
    const mapped = runProjection(input([sale(null)], { ridingDebtBalances: { "account:x": 5 } }), {
      currentYear: YEAR,
    }).years;
    expect(mapped).toEqual(plain);
  });

  it("a payoff contributes nothing to applyCostLinesForYear — the ledger is its one path", () => {
    const lines = [line({ kind: "LIABILITY_PAYOFF", amount: null, toAccountId: "mortgage-1" })];
    const e = applyCostLinesForYear(lines, 2030, 2030, 2030);
    expect([e.oneTimeCost, e.oneTimeWindfall, e.assetChange, e.staticLiabilityChange]).toEqual([0, 0, 0, 0]);
  });

  it("milestonePayoffsOf places the payoff by its row's re-basing rule", () => {
    const p = milestonePayoffsOf([{ ...sale("mortgage-1"), milestoneId: "ms-1" }], [], YEAR);
    expect(p).toEqual([{ debtId: "account:mortgage-1", monthIndex: SALE_MONTH, milestoneId: "ms-1" }]);
  });
});

describe("the mortgage account is deleted after the sale was planned", () => {
  // `MilestoneCostLine.toAccountId` is SetNull: deleting the loan's account leaves the stored
  // payoff naming nothing. The engine ignores it — never a crash, never a retirement of some
  // other loan — and the plan reads exactly as the row without its payoff line.
  const orphaned = (toAccountId: string | null): ProjectionMilestone => ({
    ...sale(null),
    costLines: [...sale(null).costLines, line({ kind: "LIABILITY_PAYOFF", amount: null, toAccountId })],
  });
  const noLoan = { totalLiabilities: 0, debts: [] };

  it("SetNull (toAccountId null) — the plan is the plan without the payoff line", () => {
    const without = runProjection(input([sale(null)], noLoan), { currentYear: YEAR }).years;
    expect(runProjection(input([orphaned(null)], noLoan), { currentYear: YEAR }).years).toEqual(without);
  });

  it("an id the ledger does not hold — retires nothing, and the held mortgage keeps its schedule", () => {
    const keeps = runProjection(input([sale(null)]), { currentYear: YEAR }).years;
    expect(runProjection(input([orphaned("deleted-1")]), { currentYear: YEAR }).years).toEqual(keeps);
  });
});
