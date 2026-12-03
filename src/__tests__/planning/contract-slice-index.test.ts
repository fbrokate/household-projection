import { describe, it, expect } from "vitest";
import { type ProjectionInput, type ProjectionMember, type ProjectionMilestone } from "../../planning/projection-engine.js";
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

describe("a one-slice contract's §1202 standing is the slice's", () => {
  it("the same 100,000 shares of the 1 Feb 2025 vest, sold Mar 2029: closing + escrow reads the plain SALE's exclusion", () => {
    const Q = lotOf({ acquiredOn: "2024-02-01", vestingStartsOn: "2024-02-01", qsbsAnswer: "YES" });
    const contract = row(
      [line(2029, 3, 1_000_000, { exitPayment: "CLOSING_CASH", sharesSold: 100_000 }), line(2030, 3, 100_000, { exitPayment: "ESCROW" })],
      2029,
      "contract",
    );
    const plain = row([line(2029, 3, 1_000_000, { exitPayment: "CLOSING_CASH", sharesSold: 100_000 })], 2029, "plain");
    const c = saleFactsOfMilestone(contract, input([contract], Q), YEAR);
    const p = saleFactsOfMilestone(plain, input([plain], Q), YEAR);
    expect(p.map((x) => x.standing.pct)).toEqual([0]);
    expect(c.map((x) => x.standing.pct)).toEqual([p[0]!.standing.pct, p[0]!.standing.pct]);
  });
});

describe("a contract with a closing line starts its FIFO at the one index's prefix sum", () => {
  it("after a SALE of 250,000, the deal's 2028 slices are the 2028 vest and the unvested shares; the contract basis is 500,050", () => {
    const FOUNDER = lotOf({});
    const vests = row(
      [line(2027, 3, 124_750, { incomeType: "W2_SALARY", label: "vest" }), line(2028, 3, 499_750, { incomeType: "W2_SALARY", label: "vest" })],
      2027,
      "vests",
    );
    const sale = row([line(2027, 6, 500_000, { exitPayment: "CLOSING_CASH", sharesSold: 250_000 })], 2027, "sale");
    const deal = row(
      [line(2028, 6, 600_000, { exitPayment: "CLOSING_CASH", sharesSold: 300_000 }), line(2029, 6, 150_000, { exitPayment: "ESCROW" })],
      2028,
      "deal",
    );
    const f = saleFactsOfMilestone(deal, input([vests, sale, deal], FOUNDER), YEAR);
    expect(f.filter((x) => x.year === 2028).map((x) => [x.acquiredOn, x.longTerm])).toEqual([
      ["2028-03-01", false],
      ["2028-06-01", false],
    ]);
    expect(f[0]!.installment!.contractBasis).toBeCloseTo(500_050, 6);
  });
});
