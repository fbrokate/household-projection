import { describe, it, expect } from "vitest";
import {
  isHomeOrCarSaleRow,
  isOwnedSale,
  runProjection,
  savedSidesOf,
  type ProjectionDebt,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
  type ProjectionYear,
} from "../../planning/projection-engine.js";
import type { CostLine } from "../../planning/cost-lines.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

// ── The engine ──────────────────────────────────────────────────────────────

const YEAR = 2026;
const SALE_YEAR = 2030;
const PAYMENT = 2_400;
const MORTGAGE: ProjectionDebt = { id: "account:mortgage-1", label: "Mortgage", balance: 300_000, annualRateRatio: 0.065, monthlyPayment: PAYMENT };

const line = (over: Partial<CostLine> & Pick<CostLine, "kind" | "amount">, year = SALE_YEAR, month = 6): CostLine => ({
  label: over.kind,
  share: null,
  startsAtYear: year,
  startsAtMonth: month,
  runsForMonths: null,
  priceYear: SALE_YEAR,
  ...over,
});

const row = (milestoneId: string, type: string, lines: CostLine[]): ProjectionMilestone => ({
  milestoneId,
  name: milestoneId,
  type,
  triggerYear: SALE_YEAR,
  triggerAge: null,
  anchor: "YEAR",
  memberId: null,
  costLines: lines,
});

function input(
  milestones: ProjectionMilestone[],
  debts: ProjectionDebt[] = [],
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
      totalLiabilities: debts.reduce((s, d) => s + d.balance, 0),
      investmentAssets: 600_000,
      cashAssets: 100_000,
      currentAnnualIncome: 220_000,
      currentAnnualSpending: 80_000,
      assetAllocation: { equities: 0.7, fixedIncome: 0.25, realEstate: 0, cash: 0.05, other: 0 },
      debts: debts.map((d) => ({ ...d })),
      ...over,
    },
    projectionYears: 12,
    milestones,
  } as ProjectionInput;
}

const run = (ms: ProjectionMilestone[], debts: ProjectionDebt[] = [], over: Partial<ProjectionInput["snapshot"]> = {}) =>
  runProjection(input(ms, debts, over), { currentYear: YEAR }).years;
const at = (years: readonly ProjectionYear[], y: number) => years.find((r) => r.year === y)!;

const HOME = "Sell the condo";
const PAYOFF = (year = SALE_YEAR, month = 6, account = "mortgage-1") =>
  line({ kind: "LIABILITY_PAYOFF", amount: null, toAccountId: account, label: "The loan" }, year, month);
const homeSale = (extra: CostLine[] = [], id = HOME, amount = 300_000, month = 6) =>
  row(id, "HOME_SALE", [
    line({ kind: "ASSET_CHANGE", amount: -amount, label: "The home" }, SALE_YEAR, month),
    line({ kind: "ONE_OFF_INFLOW", amount, label: "What the sale brings in" }, SALE_YEAR, month),
    ...extra,
  ]);
const inheritance = row("Inheritance", "INHERITANCE", [line({ kind: "ONE_OFF_INFLOW", amount: 300_000, label: "Money in" })]);


describe("the engine: a sale is out of saved, a gift stays in, the stocks do not move", () => {
  const base = run([]);
  const sold = run([homeSale()]);
  const gift = run([inheritance]);

  it("a $300,000 home sale: saved in its year equals the year with no sale, to the cent", () => {
    const y = at(sold, SALE_YEAR);
    expect([y.saleProceeds, y.paidFromSale, y.fromSale]).toEqual([300_000, 0, 300_000]);
    expect(y.saved).toBeCloseTo(at(base, SALE_YEAR).saved, 2);
    // The cash still lands: netSavings carries the proceeds, exactly as before Part 12.
    expect(y.netSavings - at(base, SALE_YEAR).netSavings).toBeCloseTo(300_000, 2);
    expect(y.incomeBySource.filter((e) => e.kind === "sale")).toEqual([
      { label: HOME, memberId: null, amount: 300_000, kind: "sale", milestoneId: HOME, monthIndex: SALE_YEAR * 12 + 5 },
    ]);
    expect(y.incomeBySource.some((e) => e.kind === "windfall")).toBe(false);
    expect(y.goalEffects.find((g) => g.milestoneId === HOME)).toMatchObject({ saleProceeds: 300_000, fromSale: 300_000 });
  });

  it("a $300,000 inheritance stays IN: saved rises by the whole amount, fromSale 0", () => {
    const y = at(gift, SALE_YEAR);
    expect(y.fromSale).toBe(0);
    expect(y.saved - at(base, SALE_YEAR).saved).toBeCloseTo(300_000, 2);
    expect(y.incomeBySource.filter((e) => e.kind === "windfall").map((e) => e.amount)).toEqual([300_000]);
  });

  it("a car sold (a CUSTOM row with a negative ASSET_CHANGE) is a sale too", () => {
    const car = row("Sell the car", "CUSTOM", [
      line({ kind: "ASSET_CHANGE", amount: -30_000, label: "The car" }),
      line({ kind: "ONE_OFF_INFLOW", amount: 30_000, label: "What the car brings in" }),
    ]);
    const y = at(run([car]), SALE_YEAR);
    expect(y.fromSale).toBe(30_000);
    expect(y.saved).toBeCloseTo(at(base, SALE_YEAR).saved, 2);
  });

  it("the car leaves in Y, its money arrives in Y+1: still a sale (the ROW decides)", () => {
    const car = row("Sell the car", "CUSTOM", [
      line({ kind: "ASSET_CHANGE", amount: -20_000, label: "The car" }, SALE_YEAR, 11),
      line({ kind: "ONE_OFF_INFLOW", amount: 20_000, label: "What the car brings in" }, SALE_YEAR + 1, 2),
    ]);
    const ys = run([car]);
    // The line is today's money in its price year, grown to 2031 at the plan's 3% (20,600).
    expect(at(ys, SALE_YEAR + 1).fromSale).toBeCloseTo(20_000 * 1.03, 6);
    expect(at(ys, SALE_YEAR + 1).fromSale).toBe(at(ys, SALE_YEAR + 1).saleProceeds);
    expect(at(ys, SALE_YEAR + 1).saved).toBeCloseTo(at(base, SALE_YEAR + 1).saved, 2);
  });

  it("every year with no sale publishes 0 on all three fields", () => {
    for (const ys of [base, gift]) for (const y of ys) expect([y.saleProceeds, y.paidFromSale, y.fromSale]).toEqual([0, 0, 0]);
  });

  it("the loan its closing retires is paid from the sale: paidFromSale = the payoff", () => {
    const withLoan = run([homeSale([PAYOFF()])], [MORTGAGE]);
    const keepsLoan = run([homeSale()], [MORTGAGE]);
    const y = at(withLoan, SALE_YEAR);
    const payoff = y.debtService - 5 * PAYMENT;
    expect(payoff).toBeGreaterThan(200_000);
    expect(y.paidFromSale).toBeCloseTo(payoff, 6);
    expect(y.fromSale).toBeCloseTo(300_000 - payoff, 6);
    // The year differs from the same sale that keeps its loan by exactly the seven payments
    // the closing stopped. Not netted, it would read the payoff lower.
    expect(y.saved).toBeCloseTo(at(keepsLoan, SALE_YEAR).saved + 7 * PAYMENT, 2);

    const sides = savedSidesOf(y);
    expect(sides.inflow - sides.outflow).toBeCloseTo(y.saved, 4);
  });

  it("proceeds below the loan: paidFromSale capped at the proceeds, fromSale 0", () => {
    const small = homeSale([PAYOFF()], "Sell the flat", 150_000);
    const y = at(run([small], [MORTGAGE]), SALE_YEAR);
    expect(y.paidFromSale).toBe(150_000);
    expect(y.fromSale).toBe(0);
    const sides = savedSidesOf(y);
    expect(sides.inflow - sides.outflow).toBeCloseTo(y.saved, 4);
  });

  it("two rows retire one loan: only the row whose payoff retired it nets it", () => {
    const a = homeSale([PAYOFF(SALE_YEAR, 6)], "Sell the condo", 300_000, 6);
    const b = homeSale([PAYOFF(SALE_YEAR, 7)], "Sell the lot", 200_000, 7);
    const bNoPayoff = homeSale([], "Sell the lot", 200_000, 7);
    const y = at(run([a, b], [MORTGAGE]), SALE_YEAR);
    const ref = at(run([a, bNoPayoff], [MORTGAGE]), SALE_YEAR);
    expect(y.goalEffects.find((g) => g.milestoneId === "Sell the lot")?.paidFromSale).toBeUndefined();
    expect(y.paidFromSale).toBeCloseTo(ref.paidFromSale, 6);
    expect(y.fromSale).toBeCloseTo(500_000 - y.paidFromSale, 6);
    expect(y.saved).toBeCloseTo(ref.saved, 2);
  });

  it("the inflow in Y, its payoff in Y+1: Y+1's payoff is paid from last year's sale", () => {
    const split = homeSale([PAYOFF(SALE_YEAR + 1, 1)]);
    const ys = run([split], [MORTGAGE]);
    const keeps = run([homeSale()], [MORTGAGE]);
    expect(at(ys, SALE_YEAR).fromSale).toBe(300_000);
    expect(at(ys, SALE_YEAR).saved).toBeCloseTo(at(keeps, SALE_YEAR).saved, 2);
    const y1 = at(ys, SALE_YEAR + 1);
    expect(y1.saleProceeds).toBe(0);
    expect(y1.paidFromSale).toBeGreaterThan(200_000);
    expect(y1.fromSale).toBeCloseTo(-y1.paidFromSale, 6);
    // The payoff (before January's payment) replaces twelve payments; saved is the household's
    // own.
    expect(y1.saved).toBeCloseTo(at(keeps, SALE_YEAR + 1).saved + 12 * PAYMENT, 2);
  });

  it("a sale that retires a riding HELOC nets it on the static path too", () => {
    const riding = { totalLiabilities: 80_000, ridingDebtBalances: { "account:heloc-1": 80_000 } };
    const y = at(run([homeSale([PAYOFF(SALE_YEAR, 6, "heloc-1")])], [], riding), SALE_YEAR);
    const ref = at(run([homeSale()], [], riding), SALE_YEAR);
    expect(y.paidFromSale).toBe(80_000);
    expect(y.fromSale).toBe(220_000);
    expect(y.saved).toBeCloseTo(ref.saved, 2);
  });

  it("I-1, the pool identity and saved = netSavings − rmd − fromSale hold every year, a negative fromSale year too", () => {
    const ys = run([homeSale([PAYOFF(SALE_YEAR + 1, 1)]), inheritance], [MORTGAGE]);
    let prevAssets = input([], [MORTGAGE]).snapshot.totalAssets;
    const sum = (p: { cash: number; taxable: number; taxDeferred: number; taxExempt: number }) => p.cash + p.taxable + p.taxDeferred + p.taxExempt;
    for (const y of ys) {
      const rhs = y.saved + y.fromSale + y.unfundedShortfall + y.investmentGrowth + y.nonInvestableGrowth + y.cashGrowth + y.assetChange;
      expect(y.totalAssets - prevAssets, `I-1 ${y.year}`).toBeCloseTo(rhs, 2);
      expect(sum(y.savedByDestination) - sum(y.drawnByPool) - y.unfundedShortfall, `pools ${y.year}`).toBeCloseTo(y.saved + y.fromSale, 2);
      expect(y.saved, `netSavings ${y.year}`).toBeCloseTo(y.netSavings - y.rmdAmount - y.fromSale, 6);
      prevAssets = y.totalAssets;
    }
    expect(at(ys, SALE_YEAR + 1).fromSale).toBeLessThan(0);
  });
});

// ── Shares ──────

const MFJ = "MARRIED_FILING_JOINTLY" as const;
const shareMember: ProjectionMember = {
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
    { id: "a-pay", label: "Salary", type: "W2_SALARY", annualAmount: 200_000, growthRate: 0, annualBonus: 0, startYear: null, endYear: null, amountByYear: {}, stopsAtRetirement: true },
  ],
};
const lotOf = (kind: EngineEquityLot["kind"]): EngineEquityLot => ({
  id: "lot-1",
  memberId: "A",
  issuerName: "Acme",
  kind,
  shares: 10_000,
  grantedOn: null,
  grantedMonthOnly: false,
  acquiredOn: "2019-03-01",
  acquiredMonthOnly: false,
  pricePaidPerShare: null,
  valueAtAcquisitionPerShare: null,
  costBasisTotal: 40_000,
  fmv409aPerShare: null,
  fmv409aOn: null,
  election83b: null,
  qsbsAnswer: "NO",
  section1244Answer: null,
  vestingStartsOn: null,
  vestingStartsMonthOnly: false,
  vestingMonths: null,
  cliffMonths: null,
  vestingEveryMonths: null,
  exerciseWindowDays: null,
  sourceType: "STATED_ESTIMATE",
  workStates: [],
});
const shareSale: ProjectionMilestone = {
  name: "Sell the Acme shares",
  milestoneId: "ms-shares",
  type: "WINDFALL",
  triggerYear: 2027,
  triggerAge: null,
  anchor: "YEAR",
  memberId: "A",
  costLines: [
    {
      kind: "ONE_OFF_INFLOW",
      label: "CLOSING_CASH",
      amount: 100_000,
      share: null,
      startsAtYear: 2027,
      startsAtMonth: 6,
      runsForMonths: null,
      priceYear: YEAR,
      equityLotId: "lot-1",
      namesLot: true,
      exitPayment: "CLOSING_CASH",
    },
  ],
};
const shareInput = (milestones: ProjectionMilestone[], kind: EngineEquityLot["kind"]): ProjectionInput =>
  ({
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
    members: [shareMember],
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
    projectionYears: 3,
    taxConfig: statedTaxBasis(MFJ, "TX"),
    equityLots: { "lot-1": lotOf(kind) },
  }) as ProjectionInput;
const shareRun = (ms: ProjectionMilestone[], kind: EngineEquityLot["kind"]) =>
  at(runProjection(shareInput(ms, kind), { currentYear: YEAR }).years, 2027);

describe("the one rule: pay shares stay IN; bought or founder shares are a sale", () => {
  it("the rule: asset always; BOUGHT · FOUNDER_STOCK owned; RSU · NSO · ISO pay; UNKNOWN or no lot cannot tell (IN, HELD)", () => {
    expect(isOwnedSale("asset")).toBe(true);
    expect(["BOUGHT", "FOUNDER_STOCK", "RSU", "NSO", "ISO", "UNKNOWN", null].map((k) => isOwnedSale("shares", k))).toEqual([
      true, true, false, false, false, false, false,
    ]);
  });

  it("vested RSUs sold for $100,000: IN as pay — a tagged windfall, fromSale 0, saved up by the cash less its tax", () => {
    const base = shareRun([], "RSU");
    const y = shareRun([shareSale], "RSU");
    expect(y.fromSale).toBe(0);
    expect(y.incomeBySource.filter((e) => e.amount === 100_000)).toEqual([
      { label: "Sell the Acme shares", memberId: null, amount: 100_000, kind: "windfall", monthIndex: 2027 * 12 + 5, saleOf: "shares", lotKind: "RSU" },
    ]);
    expect(y.saved - base.saved).toBeCloseTo(100_000 - (y.totalTax - base.totalTax), 2);
  });

  it("bought shares sold for $100,000: a sale, and its own tax is paid from it — saved is the household's own", () => {
    const base = shareRun([], "BOUGHT");
    const y = shareRun([shareSale], "BOUGHT");
    const saleTax = y.totalTax - base.totalTax;
    expect(saleTax).toBeGreaterThan(1_000); // a $60,000 gain is taxed
    expect(y.saleProceeds).toBe(100_000);
    expect(y.paidFromSale).toBeCloseTo(saleTax, 2);
    expect(y.fromSale).toBeCloseTo(100_000 - saleTax, 2);
    expect(y.saved).toBeCloseTo(base.saved, 2);
  });

  it("founder shares are owned too; an UNKNOWN lot stays IN (the named HELD)", () => {
    expect(shareRun([shareSale], "FOUNDER_STOCK").saleProceeds).toBe(100_000);
    const unknown = shareRun([shareSale], "UNKNOWN");
    expect(unknown.fromSale).toBe(0);
    expect(unknown.incomeBySource.find((e) => e.amount === 100_000)).toMatchObject({ kind: "windfall", saleOf: "shares", lotKind: "UNKNOWN" });
  });
});


describe("every sale shape the mutants left unpinned", () => {
  const shareLine = (exitPayment: "TENDER" | "ESCROW", extra: Partial<CostLine> = {}): ProjectionMilestone => ({
    ...shareSale,
    costLines: [{ ...shareSale.costLines[0]!, label: exitPayment, exitPayment, ...extra } as CostLine],
  });

  it("a BOUGHT lot's TENDER (no pay part: the NO column) is a sale — its own tax paid from it, saved the household's own", () => {
    const base = shareRun([], "BOUGHT");
    const y = shareRun([shareLine("TENDER", { payPartAnswer: "NO" } as Partial<CostLine>)], "BOUGHT");
    const saleTax = y.totalTax - base.totalTax;
    expect(saleTax).toBeGreaterThan(1_000); // the $60,000 gain is taxed
    expect(y.incomeBySource.filter((e) => e.amount === 100_000)).toEqual([
      { label: "Sell the Acme shares", memberId: null, amount: 100_000, kind: "sale", milestoneId: "ms-shares", monthIndex: 2027 * 12 + 5, saleOf: "shares", lotKind: "BOUGHT" },
    ]);
    expect(y.saleProceeds).toBe(100_000);
    expect(y.paidFromSale).toBeCloseTo(saleTax, 2);
    expect(y.saved).toBeCloseTo(base.saved, 2);
  });

  it("a BOUGHT lot's INSTALLMENT payment (ESCROW) is a sale — 100,000 in, its tax 9,380 paid from it, saved the household's own", () => {
    const base = shareRun([], "BOUGHT");
    const y = shareRun([shareLine("ESCROW")], "BOUGHT");
    expect(y.incomeBySource.find((e) => e.amount === 100_000)).toMatchObject({ kind: "sale", saleOf: "shares", lotKind: "BOUGHT" });
    expect([y.saleProceeds, Math.round(y.paidFromSale * 100) / 100]).toEqual([100_000, 9_380]);
    expect(y.paidFromSale).toBeCloseTo(y.totalTax - base.totalTax, 2);
    expect(y.saved).toBeCloseTo(base.saved, 2);
  });

  it("a HOME_SALE row is a sale by its TYPE, with no ASSET_CHANGE line at all", () => {
    const lines = [line({ kind: "ONE_OFF_INFLOW", amount: 300_000, label: "What the sale brings in" })];
    expect(isHomeOrCarSaleRow({ type: "HOME_SALE", costLines: lines })).toBe(true);
    expect(isHomeOrCarSaleRow({ type: "CUSTOM", costLines: lines })).toBe(false);
    const y = at(run([row(HOME, "HOME_SALE", lines)]), SALE_YEAR);
    expect([y.saleProceeds, y.paidFromSale, y.fromSale]).toEqual([300_000, 0, 300_000]);
    expect(y.incomeBySource.find((e) => e.amount === 300_000)).toMatchObject({ kind: "sale", milestoneId: HOME });
    expect(y.saved).toBeCloseTo(at(run([]), SALE_YEAR).saved, 2);
  });

  it("the extra-payment path ($100 a month more): the payoff is paid from the sale — 246,449.47 · saved 115,644.93", () => {
    const extra = { debtExtraMonthly: 100 } as Partial<ProjectionInput["snapshot"]>;
    const y = at(run([homeSale([PAYOFF()])], [MORTGAGE], extra), SALE_YEAR);
    const keeps = at(run([homeSale()], [MORTGAGE], extra), SALE_YEAR);

    expect(Math.round(y.paidFromSale * 100) / 100).toBe(246_449.47);
    expect(Math.round(y.saved * 100) / 100).toBe(115_644.93);
    expect(y.fromSale).toBeCloseTo(300_000 - y.paidFromSale, 6);
    // The year differs from the same sale keeping its loan by the seven payments (and extras)
    // the closing stopped.
    expect(y.saved).toBeCloseTo(keeps.saved + 7 * (PAYMENT + 100), 2);
    const sides = savedSidesOf(y);
    expect(sides.inflow - sides.outflow).toBeCloseTo(y.saved, 4);
  });
});

describe("a tender's pay part on an owned lot stays IN as pay; only the rest is the sale", () => {
  const tender = (extra: Partial<CostLine> = {}): ProjectionMilestone => ({
    ...shareSale,
    costLines: [{ ...shareSale.costLines[0]!, label: "TENDER", exitPayment: "TENDER", ...extra } as CostLine],
  });
  const runWith = (ms: ProjectionMilestone[], lot: EngineEquityLot) =>
    at(runProjection({ ...shareInput(ms, lot.kind), equityLots: { "lot-1": lot } } as ProjectionInput, { currentYear: YEAR }).years, 2027);
  const cents = (v: number) => Math.round(v * 100) / 100;
  const MONTH = 2027 * 12 + 5;
  const entries = (y: ProjectionYear) => y.incomeBySource.filter((e) => e.label === "Sell the Acme shares");

  it("the no-409A path the same whatever is said short of NO: skipped · not sure · YES with no 409A — and a founder lot", () => {
    for (const [extra, kind] of [
      [{ payPartAnswer: "NOT_SURE" }, "BOUGHT"],
      [{ payPartAnswer: "YES" }, "BOUGHT"],
      [{}, "FOUNDER_STOCK"],
    ] as const) {
      const lot = lotOf(kind);
      const base = runWith([], lot);
      const y = runWith([tender(extra as Partial<CostLine>)], lot);
      expect(entries(y).map((e) => [e.kind, e.amount, e.lotKind]), JSON.stringify(extra) + kind).toEqual([
        ["windfall", 60_000, kind],
        ["sale", 40_000, kind],
      ]);
      expect([y.saleProceeds, y.paidFromSale, y.fromSale]).toEqual([40_000, 0, 40_000]);
      expect(cents(y.saved - base.saved)).toBe(45_633.8);
    }
  });

  it("YES with a current 409A ($5 × 10,000): pay 50,000 IN · sale 50,000, its own tax 1,880 paid from it · saved +38,268.80", () => {
    // Pay 100,000 − 50,000 = 50,000; realised 50,000, gain 10,000 over the 40,000 basis. The
    // sale's tax: 15 % × 10,000 + NIIT 3.8 % × 10,000 = 1,880 (paid from the sale). The pay
    // part's wage tax: 49,690 × 22 % + 310 × 24 % = 11,006.20; Medicare 725; the 0.9 % over
    // 250,000 = 0 → 11,731.20. Saved: 50,000 − 11,731.20 = +38,268.80.
    const lot = { ...lotOf("BOUGHT"), fmv409aPerShare: 5, fmv409aOn: "2027-01-01" };
    const base = runWith([], lot);
    const y = runWith([tender({ payPartAnswer: "YES" } as Partial<CostLine>)], lot);
    expect(entries(y).map((e) => [e.kind, e.amount])).toEqual([
      ["windfall", 50_000],
      ["sale", 50_000],
    ]);
    expect([y.saleProceeds, cents(y.paidFromSale), cents(y.fromSale)]).toEqual([50_000, 1_880, 48_120]);
    expect(cents(y.totalTax - base.totalTax)).toBe(13_611.2);
    expect(cents(y.saved - base.saved)).toBe(38_268.8);
  });

  it("one bought lot, two tenders of 5,000 shares (skipped · NO): pay 80,000 IN · sale 20,000 + 100,000 · saved 158,340.36 — each line takes only its own pay part", () => {
    // Each line sells 5,000 of the 10,000 shares: basis 20,000 each (FIFO, one slice).
    // Line 1 (skipped, no 409A, the bound): pay 100,000 − 20,000 = 80,000; realised 20,000, gain 0.
    // Line 2 (NO): all sale, gain 100,000 − 20,000 = 80,000 → 15 % × 80,000 + NIIT 3.8 % × 80,000
    //   = 12,000 + 3,040 = 15,040, paid from the sale → fromSale 120,000 − 15,040 = 104,960.
    // The pay part's wage tax: 49,690 × 22 % + 30,310 × 24 % = 10,931.80 + 7,274.40 = 18,206.20;
    //   Medicare 80,000 × 1.45 % = 1,160; the 0.9 % over 250,000 = 30,000 × 0.9 % = 270 → 19,636.20.
    // Saved: base 97,976.56 + 80,000 − 19,636.20 = 158,340.36. A pay part matched to the wrong line
    //   (the NO line taking line 1's 80,000 too) reads 238,340.36.
    const lot = lotOf("BOUGHT");
    const half = (extra: Partial<CostLine>) => ({ ...shareSale.costLines[0]!, label: "TENDER", exitPayment: "TENDER", sharesSold: 5_000, ...extra }) as CostLine;
    const y = runWith([{ ...shareSale, costLines: [half({}), half({ payPartAnswer: "NO" } as Partial<CostLine>)] }], lot);
    expect(entries(y).map((e) => [e.kind, e.amount])).toEqual([["windfall", 80_000], ["sale", 20_000], ["sale", 100_000]]);
    expect([y.saleProceeds, cents(y.paidFromSale), cents(y.fromSale)]).toEqual([120_000, 15_040, 104_960]);
    expect(cents(y.saved - runWith([], lot).saved)).toBe(60_363.8);
    expect(cents(y.saved)).toBe(158_340.36);
  });

  it("a tender with NO pay part is unchanged from the head: bought (NO) all sale, tax 9,380 paid from it; an RSU lot all IN", () => {
    const bought = lotOf("BOUGHT");
    const base = runWith([], bought);
    const no = runWith([tender({ payPartAnswer: "NO" } as Partial<CostLine>)], bought);
    expect(entries(no)).toEqual([
      { label: "Sell the Acme shares", memberId: null, amount: 100_000, kind: "sale", milestoneId: "ms-shares", monthIndex: MONTH, saleOf: "shares", lotKind: "BOUGHT" },
    ]);
    expect([no.saleProceeds, cents(no.paidFromSale), cents(no.fromSale)]).toEqual([100_000, 9_380, 90_620]);
    expect(no.saved).toBeCloseTo(base.saved, 2);
    const rsu = runWith([tender()], lotOf("RSU"));
    expect(entries(rsu)).toEqual([
      { label: "Sell the Acme shares", memberId: null, amount: 100_000, kind: "windfall", monthIndex: MONTH, saleOf: "shares", lotKind: "RSU" },
    ]);
    expect([rsu.saleProceeds, rsu.fromSale]).toEqual([0, 0]);
  });
});

describe("a sale's payoff and its tax, apart", () => {
  it("a home sale's payoff is `payoffAtClosing`; no tax part", () => {
    const y = at(run([homeSale([PAYOFF()])], [MORTGAGE]), SALE_YEAR);
    const g = y.goalEffects.find((e) => e.milestoneId === HOME)!;
    expect(g.payoffAtClosing).toBeCloseTo(g.paidFromSale!, 6);
    expect(g.taxFromSale).toBeUndefined();
  });

  it("an owned-share sale's tax is `taxFromSale`; no payoff part; the sum is `paidFromSale`", () => {
    const base = shareRun([], "BOUGHT");
    const y = shareRun([shareSale], "BOUGHT");
    const g = y.goalEffects.find((e) => e.milestoneId === "ms-shares")!;
    expect(g.taxFromSale).toBeCloseTo(y.totalTax - base.totalTax, 2);
    expect(g.payoffAtClosing).toBeUndefined();
    expect(g.paidFromSale).toBeCloseTo(g.taxFromSale!, 6);
  });
});
