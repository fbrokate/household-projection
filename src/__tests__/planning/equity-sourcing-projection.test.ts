/**
 * Equity pay sourced by state, through the projection.
 *
 * Every figure is the projection's own (`ProjectionYear`), relational to the engine's own
 * state table at the year's AGI: inflation 0, every return 0, cash well above the tax (no
 * draw, no gross-up), a WINDFALL row carrying the lotted pay line.
 */
import { describe, expect, it } from "vitest";
import type { CostLine } from "../../planning/cost-lines.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { payAtTheDealBlock } from "../../planning/pay-at-the-deal-moment.js";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import { PAY_WITHHOLDING_SAID, STATE_WITHHOLDING_SAID } from "../../tax/supplemental-withholding.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const NOW = 2026;

function member(salary: number): ProjectionMember {
  return {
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
        annualAmount: salary,
        growthRate: 0,
        annualBonus: 0,
        startYear: null,
        endYear: null,
        amountByYear: {},
        stopsAtRetirement: true,
      },
    ],
  } as ProjectionMember;
}

function lot(over: Partial<EngineEquityLot> = {}): EngineEquityLot {
  return {
    id: "lot-1",
    memberId: "A",
    issuerName: "Acme Inc",
    kind: "RSU",
    shares: 10_000,
    grantedOn: "2024-01-01",
    grantedMonthOnly: false,
    acquiredOn: null,
    acquiredMonthOnly: false,
    pricePaidPerShare: null,
    valueAtAcquisitionPerShare: null,
    costBasisTotal: null,
    fmv409aPerShare: null,
    fmv409aOn: null,
    election83b: null,
    qsbsAnswer: null,
    section1244Answer: null,
    vestingStartsOn: "2024-01-01",
    vestingStartsMonthOnly: false,
    vestingMonths: 36,
    cliffMonths: 36,
    vestingEveryMonths: null,
    exerciseWindowDays: null,
    sourceType: "STATED_ESTIMATE",
    workStates: [],
    ...over,
  } as EngineEquityLot;
}

function pay(amount: number, year: number, month: number): CostLine {
  return {
    id: "pay-1",
    kind: "ONE_OFF_INFLOW",
    label: "RSUs vest",
    amount,
    share: null,
    startsAtYear: year,
    startsAtMonth: month,
    runsForMonths: null,
    priceYear: year,
    incomeType: "W2_SALARY",
    equityLotId: "lot-1",
    namesLot: true,
  } as CostLine;
}

function row(lines: CostLine[], year: number): ProjectionMilestone {
  return {
    name: "The vest",
    milestoneId: "ms-vest",
    type: "WINDFALL",
    triggerYear: year,
    triggerAge: null,
    anchor: "YEAR",
    memberId: "A",
    costLines: lines,
  } as ProjectionMilestone;
}

function input(milestones: ProjectionMilestone[], opts: { salary: number; state: string; lots: EngineEquityLot[] }): ProjectionInput {
  return {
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
    members: [member(opts.salary)],
    milestones,
    snapshot: {
      totalAssets: 2_000_000,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 2_000_000,
      currentAnnualIncome: 0,
      currentAnnualSpending: 30_000,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
    },
    projectionYears: 2,
    taxConfig: statedTaxBasis("SINGLE", opts.state),
    equityLots: Object.fromEntries(opts.lots.map((l) => [l.id, l])),
  } as ProjectionInput;
}

const yearOf = (i: ProjectionInput, year: number) => runProjection(i, { currentYear: NOW }).years.find((y) => y.year === year)!;
/** The engine's own full-year state tax on wages (the projection's default inflation). */
const fullYear = (wages: number, state: string, year: number) =>
  computeAnnualTax({ ...emptyTaxableIncome(), w2Wages: wages }, "SINGLE", state, year).stateTax;

describe("through the projection — a TX household; its CA-earned RSU (CA 24 / TX 12) vests 1 Jan 2027 at $300,000", () => {
  const sourced = input([row([pay(300_000, 2027, 1)], 2027)], {
    salary: 200_000,
    state: "TX",
    lots: [lot({ workStates: [{ stateCode: "CA", months: 24 }, { stateCode: "TX", months: 12 }] })],
  });
  it("2027: AGI $500,000; CA = 0.4 × the engine's full-year CA at that AGI; 2026 untouched", () => {
    const y = yearOf(sourced, 2027);
    expect(y.adjustedGrossIncome).toBeCloseTo(500_000, 6);
    expect(y.stateTax).toBeCloseTo(0.4 * fullYear(500_000, "CA", 2027), 6);
    expect(y.stateTax).toBeGreaterThan(0);
    expect(yearOf(sourced, 2026).stateTax).toBe(0);
  });
  it("the same lot naming only Texas: 2027 byte-identical to a lot with no rows", () => {
    const only = input([row([pay(300_000, 2027, 1)], 2027)], { salary: 200_000, state: "TX", lots: [lot({ workStates: [{ stateCode: "TX", months: 36 }] })] });
    const none = input([row([pay(300_000, 2027, 1)], 2027)], { salary: 200_000, state: "TX", lots: [lot()] });
    expect(yearOf(only, 2027)).toEqual(yearOf(none, 2027));
    expect(yearOf(none, 2027).stateTax).toBe(0);
  });
});

describe("the source arm and its sentences reach the year", () => {
  const nyRsu = input([row([pay(300_000, 2027, 1)], 2027)], {
    salary: 200_000,
    state: "TX",
    lots: [lot({ workStates: [{ stateCode: "NY", months: 24 }, { stateCode: "TX", months: 12 }] })],
  });
  it("year carries `equitySourcing` with the sentence; NY on the whole: 0.6 × the engine full-year NY", () => {
    const y = yearOf(nyRsu, 2027);
    expect(y.equitySourcing?.says[0]?.key).toBe("equity.sourcing.unverifiedHigher");
    expect(y.equitySourcing?.says[0]?.slots).toEqual({ states: "NY, TX", taken: "NY", reason: "UNVERIFIED_KIND" });
    expect(y.stateTax).toBeCloseTo(0.6 * fullYear(500_000, "NY", 2027), 6);
  });
  it("a year with no lotted pay has no `equitySourcing` key (byte-identical shape)", () => {
    expect("equitySourcing" in yearOf(nyRsu, 2026)).toBe(false);
  });
});

describe("through the block — a CA resident, salary $250,000, an RSU of $50,000 in 2026, the flat rate unanswered", () => {
  const ms = row([pay(50_000, 2026, 6)], 2026);
  const withIt = input([ms], { salary: 250_000, state: "CA", lots: [lot({ vestingMonths: 29, cliffMonths: 29 })] });
  const without = input([], { salary: 250_000, state: "CA", lots: [lot({ vestingMonths: 29, cliffMonths: 29 })] });
  it("withheld 6.6% × 50,000 = 3,300; Δ CA 4,752 → due 1,452.00; said: the lower CA rate", () => {
    const a = runProjection(withIt, { currentYear: NOW }).years;
    const b = runProjection(without, { currentYear: NOW }).years;
    const [block] = payAtTheDealBlock(ms, withIt, NOW, a, b, new Map());

    expect(block.stateGap?.taxOnPay).toBeCloseTo(4_752, 6);
    expect(block.stateGap?.withheld).toBeCloseTo(3_300, 6);
    expect(block.stateGap?.dueFromPay).toBeCloseTo(1_452, 6);
    expect(block.said).toContain(STATE_WITHHOLDING_SAID.caRsuLowerRate);
    expect(block.said).not.toContain(PAY_WITHHOLDING_SAID.stateSupplemental);
  });
  it("a TX household: no state gap, the state line said as today", () => {
    const tx = input([ms], { salary: 250_000, state: "TX", lots: [lot()] });
    const txWithout = input([], { salary: 250_000, state: "TX", lots: [lot()] });
    const [block] = payAtTheDealBlock(ms, tx, NOW, runProjection(tx, { currentYear: NOW }).years, runProjection(txWithout, { currentYear: NOW }).years, new Map());
    expect(block.stateGap).toBeNull();
    expect(block.said).toContain(PAY_WITHHOLDING_SAID.stateSupplemental);
  });
});

describe("a CA RSU of $50,000 in 2026 and in 2027", () => {
  const blockFor = (year: number, vestingMonths: number) => {
    const ms = row([pay(50_000, year, 6)], year);
    const lots = [lot({ vestingMonths, cliffMonths: vestingMonths })];
    const withIt = input([ms], { salary: 250_000, state: "CA", lots });
    const without = input([], { salary: 250_000, state: "CA", lots });
    const [block] = payAtTheDealBlock(
      ms,
      withIt,
      NOW,
      runProjection(withIt, { currentYear: NOW }).years,
      runProjection(without, { currentYear: NOW }).years,
      new Map(),
    );
    return block;
  };
  it("2026: the state gap is computed (due 1,452.00) and the lower CA rate is said", () => {
    const b = blockFor(2026, 29);
    expect(b.year).toBe(2026);
    expect(b.stateGap?.dueFromPay).toBeCloseTo(1_452, 6);
    expect(b.said).toContain(STATE_WITHHOLDING_SAID.caRsuLowerRate);
    expect(b.said).not.toContain(PAY_WITHHOLDING_SAID.stateSupplemental);
  });
  it("2027: no CA row — the state line is said, not computed; the lower-rate line is silent; the federal gap stands", () => {
    const b = blockFor(2027, 41);
    expect(b.year).toBe(2027);
    expect(b.stateGap).toBeNull();
    expect(b.said).toContain(PAY_WITHHOLDING_SAID.stateSupplemental);
    expect(b.said).not.toContain(STATE_WITHHOLDING_SAID.caRsuLowerRate);
    expect(b.gap.taxOnPay).toBeGreaterThan(0);
  });
  it("(the re-check's): CA → TX on 1 Jul 2026, a CA line in Mar and a TX line in Sep — no state gap, stateSupplemental said, the lower-rate line silent", () => {
    // The TX line has no state row, so the state line is not computed; but the March line was
    // earned in CA, so `caRsuLowerRate` is already true. The line speaks of the gap, so it
    // must stay silent when no gap is printed.
    const ms = row([pay(30_000, 2026, 3), { ...pay(20_000, 2026, 9), id: "pay-2" }], 2026);
    const move = {
      name: "Moving",
      type: "RELOCATION",
      milestoneId: "mv",
      triggerYear: 2026,
      triggerAge: null,
      anchor: "YEAR",
      memberId: null,
      costLines: [
        { kind: "ONE_OFF_COST", label: "Moving", amount: 4_000, share: null, startsAtYear: 2026, startsAtMonth: 7, runsForMonths: null },
      ],
      toStateCode: "TX",
    } as unknown as ProjectionMilestone;
    const lots = [lot({ vestingMonths: 26, cliffMonths: 26 })];
    const withIt = input([ms, move], { salary: 200_000, state: "CA", lots });
    const without = input([move], { salary: 200_000, state: "CA", lots });
    const [b] = payAtTheDealBlock(
      ms,
      withIt,
      NOW,
      runProjection(withIt, { currentYear: NOW }).years,
      runProjection(without, { currentYear: NOW }).years,
      new Map(),
    );
    expect(b.year).toBe(2026);
    expect(b.stateGap).toBeNull();
    expect(b.said).toContain(PAY_WITHHOLDING_SAID.stateSupplemental);
    expect(b.said).not.toContain(STATE_WITHHOLDING_SAID.caRsuLowerRate);
  });
});

describe("a CA-earned tender's pay part, a TX resident in 2027", () => {
  const PAY_PART = 40_000;
  const tenderLot = (workStates: EngineEquityLot["workStates"]) =>
    lot({
      kind: "BOUGHT",
      grantedOn: null,
      acquiredOn: "2023-01-01",
      costBasisTotal: 10_000,
      fmv409aPerShare: 8,
      fmv409aOn: "2026-09-01",
      vestingStartsOn: null,
      vestingMonths: null,
      cliffMonths: null,
      workStates,
    });
  const tender: CostLine = {
    id: "tender-1",
    kind: "ONE_OFF_INFLOW",
    label: "The tender",
    amount: 120_000,
    share: null,
    startsAtYear: 2027,
    startsAtMonth: 6,
    runsForMonths: null,
    priceYear: 2027,
    equityLotId: "lot-1",
    namesLot: true,
    exitPayment: "TENDER",
    sharesSold: 10_000,
    payPartAnswer: "YES",
  } as CostLine;
  const withRows = input([row([tender], 2027)], {
    salary: 200_000,
    state: "TX",
    lots: [tenderLot([{ stateCode: "CA", months: 24 }, { stateCode: "TX", months: 12 }])],
  });
  const residenceOnly = input([row([tender], 2027)], { salary: 200_000, state: "TX", lots: [tenderLot([])] });

  it("the whole pay part is taken to CA, the higher of CA and TX, and said; TX takes $0 on it", () => {
    const y = yearOf(withRows, 2027);
    expect(y.equitySourcing?.says).toEqual([
      { key: "equity.sourcing.unverifiedHigher", slots: { states: "CA, TX", taken: "CA", reason: "UNVERIFIED_KIND" } },
    ]);
    expect(y.equitySourcing?.sources).toHaveLength(1);
    expect(y.equitySourcing?.sources[0]?.stateCode).toBe("CA");
    expect(y.equitySourcing?.sources[0]?.sourceAmount).toBeCloseTo(PAY_PART, 6);
  });
  it("the figure is CA's full-year rule on the year's income × the pay part ÷ AGI", () => {
    const y = yearOf(withRows, 2027);
    const income = { ...emptyTaxableIncome(), w2Wages: 200_000 + PAY_PART, longTermCapitalGains: 80_000 - 10_000 };
    const caFullYear = computeAnnualTax(income, "SINGLE", "CA", 2027).stateTax;
    expect(y.adjustedGrossIncome).toBeCloseTo(310_000, 6);
    expect(y.stateTax).toBeCloseTo((caFullYear * PAY_PART) / y.adjustedGrossIncome!, 6);
    expect(y.stateTax).toBeGreaterThan(0);
  });
  it("the residence-only reading is LOWER: no rows naming CA → TX alone, $0, and nothing said", () => {
    const sourced = yearOf(withRows, 2027);
    const alone = yearOf(residenceOnly, 2027);
    expect(alone.stateTax).toBe(0);
    expect("equitySourcing" in alone).toBe(false);
    expect(alone.stateTax).toBeLessThan(sourced.stateTax);
    expect(alone.adjustedGrossIncome).toBeCloseTo(sourced.adjustedGrossIncome!, 6);
  });
});
