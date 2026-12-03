import { describe, it, expect } from "vitest";
import {
  lotEventIndexOf,
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
  type ProjectionYear,
} from "../../planning/projection-engine.js";
import { saleFactsOfMilestone } from "../../planning/sale-facts.js";
import type { CostLine } from "../../planning/cost-lines.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import { ISO_DISPOSITION_SAID } from "../../tax/iso-dispositions.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const YEAR = 2026;
const MFJ = "MARRIED_FILING_JOINTLY" as const;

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
    {
      id: "a-pay",
      label: "Salary",
      type: "W2_SALARY",
      annualAmount: 250_000,
      growthRate: 0,
      annualBonus: 0,
      startYear: null,
      endYear: null,
      amountByYear: {},
      stopsAtRetirement: true,
    },
  ],
};

const LOT: EngineEquityLot = {
  id: "lot-iso",
  memberId: "A",
  issuerName: "Startup",
  kind: "ISO",
  shares: 20_000,
  grantedOn: "2023-03-01",
  grantedMonthOnly: false,
  acquiredOn: null,
  acquiredMonthOnly: false,
  pricePaidPerShare: 1,
  valueAtAcquisitionPerShare: null,
  costBasisTotal: null,
  fmv409aPerShare: 16,
  fmv409aOn: "2026-01-15",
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
};

const PRE_PLAN: EngineEquityLot = {
  ...LOT,
  id: "lot-pre",
  shares: 10_000,
  grantedOn: "2025-03-01",
  acquiredOn: "2025-03-01",
  valueAtAcquisitionPerShare: 5,
  fmv409aPerShare: null,
  fmv409aOn: null,
};

function exercise(over: Partial<CostLine> = {}): CostLine {
  return {
    kind: "ONE_OFF_COST",
    label: "Exercise the options",
    amount: 20_000,
    share: null,
    startsAtYear: YEAR,
    startsAtMonth: 6,
    runsForMonths: null,
    priceYear: YEAR,
    equityLotId: LOT.id,
    namesLot: true,
    ...over,
  };
}

function sale(over: Partial<CostLine> = {}): CostLine {
  return {
    kind: "ONE_OFF_INFLOW",
    label: "Sell the shares",
    amount: 320_000,
    share: null,
    startsAtYear: YEAR,
    startsAtMonth: 11,
    runsForMonths: null,
    priceYear: YEAR,
    equityLotId: LOT.id,
    namesLot: true,
    exitPayment: "CLOSING_CASH",
    ...over,
  };
}

function row(lines: CostLine[], triggerYear = YEAR, id = `ms-${triggerYear}`): ProjectionMilestone {
  return { name: "Equity", milestoneId: id, type: "CUSTOM", triggerYear, triggerAge: null, anchor: "YEAR", memberId: "A", costLines: lines };
}

function input(milestones: ProjectionMilestone[], lots: Record<string, EngineEquityLot> = { [LOT.id]: LOT, [PRE_PLAN.id]: PRE_PLAN }, years = 5): ProjectionInput {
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
    equityLots: lots,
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
    taxConfig: statedTaxBasis(MFJ, "TX"),
  } as ProjectionInput;
}

const run = (i: ProjectionInput) => runProjection(i, { currentYear: YEAR }).years;
const yearOf = (ys: readonly ProjectionYear[], y: number) => ys.find((r) => r.year === y)!;
/**
 * The frame's year with `over` added, through `computeAnnualTax` at the projection's own year
 * (default cpi).
 */
const engineAt = (year: number, over: Partial<TaxableIncome>) =>
  computeAnnualTax({ ...emptyTaxableIncome(), w2Wages: 250_000, ...over }, MFJ, "TX", year);

const NONE = run(input([]));

describe("the worked example through the projection — a pre-plan exercise sold in 2026 (absolute)", () => {
  it("the year's tax rises by 84,668 − 37,468 = 47,200", () => {
    const y = yearOf(run(input([row([sale({ equityLotId: PRE_PLAN.id, amount: 250_000, startsAtMonth: 4 })])])), YEAR);
    expect(y.totalTax - yearOf(NONE, YEAR).totalTax).toBeCloseTo(47_200, 2);
    expect(y.ficaTax - yearOf(NONE, YEAR).ficaTax).toBeCloseTo(7_600, 2); // NIIT only: the pay is no FICA wage
  });
  it("sold 1 Mar 2026 (exercised 1 Jun 2025) → 107,008 − 37,468 = 69,540", () => {
    const lots = { [PRE_PLAN.id]: { ...PRE_PLAN, acquiredOn: "2025-06-01" } };
    const y = yearOf(run(input([row([sale({ equityLotId: PRE_PLAN.id, amount: 250_000, startsAtMonth: 3 })])], lots)), YEAR);
    expect(y.totalTax - yearOf(NONE, YEAR).totalTax).toBeCloseTo(69_540, 2);
  });
});

describe("through the lot — exercised by a line and sold in the same month at $16 (absolute)", () => {
  const y = yearOf(run(input([row([exercise(), sale({ startsAtMonth: 6 })])])), YEAR);
  it("no preference (the carve-out); $300,000 of pay: the tax rises by 81,300.50 and no NIIT", () => {
    expect(y.isoAmt?.bargainElement ?? 0).toBe(0);
    expect(y.totalTax - yearOf(NONE, YEAR).totalTax).toBeCloseTo(81_300.5, 2);
    expect(y.ficaTax).toBeCloseTo(yearOf(NONE, YEAR).ficaTax, 6);
  });
});

describe("through the lot + the worked example — exercised June 2026, sold March 2028 at $16", () => {
  const ys = run(input([row([exercise()]), row([sale({ startsAtYear: 2028, startsAtMonth: 3 })], 2028)]));
  const y = yearOf(ys, 2028);
  it("2026 carries the preference (300,000) and the credit it creates", () => {
    expect(yearOf(ys, YEAR).isoAmt!.bargainElement).toBe(300_000);
  });
  it("2028: qualifying and long term from the line's day (30 Jun 2026); the AMT basis is the value at exercise (adjustment −300,000)", () => {
    const r = engineAt(2028, { longTermCapitalGains: 300_000, amtDispositionAdjustment: -300_000, minimumTaxCreditAvailable: y.isoAmt!.creditAvailable });
    expect(y.isoAmt!.creditUsed).toBeCloseTo(r.amt.creditUsed, 2);
    expect(y.federalTax).toBeCloseTo(r.federalIncomeTax, 2);

    const strikeBasis = engineAt(2028, { longTermCapitalGains: 300_000, minimumTaxCreditAvailable: y.isoAmt!.creditAvailable });
    expect(r.amt.creditUsed - strikeBasis.amt.creditUsed).toBeGreaterThan(40_000);
  });
});

describe("a later-year DISQUALIFYING sale of an in-plan exercise — the index carries the ISO-exercise value into 2027 (relational)", () => {
  // Exercised June 2026 (the preference counted in 2026), sold January 2027 at $16: short
  // term, disqualifying.
  const ys = run(input([row([exercise()]), row([sale({ startsAtYear: 2027, startsAtMonth: 1 })], 2027)]));
  const y = yearOf(ys, 2027);
  it("2027: pay 300,000, no gain; the reversal −300,000 is AMTI-only — the credit used is the engine's on that income", () => {
    const r = engineAt(2027, { nonFicaCompensation: 300_000, isoDispositionAmtReversal: -300_000, minimumTaxCreditAvailable: y.isoAmt!.creditAvailable });
    expect(y.isoAmt!.creditUsed).toBeCloseTo(r.amt.creditUsed, 2);
    expect(y.federalTax).toBeCloseTo(r.federalIncomeTax, 2);
    expect(y.ficaTax).toBeCloseTo(engineAt(2027, {}).ficaTax, 2); // no FICA, no NIIT on the pay
  });
});

describe("the one index — built once, ordered by month, then row, then line", () => {
  it("the first exercise wins; sales in order", () => {
    const ms = [
      row([sale({ startsAtYear: 2028, startsAtMonth: 3 })], 2028, "b"),
      row([exercise({ startsAtMonth: 9 }), exercise({ startsAtMonth: 6 })], YEAR, "a"),
      row([sale({ startsAtYear: 2027, startsAtMonth: 1, sharesSold: 5_000 })], 2027, "c"),
    ];
    const idx = lotEventIndexOf(ms, [memberA], YEAR);

    const { exercise: firstExercise, sales } = idx.get(LOT.id)!;
    expect({ exercise: firstExercise, sales }).toEqual({
      exercise: { lotId: LOT.id, monthIndex: YEAR * 12 + 5 },
      sales: [
        { lotId: LOT.id, monthIndex: 2027 * 12, sharesSold: 5_000 },
        { lotId: LOT.id, monthIndex: 2028 * 12 + 2, sharesSold: null },
      ],
    });
  });
});

describe("the sale facts — the split shown, both dates", () => {
  it("row: pay 40,000, gain 200,000, both dates; `sale.said.iso_early_sale_overstated` no longer said", () => {
    const ms = row([sale({ equityLotId: PRE_PLAN.id, amount: 250_000, startsAtMonth: 4 })]);
    const [f] = saleFactsOfMilestone(ms, input([ms]), YEAR);
    expect(f.gain).toBe(200_000);
    expect(f.longTerm).toBe(true);
    expect(f.isoDisposition).toMatchObject({ qualifying: false, pay: 40_000, grantTestFrom: "2027-03-02", exerciseTestFrom: "2026-03-02" });
    expect(f.said).toEqual(expect.arrayContaining([ISO_DISPOSITION_SAID.qualifiesFrom, ISO_DISPOSITION_SAID.disqualifyingPay]));

    expect(f.said).not.toContain(ISO_DISPOSITION_SAID.creditAcrossFilingChangeNotComputed);
    expect(f.said).not.toContain("sale.said.iso_early_sale_overstated");
  });
  it("the same sale with a divorce in 2028: the filing status changes after the AMT year → the line speaks", () => {
    const ms = row([sale({ equityLotId: PRE_PLAN.id, amount: 250_000, startsAtMonth: 4 })]);
    const divorce: ProjectionMilestone = {
      name: "Separating",
      milestoneId: "div",
      type: "DIVORCE",
      triggerYear: 2028,
      triggerAge: null,
      anchor: "YEAR",
      memberId: "A",
      costLines: [{ kind: "ONE_OFF_COST", label: "Legal", amount: 5_000, share: null, startsAtYear: 2028, startsAtMonth: 6, runsForMonths: null }],
    };
    const [f] = saleFactsOfMilestone(ms, input([ms, divorce]), YEAR);
    expect(f.isoDisposition!.amtDispositionAdjustment !== 0 || f.isoDisposition!.isoDispositionAmtReversal !== 0).toBe(true);
    expect(f.said).toContain(ISO_DISPOSITION_SAID.creditAcrossFilingChangeNotComputed);
  });
  it("a divorce in the plan's LAST year (2030) still changes the status after the AMT year → the line speaks", () => {
    const ms = row([sale({ equityLotId: PRE_PLAN.id, amount: 250_000, startsAtMonth: 4 })]);
    const divorce: ProjectionMilestone = {
      name: "Separating",
      milestoneId: "div-last",
      type: "DIVORCE",
      triggerYear: 2030,
      triggerAge: null,
      anchor: "YEAR",
      memberId: "A",
      costLines: [{ kind: "ONE_OFF_COST", label: "Legal", amount: 5_000, share: null, startsAtYear: 2030, startsAtMonth: 6, runsForMonths: null }],
    };
    const [f] = saleFactsOfMilestone(ms, input([ms, divorce]), YEAR);
    expect(f.said).toContain(ISO_DISPOSITION_SAID.creditAcrossFilingChangeNotComputed);
  });
  it("CONTROL — a non-ISO lot's facts carry no disposition", () => {
    const bought = { ...PRE_PLAN, id: "lot-b", kind: "BOUGHT" as const };
    const ms = row([sale({ equityLotId: "lot-b", amount: 250_000, startsAtMonth: 4 })]);
    const [f] = saleFactsOfMilestone(ms, input([ms], { "lot-b": bought }), YEAR);
    expect(f.isoDisposition).toBeNull();
  });
});

describe("the index's month guard — an exercise line after the sale's month is not the sale's exercise", () => {
  it("a Feb 2026 sale reads the lot (from LOT, 2025-03-01), never the June 2027 line: pay (5 − 1) × 20,000 = 80,000", () => {
    const lots = { [LOT.id]: { ...LOT, acquiredOn: "2025-03-01", valueAtAcquisitionPerShare: 5 } };
    const ms = row([sale({ startsAtMonth: 2 }), exercise({ startsAtYear: 2027, startsAtMonth: 6 })]);
    const [f] = saleFactsOfMilestone(ms, input([ms], lots), YEAR);
    expect(f.isoDisposition?.exercise.from).toBe("LOT");
    expect(f.isoDisposition?.exercise.exercisedOn).toBe("2025-03-01");
    expect(f.isoDisposition?.pay).toBe(80_000);
  });
});
