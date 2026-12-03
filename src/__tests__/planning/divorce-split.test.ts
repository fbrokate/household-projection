import { describe, it, expect } from "vitest";
import type { CostLine } from "../../planning/cost-lines.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMilestone,
  type ProjectionYear,
} from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";

const CY = 2026;
const SPLIT_YEAR = 2028;
const SHARE = 0.1;
const STATIC_DEBT = 20_000;
const MORTGAGE_BALANCE = 250_000;

function member(id: string, name: string, age: number) {
  return {
    memberId: id,
    name,
    currentAge: age,
    retirementAge: 65,
    currentAnnualSalary: 0,
    salaryGrowthRate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    annualBonusEstimate: 0,
    salaryByYear: {},
    incomeSources: [],
  };
}

function input(milestones: ProjectionMilestone[]): ProjectionInput {
  return {
    assumptions: { ...defaultProjectionAssumptions(), inflationRate: 0.025 },
    members: [member("wei", "Jordan", 47), member("robin", "Robin", 44)],
    snapshot: {
      // cash 600k + taxable 200k + deferred 300k + exempt 100k + house 400k
      totalAssets: 1_600_000,
      totalLiabilities: MORTGAGE_BALANCE + STATIC_DEBT,
      investmentAssets: 600_000,
      taxableAssets: 200_000,
      taxDeferredAssets: 300_000,
      taxExemptAssets: 100_000,
      taxableBasisRatio: 0.6,
      cashAssets: 600_000,
      currentAnnualIncome: 0,
      currentAnnualSpending: 30_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
      debts: [
        { id: "account:mortgage", label: "Mortgage", balance: MORTGAGE_BALANCE, annualRateRatio: 0.0425, monthlyPayment: 1_600 },
      ],
    },
    projectionYears: 25,
    milestones,
  } as ProjectionInput;
}

const splitLine = (share: number): CostLine => ({
  kind: "ASSET_SPLIT",
  label: "split",
  amount: null,
  share,
  startsAtYear: SPLIT_YEAR,
  startsAtMonth: 6,
  runsForMonths: null,
  priceYear: CY,
});

function divorce(share: number): ProjectionMilestone {
  return {
    name: "Separating",
    type: "DIVORCE",
    milestoneId: "div",
    triggerYear: SPLIT_YEAR,
    triggerAge: null,
    anchor: "YEAR",

    memberId: null,
    costLines: [splitLine(share)],
  };
}

const run = (ms: ProjectionMilestone[]) => runProjection(input(ms), { currentYear: CY }).years;
const at = (ys: ProjectionYear[], y: number) => ys.find((r) => r.year === y)!;
const base = run([]);
const split = run([divorce(SHARE)]);
const mortgage = (r: ProjectionYear) => r.debtByLoan.find((d) => d.id === "account:mortgage")!.balance;

describe("pro rata across every pool and every debt, untaxed, no draw", () => {
  it("the plan is untouched before the split, and a plan with no split publishes zero split every year", () => {
    expect(at(split, 2027)).toEqual(at(base, 2027));
    for (const r of base) {
      expect(r.assetsSplitOut).toBe(0);
      expect(r.liabilitiesSplitOut).toBe(0);
    }
  });

  it("what leaves is the share of everything held as the year opens: 10% of 2027's closing assets", () => {
    expect(at(split, SPLIT_YEAR).assetsSplitOut).toBeCloseTo(SHARE * at(base, 2027).totalAssets, 6);
  });

  it("every investable pool and the non-investable half is × 0.90 of the plan without it, from the split on", () => {
    // While cash still pays the spending in BOTH plans — the premise that no investable flow
    // exists (checked, not assumed). Later, the smaller cash pool runs out sooner and the
    // plans' flows differ, as they should.
    for (const y of [SPLIT_YEAR, 2029, 2030]) {
      const s = at(split, y);
      const b = at(base, y);
      for (const r of [s, b]) expect(r.withdrawalByPool.total).toBe(r.withdrawalByPool.cash);
      expect(s.taxableAccountBalance).toBeCloseTo(0.9 * b.taxableAccountBalance, 4);
      expect(s.taxDeferredAccountBalance).toBeCloseTo(0.9 * b.taxDeferredAccountBalance, 4);
      expect(s.taxExemptAccountBalance).toBeCloseTo(0.9 * b.taxExemptAccountBalance, 4);
      expect(s.totalAssets - s.investmentAssets - s.cashAssets).toBeCloseTo(
        0.9 * (b.totalAssets - b.investmentAssets - b.cashAssets),
        4,
      );
    }
  });

  it("the taxable pool's basis ÷ balance is unchanged across the split (§1041(b), addition 2)", () => {
    for (const y of [SPLIT_YEAR, 2032]) {
      const s = at(split, y);
      const b = at(base, y);
      expect(s.taxableCostBasis / s.taxableAccountBalance).toBeCloseTo(b.taxableCostBasis / b.taxableAccountBalance, 12);
    }
  });

  it("the mortgage carries × 0.90 of its balance at every year end after, and retires in the SAME year (addition 1)", () => {
    for (const r of split.filter((x) => x.year >= SPLIT_YEAR)) {
      expect(mortgage(r)).toBeCloseTo(0.9 * mortgage(at(base, r.year)), 4);
    }
    const retired = (ys: ProjectionYear[]) => ys.find((r) => r.year > CY && mortgage(r) === 0)?.year;
    expect(retired(base)).toBeDefined();
    expect(retired(split)).toBe(retired(base));
    // And its debt service from the split on is × 0.90 too — the payment moved with the
    // balance.
    expect(at(split, 2030).debtService).toBeCloseTo(0.9 * at(base, 2030).debtService, 4);
  });

  it("the liabilities that leave are 10% of the mortgage at the split month plus 10% of the riding half", () => {
    const s = at(split, SPLIT_YEAR);
    // The riding half is flat: 10% of it, exactly.
    const mortgageShare = s.liabilitiesSplitOut - SHARE * STATIC_DEBT;
    // The mortgage's year-end balance is 0.9 of the base's, so its June balance left 10%: what
    // left is positive and below 10% of the opening balance (it amortised Jan–May).
    expect(mortgageShare).toBeGreaterThan(0);
    expect(mortgageShare).toBeLessThan(SHARE * mortgage(at(base, 2027)));
    expect(s.totalLiabilities).toBeCloseTo(0.9 * at(base, SPLIT_YEAR).totalLiabilities, 4);
  });

  it("the split is not a cost — no draw on any investable pool, and no income or tax arises from it", () => {
    const s = at(split, SPLIT_YEAR);
    const b = at(base, SPLIT_YEAR);
    expect(s.withdrawalByPool.taxable).toBe(0);
    expect(s.withdrawalByPool.taxDeferred).toBe(0);
    expect(s.withdrawalByPool.taxExempt).toBe(0);
    // Cash pays the same spending, less the share of the mortgage payment that left with the
    // split (June–December): the split itself draws nothing.
    expect(s.withdrawalByPool.cash).toBeCloseTo(b.withdrawalByPool.cash - (b.debtService - s.debtService), 6);
    expect(b.debtService - s.debtService).toBeCloseTo(SHARE * 1_600 * 7, 6);
    expect(s.grossIncome).toBe(b.grossIncome);
    expect(s.totalTax).toBe(b.totalTax);
    expect(s.oneTimeCost).toBe(0);
    expect(s.expensesByKind.goals).toBe(0);
  });

  it("the two flow identities hold exactly, with the split as its own term", () => {
    let prevA = input([]).snapshot.totalAssets;
    let prevL = input([]).snapshot.totalLiabilities;
    for (const y of split) {
      const rhs = y.saved + y.fromSale + y.unfundedShortfall + y.investmentGrowth + y.nonInvestableGrowth + y.cashGrowth + y.assetChange - y.assetsSplitOut;
      expect(y.totalAssets - prevA).toBeCloseTo(rhs, 2);
      expect(y.totalLiabilities - prevL).toBeCloseTo(y.liabilitiesTaken - y.principalRepaid - y.liabilitiesSplitOut, 2);
      prevA = y.totalAssets;
      prevL = y.totalLiabilities;
    }
  });

  it("a home bought IN the split month is the remaining household's — the house and its loan both whole", () => {
    const at6 = (over: Partial<CostLine> & Pick<CostLine, "kind">): CostLine => ({ ...splitLine(0), share: null, label: over.kind, ...over });
    const purchase: ProjectionMilestone = {
      name: "Buying",
      type: "HOME_PURCHASE",
      milestoneId: "buy",
      triggerYear: SPLIT_YEAR,
      triggerAge: null,
      anchor: "YEAR",
      memberId: null,
      costLines: [
        at6({ kind: "ASSET_CHANGE", amount: 500_000 }),
        at6({ kind: "ONE_OFF_COST", amount: 100_000 }),
        at6({ kind: "LIABILITY_CHANGE", amount: 400_000, annualRate: 0.065, termMonths: 360 }),
      ],
    };
    const bought = run([purchase]);
    const both = run([purchase, divorce(SHARE)]);
    const newLoan = (r: ProjectionYear) => r.debtByLoan.find((d) => d.id !== "account:mortgage")!.balance;
    expect(newLoan(at(both, SPLIT_YEAR))).toBeCloseTo(newLoan(at(bought, SPLIT_YEAR)), 6);
    // The split took a tenth of what was held before the purchase — the purchase is not in it.
    expect(Math.abs(at(both, SPLIT_YEAR).netWorthSplitOut - at(split, SPLIT_YEAR).netWorthSplitOut)).toBeLessThan(1);
  });

  it("a home SOLD before the split month — the sale's proceeds and its payoff are divided too", () => {
    const at3 = (over: Partial<CostLine> & Pick<CostLine, "kind">): CostLine => ({ ...splitLine(0), share: null, startsAtMonth: 3, label: over.kind, ...over });
    const sale: ProjectionMilestone = {
      name: "Selling",
      type: "HOME_SALE",
      milestoneId: "sell",
      triggerYear: SPLIT_YEAR,
      triggerAge: null,
      anchor: "YEAR",
      memberId: null,
      costLines: [
        at3({ kind: "ASSET_CHANGE", amount: -380_000 }),
        at3({ kind: "ONE_OFF_INFLOW", amount: 360_000 }),
        at3({ kind: "LIABILITY_PAYOFF", amount: null, toAccountId: "mortgage" }),
      ],
    };
    const sold = run([sale]);
    const both = run([sale, divorce(SHARE)]);
    // The mortgage was paid in March: nothing of it is left to split in June, and the
    // household's own cash paid only its kept share of the payoff.
    expect(mortgage(at(both, SPLIT_YEAR))).toBe(0);
    expect(at(both, SPLIT_YEAR).debtService).toBeLessThan(at(sold, SPLIT_YEAR).debtService);
    // The house left the non-investable half at the kept share, as it was held.
    const nonInv = (r: ProjectionYear) => r.totalAssets - r.investmentAssets - r.cashAssets;
    expect(nonInv(at(both, SPLIT_YEAR))).toBeCloseTo(0.9 * nonInv(at(sold, SPLIT_YEAR)), 4);
    // What the split took: a tenth of what the household held — the sale's own net-worth move
    // (proceeds less the house, ≈ −$20K priced) divided with it, so the figure moves by about
    // a tenth of that, never by the whole sale.
    const withoutSale = at(split, SPLIT_YEAR).netWorthSplitOut;
    expect(Math.abs(at(both, SPLIT_YEAR).netWorthSplitOut - withoutSale)).toBeLessThan(0.1 * 40_000);
    // And the identities still hold on both plans.
    for (const plan of [sold, both]) {
      let prevL = input([]).snapshot.totalLiabilities;
      for (const y of plan) {
        expect(y.totalLiabilities - prevL).toBeCloseTo(y.liabilitiesTaken - y.principalRepaid - y.liabilitiesSplitOut, 2);
        prevL = y.totalLiabilities;
      }
    }
  });

  it("two splits in one month compound — 10% then 10% keeps 81%", () => {
    const twice = run([{ ...divorce(SHARE), costLines: [splitLine(SHARE), splitLine(SHARE)] }]);
    expect(at(twice, 2030).taxDeferredAccountBalance).toBeCloseTo(0.81 * at(base, 2030).taxDeferredAccountBalance, 4);
  });
});
