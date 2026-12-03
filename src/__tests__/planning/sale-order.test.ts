import { describe, it, expect } from "vitest";
import { lotEventIndexOf, lotStandingIndexOf, type ProjectionInput, type ProjectionMember, type ProjectionMilestone } from "../../planning/projection-engine.js";
import type { CostLine } from "../../planning/cost-lines.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { saleFactsOfMilestone } from "../../planning/sale-facts.js";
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

describe("a closing-less contract starts its FIFO after the sales dated before it", () => {
  const FOUNDER = lotOf({});
  const vests = row(
    [line(2027, 3, 124_750, { incomeType: "W2_SALARY", label: "vest" }), line(2028, 3, 499_750, { incomeType: "W2_SALARY", label: "vest" })],
    2027,
    "vests",
  );
  const sale = row([line(2027, 6, 500_000, { exitPayment: "CLOSING_CASH", sharesSold: 250_000 })], 2027, "sale");
  const escrow = row([line(2029, 6, 150_000, { exitPayment: "ESCROW" })], 2029, "escrow");

  it("the escrow's FIFO start is 250,000 (the one index's prefix sum at its first dated line)", () => {
    const rows = [vests, sale, escrow];
    const index = lotStandingIndexOf(lotEventIndexOf(rows, [memberA], YEAR), { lot: FOUNDER });
    expect(index.soldBefore.get(escrow.costLines[0]!)).toBe(250_000);
  });

  it("the 1 Mar 2027 tranche's 125,000 basis is recovered ONCE: the contract's basis is 500,500 (red: 625,500)", () => {
    const f = saleFactsOfMilestone(escrow, input([vests, sale, escrow], FOUNDER), YEAR);
    expect(f[0]!.installment!.contractBasis).toBeCloseTo(500_500, 6);
    expect(f.map((x) => x.year)).toEqual([2029, 2029, 2029]);
    expect(f.map((x) => x.acquiredOn)).toEqual(["2028-03-01", "2029-03-01", "2029-06-01"]);
  });
});

describe("the sale-order measurement: the rest of the lot, never the whole lot again", () => {
  const BOUGHT = lotOf({
    kind: "BOUGHT",
    shares: 10_000,
    acquiredOn: "2019-03-01",
    pricePaidPerShare: null,
    valueAtAcquisitionPerShare: null,
    costBasisTotal: 1_000_000,
    election83b: null,
    vestingStartsOn: null,
    vestingMonths: null,
    cliffMonths: null,
    vestingEveryMonths: null,
  });
  const sale = row([line(2026, 1, 600_000, { exitPayment: "CLOSING_CASH", sharesSold: 4_000 })], 2026, "sale");

  it("SALE 4,000 then an escrow-only 600,000: 6,000 shares, basis 600,000, gain 0 — Σ basis 1,000,000 (red: 1,400,000)", () => {
    const escrow = row([line(2027, 3, 600_000, { exitPayment: "ESCROW" })], 2027, "escrow");
    const all = input([sale, escrow], BOUGHT);
    const s = saleFactsOfMilestone(sale, all, YEAR);
    const e = saleFactsOfMilestone(escrow, all, YEAR);
    expect(s.map((x) => [x.basis, x.gain])).toEqual([[400_000, 200_000]]);
    expect(e).toHaveLength(1);
    expect(e[0]!.installment!.contractBasis).toBeCloseTo(600_000, 6);
    expect(e[0]!.gain).toBe(0);
    expect(s[0]!.basis + e[0]!.installment!.contractBasis).toBeCloseTo(1_000_000, 6);
  });

  it("control: a contract WITH a closing line of 3,000 shares reads 225,000 + 75,000 = 300,000, unchanged", () => {
    const deal = row(
      [line(2026, 6, 450_000, { exitPayment: "CLOSING_CASH", sharesSold: 3_000 }), line(2027, 3, 150_000, { exitPayment: "ESCROW" })],
      2026,
      "deal",
    );
    const f = saleFactsOfMilestone(deal, input([sale, deal], BOUGHT), YEAR);
    expect(f.map((x) => x.basis)).toEqual([225_000, 75_000]);
  });
});

describe("the closing-less contract's first dated line moves FIFO (later lines move 0)", () => {
  it("a SALE after the escrow-only contract starts after the rest of the lot it sold; its second payment moves nothing", () => {
    const FOUNDER = lotOf({});
    const first = row([line(2027, 6, 500_000, { exitPayment: "CLOSING_CASH", sharesSold: 250_000 })], 2027, "first");
    const contract = row([line(2028, 6, 100_000, { exitPayment: "ESCROW" }), line(2029, 6, 50_000, { exitPayment: "EARN_OUT" })], 2028, "contract");
    const later = row([line(2030, 6, 10_000, { exitPayment: "CLOSING_CASH", sharesSold: 1_000 })], 2030, "later");
    const index = lotStandingIndexOf(lotEventIndexOf([first, contract, later], [memberA], YEAR), { lot: FOUNDER });
    expect(index.soldBefore.get(contract.costLines[0]!)).toBe(250_000);
    expect(index.soldBefore.get(contract.costLines[1]!)).toBe(1_000_000);
    expect(index.soldBefore.get(later.costLines[0]!)).toBe(1_000_000);
  });
});
