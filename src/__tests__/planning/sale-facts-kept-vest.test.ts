import { describe, it, expect } from "vitest";
import type { CostLine } from "../../planning/cost-lines.js";
import { runProjection, type ProjectionInput, type ProjectionMember, type ProjectionMilestone } from "../../planning/projection-engine.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { momentYearDeltas, publishedSaleFigures, saleFactsOfMilestone, saleYearsNotComputed } from "../../planning/sale-facts.js";
import { SALE_SAID } from "../../tax/section-1202.js";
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

const lotOf = (over: Partial<EngineEquityLot> = {}): EngineEquityLot => ({
  id: "lot",
  memberId: "A",
  issuerName: "Acme",
  kind: "BOUGHT",
  shares: 10_000,
  grantedOn: null,
  grantedMonthOnly: false,
  acquiredOn: "2019-03-01",
  acquiredMonthOnly: false,
  pricePaidPerShare: null,
  valueAtAcquisitionPerShare: null,
  costBasisTotal: 100_000,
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
  ...over,
});

const line = (exitPayment: string, amount: number, year: number, month: number, over: Partial<CostLine> = {}): CostLine => ({
  kind: "ONE_OFF_INFLOW",
  label: exitPayment,
  amount,
  share: null,
  startsAtYear: year,
  startsAtMonth: month,
  runsForMonths: null,
  priceYear: YEAR,
  equityLotId: "lot",
  namesLot: true,
  exitPayment: exitPayment as CostLine["exitPayment"],
  ...over,
});

const row = (lines: CostLine[], milestoneId = "exit"): ProjectionMilestone => ({
  name: "The exit",
  milestoneId,
  type: "WINDFALL",
  triggerYear: lines[0]!.startsAtYear,
  triggerAge: null,
  anchor: "YEAR",
  memberId: "A",
  costLines: lines,
});

/** The row's projection input (one lot, the row alone). */
function inputOf(lines: CostLine[], lots: EngineEquityLot | readonly EngineEquityLot[], earlier: readonly CostLine[][] = []) {
  const ms = row(lines);
  const lotList = Array.isArray(lots) ? lots : [lots as EngineEquityLot];
  const input = {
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
    members: [member],
    milestones: [...earlier.map((l, i) => row(l, `earlier-${i}`)), ms],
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

    taxConfig: statedTaxBasis("SINGLE", "CA"),
    equityLots: Object.fromEntries(lotList.map((l) => [l.id, l])),
  } as ProjectionInput;
  return { ms, input };
}

const RSU_NO_VEST = lotOf({ kind: "RSU", shares: 1_000, acquiredOn: "2025-01-15", costBasisTotal: null, valueAtAcquisitionPerShare: null });
const SALE_2027 = [line("CLOSING_CASH", 50_000, 2027, 6)];

describe("a kept-vest lot with no vest value is not computed", () => {
  it("the facts: gain and basis publish null; said is kept_vest_lot alone (no no_basis)", () => {
    const { ms, input } = inputOf(SALE_2027, RSU_NO_VEST);
    const [f] = saleFactsOfMilestone(ms, input, YEAR);
    expect(f!.notComputed).toBe("KEPT_VEST_BASIS");
    expect(publishedSaleFigures(f!)).toEqual({ basis: null, gain: null });
    expect(f!.proceeds).toBe(50_000);
    expect(f!.said).toContain(SALE_SAID.notComputedKeptVestLot);
    expect(f!.said).not.toContain(SALE_SAID.noBasis);
    expect(saleYearsNotComputed([f!])).toEqual(new Set([2027]));
  });

  it("the engine: the sale year's tax with the sale − without it = $0 federal, state and FICA/NIIT; the cash still lands", () => {
    const { ms, input } = inputOf(SALE_2027, RSU_NO_VEST);
    const without = runProjection({ ...input, milestones: [] } as ProjectionInput, { currentYear: YEAR }).years;
    const withIt = runProjection(input, { currentYear: YEAR }).years;
    const [d] = momentYearDeltas(without, withIt, [2027]);
    expect([d!.federalTax, d!.stateTax, d!.ficaAndNiit]).toEqual([0, 0, 0]);
    expect(d!.netWorth).toBeGreaterThan(40_000); // $50,000 of cash lands (growth and inflation aside), no tax taken

    const [w] = momentYearDeltas(without, withIt, [2027], saleYearsNotComputed(saleFactsOfMilestone(ms, input, YEAR)));
    expect([w!.totalTax, w!.federalTax, w!.stateTax, w!.ficaAndNiit]).toEqual([null, null, null, null]);
  });

  it("control: a vest value of $40 → basis $40,000, gain $10,000, counted; no kept_vest_lot", () => {
    const { ms, input } = inputOf(SALE_2027, { ...RSU_NO_VEST, valueAtAcquisitionPerShare: 40 });
    const [f] = saleFactsOfMilestone(ms, input, YEAR);
    expect(f!.notComputed).toBeUndefined();
    expect(publishedSaleFigures(f!)).toEqual({ basis: 40_000, gain: 10_000 });
    expect(f!.said).not.toContain(SALE_SAID.notComputedKeptVestLot);
    const without = runProjection({ ...input, milestones: [] } as ProjectionInput, { currentYear: YEAR }).years;
    const withIt = runProjection(input, { currentYear: YEAR }).years;
    const [c] = momentYearDeltas(without, withIt, [2027]);

    expect(c!.federalTax!).toBeGreaterThan(0);
    expect(c!.stateTax!).toBeGreaterThan(0);
    expect(c!.ficaAndNiit!).toBeGreaterThan(0);
  });
});
