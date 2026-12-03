import { describe, it, expect } from "vitest";
import type { CostLine } from "../../planning/cost-lines.js";
import type { ProjectionInput, ProjectionMember, ProjectionMilestone } from "../../planning/projection-engine.js";
import { saleFactsOfMilestone } from "../../planning/sale-facts.js";
import { saleDateVariants } from "../../planning/answer-variants.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const YEAR = 2026;

const member: ProjectionMember = {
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

const ISO: EngineEquityLot = {
  id: "iso",
  memberId: "A",
  issuerName: "Startup",
  kind: "ISO",
  shares: 12_000,
  grantedOn: "2024-01-01",
  grantedMonthOnly: false,
  acquiredOn: "2025-12-01",
  acquiredMonthOnly: false,
  pricePaidPerShare: 1,
  valueAtAcquisitionPerShare: 1,
  costBasisTotal: null,
  fmv409aPerShare: 6,
  fmv409aOn: "2026-01-01",
  election83b: "NO",
  qsbsAnswer: null,
  section1244Answer: null,
  vestingStartsOn: "2026-01-01",
  vestingStartsMonthOnly: false,
  vestingMonths: 12,
  cliffMonths: 0,
  vestingEveryMonths: 1,
  exerciseWindowDays: null,
  sourceType: "STATED_ESTIMATE",
  workStates: [],
};

const sale = (lotId: string, year: number, month: number, shares: number): CostLine => ({
  kind: "ONE_OFF_INFLOW",
  label: "sale",
  amount: shares * 20,
  share: null,
  startsAtYear: year,
  startsAtMonth: month,
  runsForMonths: null,
  priceYear: YEAR,
  equityLotId: lotId,
  namesLot: true,
  exitPayment: "CLOSING_CASH",
  sharesSold: shares,
});

const row = (lines: CostLine[]): ProjectionMilestone => ({
  name: "r",
  milestoneId: "r",
  type: "WINDFALL",
  triggerYear: 2026,
  triggerAge: null,
  anchor: "YEAR",
  memberId: "A",
  costLines: lines,
});

const input = (ms: ProjectionMilestone, lot: EngineEquityLot): ProjectionInput =>
  ({
    assumptions: {
      inflationRate: 0,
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
    members: [member],
    milestones: [ms],
    snapshot: {
      totalAssets: 0,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 0,
      currentAnnualSpending: 60_000,
      currentAnnualIncome: 0,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
    },
    projectionYears: 5,
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "TX"),
    equityLots: { [lot.id]: lot },
  }) as ProjectionInput;

const variantsOf = (ms: ProjectionMilestone, lot: EngineEquityLot) =>
  saleDateVariants(saleFactsOfMilestone(ms, input(ms, lot), YEAR)).filter((v) => v.kind === "LONG_TERM");

describe("a long-term run that crosses another sale of a lot sold FIFO by vest is not offered", () => {
  const base = row([sale("iso", 2026, 10, 9_000), sale("iso", 2027, 1, 3_000)]);
  it("the stated run: line 0 sells the Feb–Oct 2026 vests, short term; line 1 three long-term slices", () => {
    const f = saleFactsOfMilestone(base, input(base, ISO), YEAR);
    expect(f.filter((x) => x.lineIndex === 0).map((x) => [x.acquiredOn, x.longTerm])).toEqual(
      ["02", "03", "04", "05", "06", "07", "08", "09", "10"].map((m) => [`2026-${m}-01`, false]),
    );
    expect(f.filter((x) => x.lineIndex === 1).map((x) => x.longTerm)).toEqual([true, true, true]);
    expect(f.find((x) => x.lineIndex === 0)!.laterSaleMonthIndex).toBe(2027 * 12);
    expect(f.find((x) => x.lineIndex === 1)!.laterSaleMonthIndex).toBeUndefined();
  });
  it("line 0's run (Jan 2027, the qualifying day's month — EQ2) lands ON line 1's Jan 2027 sale: NOT offered (red: [0, 2027, 1])", () => {
    expect(variantsOf(base, ISO).map((v) => [v.lineIndex, v.year, v.month])).toEqual([]);
  });
  it("the same line with no later sale crosses nothing: its run is offered at the qualifying day (2 Dec 2026 → Jan 2027)", () => {
    const alone = row([sale("iso", 2026, 10, 9_000)]);
    expect(variantsOf(alone, ISO).map((v) => [v.lineIndex, v.from, v.year, v.month])).toEqual([[0, "2026-12-02", 2027, 1]]);
  });
  it("under YES (an ISO is sliced by vest) the crossing rule holds the same: line 0's run absent", () => {
    expect(variantsOf(base, { ...ISO, election83b: "YES" }).map((v) => [v.lineIndex, v.year, v.month])).toEqual([]);
  });
  it("a run one month BEFORE the next sale is offered: line 1 moved to Feb 2027 — line 0's Jan 2027 run stands", () => {
    const later = row([sale("iso", 2026, 10, 9_000), sale("iso", 2027, 2, 3_000)]);
    expect(variantsOf(later, ISO).filter((v) => v.lineIndex === 0).map((v) => [v.year, v.month])).toEqual([[2027, 1]]);
  });
});

describe("a line with shares still unvested on its stated day gets no date variant", () => {
  it("12,000 sold 1 Jun 2026: the Jul 2026 – Jan 2027 vests are clamped to the sale day; no LONG_TERM run (red: one)", () => {
    const ms = row([sale("iso", 2026, 6, 12_000)]);
    const f = saleFactsOfMilestone(ms, input(ms, ISO), YEAR);
    expect(f.filter((x) => x.unvestedAtSale === true).map((x) => x.sharesSold)).toEqual([1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000]);
    expect(variantsOf(ms, ISO)).toEqual([]);
  });
});

describe("control — a lot of one acquisition keeps its run past a later sale (its shares are alike)", () => {
  it("BOUGHT 1 Mar 2026: line 0 keeps its Apr 2027 run though line 1 sells in Jan 2027", () => {
    const bought: EngineEquityLot = {
      ...ISO,
      id: "b",
      kind: "BOUGHT",
      acquiredOn: "2026-03-01",
      grantedOn: null,
      election83b: null,
      vestingStartsOn: null,
      vestingMonths: null,
      cliffMonths: null,
      vestingEveryMonths: null,
      costBasisTotal: 12_000,
    };
    const ms = row([sale("b", 2026, 10, 9_000), sale("b", 2027, 1, 3_000)]);
    expect(variantsOf(ms, bought).map((v) => [v.lineIndex, v.year, v.month])).toEqual([
      [0, 2027, 4],
      [1, 2027, 4],
    ]);
  });
});
