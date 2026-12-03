import { describe, it, expect } from "vitest";
import {
  saleLossOf,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import type { CostLine } from "../../planning/cost-lines.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { saleFactsOfMilestone } from "../../planning/sale-facts.js";
import { ISO_DISPOSITION_SAID } from "../../tax/iso-dispositions.js";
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
    { id: "a-pay", label: "Salary", type: "W2_SALARY", annualAmount: 250_000, growthRate: 0, annualBonus: 0, startYear: null, endYear: null, amountByYear: {}, stopsAtRetirement: true },
  ],
};

const lotOf = (over: Partial<EngineEquityLot>): EngineEquityLot => ({
  id: "lot",
  memberId: "A",
  issuerName: "Startup",
  kind: "FOUNDER_STOCK",
  shares: 1_000_000,
  grantedOn: null,
  grantedMonthOnly: false,
  acquiredOn: "2026-03-01",
  acquiredMonthOnly: false,
  pricePaidPerShare: 0.001,
  valueAtAcquisitionPerShare: 0.001,
  costBasisTotal: null,
  fmv409aPerShare: null,
  fmv409aOn: null,
  election83b: "NO",
  qsbsAnswer: null,
  section1244Answer: null,
  vestingStartsOn: "2026-03-01",
  vestingStartsMonthOnly: false,
  vestingMonths: 48,
  cliffMonths: 12,
  vestingEveryMonths: 12,
  exerciseWindowDays: null,
  sourceType: "STATED_ESTIMATE",
  workStates: [],
  ...over,
});

const line = (y: number, m: number, amount: number, over: Partial<CostLine>): CostLine => ({
  kind: "ONE_OFF_INFLOW",
  label: "x",
  amount,
  share: null,
  startsAtYear: y,
  startsAtMonth: m,
  runsForMonths: null,
  priceYear: y,
  equityLotId: "lot",
  namesLot: true,
  ...over,
});

function row(lines: CostLine[], triggerYear: number, id: string): ProjectionMilestone {
  return { name: id, milestoneId: id, type: "CUSTOM", triggerYear, triggerAge: null, anchor: "YEAR", memberId: "A", costLines: lines };
}

function input(milestones: ProjectionMilestone[], lot: EngineEquityLot, years = 6): ProjectionInput {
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
    equityLots: { [lot.id]: lot },
    snapshot: {
      totalAssets: 0,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 0,
      currentAnnualIncome: 0,
      currentAnnualSpending: 60_000,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
    },
    projectionYears: years,
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "TX"),
  } as ProjectionInput;
}

const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

describe("the disqualifying-disposition × the early-exercise — an early-exercised ISO sold early, slice by slice", () => {
  /**
   * 1,200 ISOs at $1, exercised June 2026 (the plan's line), 100 a month from 1 Jul 2026; 409A
   * $6 dated 1 Jun 2026.
   */
  const ISO = lotOf({
    kind: "ISO",
    shares: 1_200,
    grantedOn: "2025-01-01",
    acquiredOn: null,
    pricePaidPerShare: 1,
    valueAtAcquisitionPerShare: null,
    fmv409aPerShare: 6,
    fmv409aOn: "2026-06-01",
    vestingStartsOn: "2026-06-01",
    vestingMonths: 12,
    cliffMonths: 0,
    vestingEveryMonths: 1,
  });
  const exerciseRow = row([line(2026, 6, 1_200, { kind: "ONE_OFF_COST", label: "Exercise" })], 2026, "exercise");
  const sellRow = row([line(2027, 3, 6_000, { exitPayment: "CLOSING_CASH", sharesSold: 600 })], 2027, "sell");
  const facts = saleFactsOfMilestone(sellRow, input([exerciseRow, sellRow], ISO), YEAR);

  it("FIFO by vest: the six tranches of Jul–Dec 2026, 100 shares each, each held from its own vest (short term)", () => {
    expect(facts.map((f) => [f.sharesSold, f.acquiredOn, f.longTerm])).toEqual(
      ["07", "08", "09", "10", "11", "12"].map((m) => [100, `2026-${m}-01`, false]),
    );
  });
  it("each slice's disposition reads its OWN shares: the pay is counted once — Σ pay = Σ (vest 409A − strike) × shares", () => {
    const dispositions = facts.map((f) => f.isoDisposition!);
    expect(dispositions.every((d) => d.qualifying === false)).toBe(true);
    // Relational: each slice's pay is its own 100 shares × (6 − 1), never the line's 600.
    for (const d of dispositions) expect(d.pay).toBeCloseTo(100 * (6 - 1), 6);
    expect(sum(dispositions.map((d) => d.pay))).toBeCloseTo(600 * (6 - 1), 6);
    // Σ gain = proceeds − Σ (strike + pay) — the identity of the regular basis.
    expect(sum(facts.map((f) => f.gain))).toBeCloseTo(6_000 - 600 * 6, 6);
  });
  it("the tests run from the EXERCISE (one year from June 2026's last day), and `pay_from_vest` speaks per slice", () => {
    for (const f of facts) {
      expect(f.isoDisposition!.exerciseTestFrom).toBe("2027-07-01");
      expect(f.isoDisposition!.payFromVest?.arm).toBe("vest_value");
      expect(f.said).toContain(ISO_DISPOSITION_SAID.payFromVest);
    }
  });
});

describe("the early-exercise × the installment — an installment sale of a tranched lot", () => {
  /**
   * Founder stock bought 1 Mar 2026, 25% a year, no election; the 2027 and 2028 vests' pay on
   * file.
   */
  const FOUNDER = lotOf({});
  const vests = row(
    [
      line(2027, 3, 124_750, { incomeType: "W2_SALARY", label: "vest" }),
      line(2028, 3, 499_750, { incomeType: "W2_SALARY", label: "vest" }),
    ],
    2027,
    "vests",
  );
  /**
   * The deal: 300,000 shares, $600,000 at the closing (June 2028) + a $150,000 escrow released
   * June 2029.
   */
  const deal = row(
    [line(2028, 6, 600_000, { exitPayment: "CLOSING_CASH", sharesSold: 300_000 }), line(2029, 6, 150_000, { exitPayment: "ESCROW" })],
    2028,
    "deal",
  );
  const facts = saleFactsOfMilestone(deal, input([vests, deal], FOUNDER), YEAR);

  const sliceBases = 250_000 * 0.001 + 124_750 + 50_000 * 0.001 + (499_750 * 50_000) / 250_000;

  it("Σ gains = Σ payments − Σ slice bases", () => {
    expect(sum(facts.map((f) => f.proceeds))).toBeCloseTo(750_000, 6);
    expect(sum(facts.map((f) => f.gain))).toBeCloseTo(750_000 - sliceBases, 6);
    expect(sum(facts.map((f) => f.basis))).toBeCloseTo(sliceBases, 6);
    for (const f of facts) expect(f.installment!.contractBasis).toBeCloseTo(sliceBases, 6);
  });
  it("each payment is split by slice: its own character, read at the SALE day", () => {
    expect(facts.map((f) => [f.year, f.acquiredOn, f.longTerm])).toEqual([
      [2028, "2027-03-01", true],
      [2028, "2028-03-01", false],
      [2029, "2027-03-01", true],
      [2029, "2028-03-01", false],
    ]);
  });
  it("a payment's pieces sum to the payment, and its gain to the contract's own figure for that payment", () => {
    for (const year of [2028, 2029]) {
      const pieces = facts.filter((f) => f.year === year);
      const pay = year === 2028 ? 600_000 : 150_000;
      expect(sum(pieces.map((f) => f.proceeds))).toBeCloseTo(pay, 6);
      const ratio = pieces[0]!.installment!.grossProfitRatio;
      if (year === 2028) expect(sum(pieces.map((f) => f.gain))).toBeCloseTo(pay * ratio, 6);
    }
  });
});

describe("the early-exercise × the installment × the loss — a tranched contract below its basis counts its loss once", () => {
  const FOUNDER = lotOf({});
  const vests = row(
    [
      line(2027, 3, 124_750, { incomeType: "W2_SALARY", label: "vest" }),
      line(2028, 3, 499_750, { incomeType: "W2_SALARY", label: "vest" }),
    ],
    2027,
    "vests",
  );
  const deal: ProjectionMilestone = {
    ...row(
      [line(2028, 6, 150_000, { exitPayment: "CLOSING_CASH", sharesSold: 300_000 }), line(2029, 6, 50_000, { exitPayment: "ESCROW" })],
      2028,
      "deal",
    ),
    installmentStatedPriceByLot: { [FOUNDER.id]: 220_000 },
  };
  const facts = saleFactsOfMilestone(deal, input([vests, deal], FOUNDER), YEAR);

  it("the resolution year counts 25,000 − 5,000 = 20,000 across its pieces, each scaled by its basis share", () => {
    const resolution = facts.filter((f) => f.year === 2029);
    expect(resolution.length).toBe(2);
    expect(sum(resolution.map((f) => f.installment!.contractShare ?? 0))).toBeCloseTo(1, 9);
    expect(sum(resolution.map((f) => f.installment!.lossAtResolution))).toBeCloseTo(25_000, 6);
    expect(sum(resolution.map((f) => saleLossOf(f)))).toBeCloseTo(20_000, 6);
    expect(sum(facts.filter((f) => f.year === 2028).map((f) => saleLossOf(f)))).toBe(0);
  });
});

