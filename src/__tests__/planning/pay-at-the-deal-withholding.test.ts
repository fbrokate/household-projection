import { describe, expect, it } from "vitest";
import type { CostLine } from "../../planning/cost-lines.js";
import { runProjection, type ProjectionInput, type ProjectionMilestone } from "../../planning/projection-engine.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const YEAR = 2026;

const nsoLot = {
  id: "lot-1",
  memberId: "A",
  issuerName: "Acme Inc",
  kind: "NSO",
  shares: 10_000,
  grantedOn: "2023-01-15",
  grantedMonthOnly: false,
  acquiredOn: "2026-06-01",
  acquiredMonthOnly: false,
  pricePaidPerShare: 2,
  valueAtAcquisitionPerShare: 30,
  costBasisTotal: null,
  fmv409aPerShare: null,
  fmv409aOn: null,
  election83b: null,
  qsbsAnswer: null,
  section1244Answer: null,
  vestingStartsOn: null,
  vestingStartsMonthOnly: false,
  vestingMonths: null,
  cliffMonths: null,
  vestingEveryMonths: null,
  exerciseWindowDays: null,
  sourceType: "STATED_ESTIMATE",
  workStates: [],
} as EngineEquityLot;

const line = (over: Partial<CostLine>): CostLine => ({
  kind: "ONE_OFF_INFLOW",
  label: "line",
  amount: 0,
  share: null,
  startsAtYear: YEAR,
  startsAtMonth: 6,
  runsForMonths: null,
  priceYear: YEAR,
  ...over,
});

const PAY = line({ id: "pay", label: "The exercise", amount: 280_000, incomeType: "W2_SALARY", equityLotId: "lot-1", namesLot: true });
const STRIKE = line({ id: "strike", kind: "ONE_OFF_COST", label: "The strike", amount: 20_000 });
const SALE = line({ id: "sale", label: "The sale", amount: 300_000, equityLotId: "lot-1", namesLot: true, exitPayment: "CLOSING_CASH", sharesSold: 10_000 });

const row = (lines: CostLine[]): ProjectionMilestone => ({
  name: "The exit",
  milestoneId: "ms-exit",
  type: "WINDFALL",
  triggerYear: YEAR,
  triggerAge: null,
  anchor: "YEAR",
  memberId: "A",
  costLines: lines,
});

const input = (milestones: ProjectionMilestone[]): ProjectionInput =>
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
    members: [
      {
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
      },
    ],
    milestones,
    snapshot: {
      totalAssets: 1_000_000,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 1_000_000,
      currentAnnualIncome: 0,
      currentAnnualSpending: 30_000,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
    },
    projectionYears: 2,
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "TX"),
    equityLots: { "lot-1": nsoLot },
  }) as ProjectionInput;

const y = (i: ProjectionInput) => runProjection(i, { currentYear: YEAR }).years[0]!;

describe("the NSO exercise and the same-month sale at $30, one row", () => {
  const without = y(input([]));
  const all = y(input([row([PAY, STRIKE, SALE])]));
  const payOnly = y(input([row([PAY])]));

  it("the tax is the pay-at-the-deal the worked example exactly: the exercise income tax $74,740, line 24 Δ $77,260 — the sale adds $0", () => {
    const line24 = all.federalReturn.totalTax - without.federalReturn.totalTax;
    const taxOnPay = line24 - (all.federalReturn.additionalMedicareTax - without.federalReturn.additionalMedicareTax);
    expect(taxOnPay).toBeCloseTo(74_740, 6);
    expect(line24).toBeCloseTo(77_260, 6);
    expect(all.totalTax).toBeCloseTo(payOnly.totalTax, 6);
  });

  it("no draw in either run", () => {
    expect(all.withdrawalByPool.total).toBe(0);
    expect(without.withdrawalByPool.total).toBe(0);
  });

  it("cash: −13,140 − 20,000 (the strike) + 300,000 (the proceeds) = +$266,860", () => {
    expect(all.netWorth - without.netWorth).toBeCloseTo(266_860, 4);
  });
});
