import { describe, it, expect } from "vitest";
import { linePricingFor, type CostLine } from "../../planning/cost-lines.js";
import {
  runProjection,
  saleGainsOfRow,
  withNominalLottedLines,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";
import { inputWithClosingCashAlone, installmentSaid, INSTALLMENT_SAID } from "../../tax/installment-sale.js";
import { saleFactsOfMilestone } from "../../planning/sale-facts.js";

const YEAR = 2026;
const MFJ = "MARRIED_FILING_JOINTLY" as const;

const member = (wages: number): ProjectionMember => ({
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
      annualAmount: wages,
      growthRate: 0,
      annualBonus: 0,
      startYear: null,
      endYear: null,
      amountByYear: {},
      stopsAtRetirement: true,
    },
  ],
});

function lotOf(over: Partial<EngineEquityLot> = {}): EngineEquityLot {
  return {
    id: "lot-1",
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
    costBasisTotal: null,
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
  };
}

const pay = (exitPayment: "CLOSING_CASH" | "ESCROW" | "EARN_OUT", amount: number, year: number, month = 6, over: Partial<CostLine> = {}): CostLine => ({
  kind: "ONE_OFF_INFLOW",
  label: exitPayment,
  amount,
  share: null,
  startsAtYear: year,
  startsAtMonth: month,
  runsForMonths: null,
  priceYear: YEAR,
  equityLotId: "lot-1",
  namesLot: true,
  exitPayment,
  ...over,
});

const row = (lines: CostLine[], id = "ms-exit"): ProjectionMilestone => ({
  name: "The exit",
  milestoneId: id,
  type: "WINDFALL",
  triggerYear: lines[0]!.startsAtYear,
  triggerAge: null,
  anchor: "YEAR",
  memberId: "A",
  costLines: lines,
});

/** A move on the 1st of `month` of `year`. */
const move = (year: number, month: number, toStateCode: string): ProjectionMilestone =>
  ({
    name: "Moving",
    type: "RELOCATION",
    milestoneId: "mv",
    triggerYear: year,
    triggerAge: null,
    anchor: "YEAR",
    memberId: null,
    costLines: [{ kind: "ONE_OFF_COST", label: "Moving", amount: 5_000, share: null, startsAtYear: year, startsAtMonth: month, runsForMonths: null }],
    toStateCode,
  }) as ProjectionMilestone;

function input(milestones: ProjectionMilestone[], lots: EngineEquityLot[], state = "TX", wages = 200_000): ProjectionInput {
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
    members: [member(wages)],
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
    projectionYears: 4,
    taxConfig: statedTaxBasis(MFJ, state),
    equityLots: Object.fromEntries(lots.map((l) => [l.id, l])),
  } as ProjectionInput;
}

type Years = ReturnType<typeof runProjection>["years"];
const at = (ys: Years, y: number) => ys.find((r) => r.year === y)!;

/** Each year's tax delta of the contract row, with no draw in either run in any year. */
function deltas(withIt: ProjectionInput, without: ProjectionInput): Map<number, { total: number; state: number }> {
  const a = runProjection(without, { currentYear: YEAR }).years;
  const b = runProjection(withIt, { currentYear: YEAR }).years;
  const out = new Map<number, { total: number; state: number }>();
  for (const y of b) {
    expect(y.withdrawalByPool.total).toBe(0);
    expect(at(a, y.year).withdrawalByPool.total).toBe(0);
    out.set(y.year, { total: y.totalTax - at(a, y.year).totalTax, state: y.stateTax - at(a, y.year).stateTax });
  }
  return out;
}

/** The engine's own tax on the same income. */
function engineDelta(sale: Partial<TaxableIncome>, year: number, wages = 200_000): number {
  const base = { ...emptyTaxableIncome(), w2Wages: wages };
  return computeAnnualTax({ ...base, ...sale }, MFJ, "TX", year).totalTax - computeAnnualTax(base, MFJ, "TX", year).totalTax;
}

/** The row as the ENGINE reads it — every lotted line nominal. */
const gainsIn = (ms: ProjectionMilestone, lots: EngineEquityLot[], year: number) =>
  saleGainsOfRow(withNominalLottedLines([ms])[0]!, YEAR, year, linePricingFor("WINDFALL", 0.025, YEAR), undefined, Object.fromEntries(lots.map((l) => [l.id, l])), MFJ);

const CASE_7A_LOT = [lotOf({ costBasisTotal: 200_000 })];
const CASE_7A = row([pay("CLOSING_CASH", 900_000, 2026), pay("ESCROW", 100_000, 2027)]);

describe("the worked example — a fixed price with an escrow", () => {
  it("per year: 2026 gain 720,000 on basis 180,000; 2027 gain 80,000 on basis 20,000; Σ gains = 1,000,000 − 200,000", () => {
    const g26 = gainsIn(CASE_7A, CASE_7A_LOT, 2026);
    const g27 = gainsIn(CASE_7A, CASE_7A_LOT, 2027);
    expect(g26.map((g) => [g.proceeds, g.basis, g.gain])).toEqual([[900_000, 180_000, 720_000]]);
    expect(g27.map((g) => [g.proceeds, g.basis, g.gain])).toEqual([[100_000, 20_000, 80_000]]);
    expect(g26[0]!.gain + g27[0]!.gain).toBe(1_000_000 - 200_000);
    expect(g27[0]!.installment).toMatchObject({ kind: "ESCROW", receivedOn: "2027-06-01", grossProfitRatio: 0.8, sellingPrice: 1_000_000, contractBasis: 200_000 });
    expect(g27[0]!.soldOn).toBe("2026-06-01");
  });

  it("through the projection: 2026 +147,165 (absolute); 2027 the engine's tax on 80,000 long term (relational)", () => {
    const d = deltas(input([CASE_7A], CASE_7A_LOT), input([], CASE_7A_LOT));
    expect(d.get(2026)!.total).toBeCloseTo(147_165, 6);
    expect(d.get(2027)!.total).toBeCloseTo(engineDelta({ longTermCapitalGains: 80_000 }, 2027), 6);
    expect(d.get(2027)!.total).toBeGreaterThan(0);
    expect(d.get(2028)!.total).toBe(0);
  });

  it("the escrow's cash lands in 2027, not 2026 (cash when paid; `cost-lines.ts` unedited)", () => {
    const withIt = runProjection(input([CASE_7A], CASE_7A_LOT), { currentYear: YEAR }).years;
    const closingOnly = runProjection(input([row([pay("CLOSING_CASH", 900_000, 2026)])], CASE_7A_LOT), { currentYear: YEAR }).years;
    expect(at(withIt, 2026).netWorth - at(closingOnly, 2026).netWorth).toBeCloseTo(-(147_165 - 142_405), 6);
    expect(at(withIt, 2027).netWorth).toBeGreaterThan(at(closingOnly, 2027).netWorth + 80_000);
  });
});

describe("an earn-out at its stated maximum", () => {
  const lots = [lotOf({ costBasisTotal: 500_000 })];
  const ms = row([pay("CLOSING_CASH", 3_000_000, 2026, 3), pay("EARN_OUT", 1_000_000, 2027, 3), pay("EARN_OUT", 1_000_000, 2028, 3)]);

  it("ratio 90%: 2,700,000 / 900,000 / 900,000; 2026 +644,065 (regular +517,705, AMT 25,660, NIIT 100,700)", () => {
    expect([2026, 2027, 2028].map((y) => gainsIn(ms, lots, y).map((g) => g.gain))).toEqual([[2_700_000], [900_000], [900_000]]);
    const d = deltas(input([ms], lots), input([], lots));
    expect(d.get(2026)!.total).toBeCloseTo(517_705 + 25_660 + 100_700, 6);
    expect(d.get(2027)!.total).toBeCloseTo(engineDelta({ longTermCapitalGains: 900_000 }, 2027), 6);
    expect(d.get(2028)!.total).toBeCloseTo(engineDelta({ longTermCapitalGains: 900_000 }, 2028), 6);
  });

  it("the earn-out raises the QSBS question and says it is read at its maximum", () => {
    const facts = saleFactsOfMilestone(ms, input([ms], lots), YEAR);
    const earnOut = facts.find((f) => f.installment?.kind === "EARN_OUT")!;
    expect(installmentSaid(earnOut, null, [])).toEqual(
      expect.arrayContaining([INSTALLMENT_SAID.earnOutAtMaximum, INSTALLMENT_SAID.paymentsAreEstimate, INSTALLMENT_SAID.characterAtSale]),
    );
  });
});

describe("§1202 across the payment years", () => {
  it("old-law 100%, basis 0: 2026 excludes 9,000,000 ($0 tax); 2027's 2,000,000 excludes 1,000,000 and taxes 1,000,000", () => {
    const lots = [lotOf({ acquiredOn: "2015-01-01", costBasisTotal: 0, qsbsAnswer: "YES" })];
    const ms = row([pay("CLOSING_CASH", 9_000_000, 2026), pay("ESCROW", 2_000_000, 2027)]);
    const d = deltas(input([ms], lots), input([], lots));
    expect(d.get(2026)!.total).toBe(0);
    expect(d.get(2027)!.total).toBeCloseTo(engineDelta({ longTermCapitalGains: 1_000_000, section1202ExcludedGain: 1_000_000 }, 2027), 6);
    expect(d.get(2027)!.total).toBeGreaterThan(150_000);
  });

  it("a basis that matters (1,000,000; 10,000,000 + 2,000,000): the payment year offers the 10× prong $0 → 2027 taxes 1,000,000", () => {
    const lots = [lotOf({ acquiredOn: "2015-01-01", costBasisTotal: 1_000_000, qsbsAnswer: "YES" })];
    const ms = row([pay("CLOSING_CASH", 10_000_000, 2026), pay("ESCROW", 2_000_000, 2027)]);
    const [g27] = gainsIn(ms, lots, 2027);
    expect(g27!.gain).toBeCloseTo(1_833_333.333333, 4);
    expect(g27!.section1202ProngBasis).toBe(0);
    const d = deltas(input([ms], lots), input([], lots));
    expect(d.get(2026)!.total).toBe(0);
    expect(d.get(2027)!.total).toBeCloseTo(
      engineDelta({ longTermCapitalGains: 1_000_000, section1202ExcludedGain: 10_000_000 - 9_166_666.666667 }, 2027),
      2,
    );
  });
});

describe("character and the §1202 tier are fixed at the SALE", () => {
  it("a short-term closing (bought Sep 2025, sold Jun 2026) whose escrow arrives Jun 2027 — after the anniversary — stays SHORT term", () => {
    const lots = [lotOf({ acquiredOn: "2025-09-01", costBasisTotal: 200_000 })];
    const ms = row([pay("CLOSING_CASH", 900_000, 2026), pay("ESCROW", 100_000, 2027)]);
    const [g26] = gainsIn(ms, lots, 2026);
    const [g27] = gainsIn(ms, lots, 2027);
    expect(g26!.longTerm).toBe(false);
    expect(g27!.longTerm).toBe(false);
    expect(g27!.standing).toEqual(g26!.standing);
    const d = deltas(input([ms], lots), input([], lots));
    expect(d.get(2027)!.total).toBeCloseTo(engineDelta({ shortTermCapitalGains: 80_000 }, 2027), 6);
  });

  it("the TIER half: a QSBS lot bought Sep 2021, sold Jun 2026 (under five years: no exclusion), escrow Jun 2027 (past five) → the escrow's tier is the closing's; its 80,000 is fully taxed", () => {
    const lots = [lotOf({ acquiredOn: "2021-09-01", costBasisTotal: 200_000, qsbsAnswer: "YES" })];
    const ms = row([pay("CLOSING_CASH", 900_000, 2026), pay("ESCROW", 100_000, 2027)]);
    const [g26] = gainsIn(ms, lots, 2026);
    const [g27] = gainsIn(ms, lots, 2027);
    expect(g27!.standing).toEqual(g26!.standing);
    const d = deltas(input([ms], lots), input([], lots));
    expect(d.get(2027)!.total).toBeCloseTo(engineDelta({ longTermCapitalGains: 80_000 }, 2027), 6);
  });
});

describe("the closing cash alone", () => {
  it("the 2026 ratio holds (+147,165, never the deleted-line 142,405); 2027 pays $0 and books the 20,000 unrecovered basis as the loss (said)", () => {
    const withIt = input([CASE_7A], CASE_7A_LOT);
    const alone = inputWithClosingCashAlone(withIt, "ms-exit");
    const aloneRow = alone.milestones[0]!;
    expect(aloneRow.costLines.map((l) => l.amount)).toEqual([900_000, 0]);
    expect(aloneRow.installmentStatedPriceByLot).toEqual({ "lot-1": 1_000_000 });
    const d = deltas(alone, input([], CASE_7A_LOT));
    expect(d.get(2026)!.total).toBeCloseTo(147_165, 6);

    expect(d.get(2027)!.total).toBeCloseTo(engineDelta({ longTermCapitalLoss: 20_000 }, 2027), 6);
    expect(d.get(2027)!.total).toBeCloseTo(-660, 6);
    const [g27] = gainsIn(aloneRow, CASE_7A_LOT, 2027);
    expect(g27).toMatchObject({ proceeds: 0, gain: 0 });
    expect(g27!.installment!.lossAtResolution).toBe(20_000);
    expect(installmentSaid(g27!, null, [])).toContain(INSTALLMENT_SAID.lossAtResolution);

    const deleted = deltas(input([row([pay("CLOSING_CASH", 900_000, 2026)])], CASE_7A_LOT), input([], CASE_7A_LOT));
    expect(deleted.get(2026)!.total).toBeCloseTo(142_405, 6);
  });

  it("a row with no installment contract is the same input object", () => {
    const i = input([row([pay("CLOSING_CASH", 900_000, 2026)])], CASE_7A_LOT);
    expect(inputWithClosingCashAlone(i, "ms-exit")).toBe(i);
  });
});

describe("the contract's edges", () => {
  it("an orphaned escrow (its lot deleted) pays nothing and realises nothing; the closing is then the plain-sale plain sale", () => {
    const ms = row([pay("CLOSING_CASH", 900_000, 2026), pay("ESCROW", 100_000, 2027, 6, { equityLotId: null })]);
    expect(gainsIn(ms, CASE_7A_LOT, 2026).map((g) => [g.gain, g.installment ?? null])).toEqual([[700_000, null]]);
    expect(gainsIn(ms, CASE_7A_LOT, 2027)).toEqual([]);
  });

  it("two lots in one row are two contracts; a lot sold with no later payment stays the plain-sale sale", () => {
    const lots = [lotOf({ costBasisTotal: 200_000 }), lotOf({ id: "lot-2", costBasisTotal: 50_000 })];
    const ms = row([
      pay("CLOSING_CASH", 900_000, 2026),
      pay("ESCROW", 100_000, 2027),
      pay("CLOSING_CASH", 400_000, 2026, 6, { equityLotId: "lot-2" }),
    ]);
    const g26 = gainsIn(ms, lots, 2026);
    expect(g26.map((g) => [g.lotId, g.gain, g.installment != null])).toEqual([
      ["lot-2", 350_000, false],
      ["lot-1", 720_000, true],
    ]);
  });

  it("an escrow released in the sale year is part of the same year's gain at the ratio", () => {
    const ms = row([pay("CLOSING_CASH", 900_000, 2026, 3), pay("ESCROW", 100_000, 2026, 11)]);
    expect(gainsIn(ms, CASE_7A_LOT, 2026).map((g) => g.gain)).toEqual([720_000, 80_000]);
  });
});

describe("a later payment is taxed by the residence at the SALE", () => {
  it("sold in California in Sep 2026, moved to Texas Mar 2027, escrow Nov 2027 → dated to California's months: California taxes it", () => {
    const lots = [lotOf({ costBasisTotal: 200_000 })];
    const ms = row([pay("CLOSING_CASH", 900_000, 2026, 9), pay("ESCROW", 100_000, 2027, 11)]);
    const closingOnly = row([pay("CLOSING_CASH", 900_000, 2026, 9)]);
    const mv = move(2027, 3, "TX");
    const d = deltas(input([ms, mv], lots, "CA"), input([closingOnly, mv], lots, "CA"));
    expect(d.get(2027)!.state).toBeGreaterThan(1_000);
  });

  it("the exception: sold in Texas Jun 2026, moved to California Jul 2027, escrow Nov 2027 received a California resident → California taxes it", () => {
    const lots = [lotOf({ costBasisTotal: 200_000 })];
    const ms = row([pay("CLOSING_CASH", 900_000, 2026), pay("ESCROW", 100_000, 2027, 11)]);
    const closingOnly = row([pay("CLOSING_CASH", 900_000, 2026)]);
    const mv = move(2027, 7, "CA");
    const d = deltas(input([ms, mv], lots, "TX"), input([closingOnly, mv], lots, "TX"));
    // Dated to Texas's January the delta is the proration effect alone (1,159.40); dated to
    // the receipt, 6,280.60.
    expect(d.get(2027)!.state).toBeGreaterThan(5_000);
  });

  it("the gap: sold in California Jun 2026, moved to Texas Sep 2026, escrow Jun 2027 → no California period in 2027: $0 state, and California is said as NOT computed", () => {
    const lots = [lotOf({ costBasisTotal: 200_000 })];
    const ms = row([pay("CLOSING_CASH", 900_000, 2026), pay("ESCROW", 100_000, 2027)]);
    const closingOnly = row([pay("CLOSING_CASH", 900_000, 2026)]);
    const mv = move(2026, 9, "TX");
    const d = deltas(input([ms, mv], lots, "CA"), input([closingOnly, mv], lots, "CA"));
    expect(d.get(2027)!.state).toBe(0);
    const [g27] = gainsIn(ms, lots, 2027);
    expect(installmentSaid(g27!, { stateCode: "CA", cityCode: null }, [{ monthIndex: 2026 * 12 + 8, toStateCode: "TX" }])).toContain(
      INSTALLMENT_SAID.stateAtSaleNotComputed,
    );
  });
});
