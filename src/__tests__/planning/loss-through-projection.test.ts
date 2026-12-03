/** A loss, or an exit that pays nothing — Through the projection. */
import { describe, it, expect } from "vitest";
import { linePricingFor, type CostLine } from "../../planning/cost-lines.js";
import {
  runProjection,
  saleGainsOfRow,
  saleLossOf,
  withNominalLottedLines,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";
import { inputWithClosingCashAlone, installmentSchedule } from "../../tax/installment-sale.js";
import { netCapitalLosses, capitalLossCarryover, LOSS_SAID, NO_CAPITAL_LOSS_CARRY } from "../../tax/capital-loss.js";
import { EARN_OUT_SAID, saleFactsOfMilestone } from "../../planning/sale-facts.js";
import { SALE_SAID } from "../../tax/section-1202.js";
import { inputWithAnswer, section1244QuestionOf } from "../../planning/answer-variants.js";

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
    costBasisTotal: 150_000,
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

const pay = (
  exitPayment: "CLOSING_CASH" | "ESCROW" | "EARN_OUT",
  amount: number,
  year: number,
  month = 6,
  over: Partial<CostLine> = {},
): CostLine => ({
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

function input(
  milestones: ProjectionMilestone[],
  lots: EngineEquityLot[],
  over: { years?: number; spending?: number; taxable?: number; basisRatio?: number } = {},
): ProjectionInput {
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
    members: [member(200_000)],
    milestones,
    snapshot: {
      totalAssets: over.taxable ?? 0,
      totalLiabilities: 0,
      investmentAssets: over.taxable ?? 0,
      cashAssets: 0,
      currentAnnualIncome: 0,
      currentAnnualSpending: over.spending ?? 60_000,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
      ...(over.taxable != null ? { taxableAssets: over.taxable, taxDeferredAssets: 0, taxExemptAssets: 0 } : {}),
      ...(over.basisRatio != null ? { taxableBasisRatio: over.basisRatio } : {}),
    },
    projectionYears: over.years ?? 4,
    taxConfig: statedTaxBasis(MFJ, "TX"),
    equityLots: Object.fromEntries(lots.map((l) => [l.id, l])),
  } as ProjectionInput;
}

type Years = ReturnType<typeof runProjection>["years"];
const at = (ys: Years, y: number) => ys.find((r) => r.year === y)!;
const run = (i: ProjectionInput) => runProjection(i, { currentYear: YEAR }).years;

/** Each year's total-tax delta, with no draw in either run in any year. */
function deltas(withIt: ProjectionInput, without: ProjectionInput): Map<number, number> {
  const a = run(without);
  const b = run(withIt);
  const out = new Map<number, number>();
  for (const y of b) {
    expect(y.withdrawalByPool.total).toBe(0);
    expect(at(a, y.year).withdrawalByPool.total).toBe(0);
    out.set(y.year, y.totalTax - at(a, y.year).totalTax);
  }
  return out;
}

/** The engine's own tax on the same income (the relational form). */
function engineDelta(extra: Partial<TaxableIncome>, year: number): number {
  const base = { ...emptyTaxableIncome(), w2Wages: 200_000 };
  return computeAnnualTax({ ...base, ...extra }, MFJ, "TX", year).totalTax - computeAnnualTax(base, MFJ, "TX", year).totalTax;
}

const WORTHLESS = row([pay("CLOSING_CASH", 0, 2026)]);
const LOT = [lotOf()];
const lotsOf = (lots: EngineEquityLot[]) => Object.fromEntries(lots.map((l) => [l.id, l]));

describe("an exit that pays nothing: worthless in 2026, long term", () => {
  it("the $0 SALE line is read as worthless (§165(g)): sold 31 Dec 2026, gain 0, loss 150,000 — and SAID, never skipped", () => {
    const gs = saleGainsOfRow(withNominalLottedLines([WORTHLESS])[0]!, YEAR, 2026, linePricingFor("WINDFALL", 0.025, YEAR), undefined, lotsOf(LOT), MFJ);
    expect(gs.map((g) => [g.proceeds, g.basis, g.gain, g.soldOn, g.longTerm])).toEqual([[0, 150_000, 0, "2026-12-31", true]]);
    expect(saleLossOf(gs[0]!)).toBe(150_000);
    const facts = saleFactsOfMilestone(WORTHLESS, input([WORTHLESS], LOT), YEAR);
    expect(facts).toHaveLength(1);
    expect(facts[0]!.said).toEqual(expect.arrayContaining([LOSS_SAID.worthlessLastDay, LOSS_SAID.paysAsStated]));
    // The loss is counted, so `loss_not_counted` is retired here (gate: this KAT green).
    expect(facts[0]!.said).not.toContain(SALE_SAID.lossNotCounted);
  });

  it("2026 −660 · 2027 −660 · carried 147,000 then 144,000", () => {
    const d = deltas(input([WORTHLESS], LOT), input([], LOT));
    expect(d.get(2026)).toBeCloseTo(-660, 6);
    expect(d.get(2027)).toBeCloseTo(-660, 6);
    expect(d.get(2027)).toBeCloseTo(engineDelta({ capitalLossCarryforward: { shortTerm: 0, longTerm: 147_000 } }, 2027), 6);
    const ys = run(input([WORTHLESS], LOT));
    expect(at(ys, 2026).capitalLoss).toMatchObject({
      carriedIn: NO_CAPITAL_LOSS_CARRY,
      realisedLongTerm: 150_000,
      allowedAgainstOrdinary: 3_000,
      carriedOut: { shortTerm: 0, longTerm: 147_000 },
      said: [LOSS_SAID.carriedForward],
    });
    expect(at(ys, 2027).capitalLoss).toMatchObject({ carriedIn: { shortTerm: 0, longTerm: 147_000 }, carriedOut: { shortTerm: 0, longTerm: 144_000 } });
  });

  it("a 2028 long-term gain of 100,000 is fully offset; after that year's 3,000, 41,000 carried", () => {
    const lot2 = lotOf({ id: "lot-2", costBasisTotal: 50_000 });
    const sale28 = row([pay("CLOSING_CASH", 150_000, 2028, 6, { equityLotId: "lot-2" })], "ms-sale");
    const lots = [lotOf(), lot2];
    const both = run(input([WORTHLESS, sale28], lots));
    const saleOnly = run(input([sale28], lots));
    const none = run(input([], lots));
    expect(at(both, 2028).capitalLoss!.carriedOut).toEqual({ shortTerm: 0, longTerm: 41_000 });
    // Fully offset: the year with the gain and the carry pays 660 LESS than the year with
    // neither.
    expect(at(both, 2028).totalTax - at(none, 2028).totalTax).toBeCloseTo(-660, 6);
    expect(at(saleOnly, 2028).totalTax - at(none, 2028).totalTax).toBeCloseTo(engineDelta({ longTermCapitalGains: 100_000 }, 2028), 6);
  });
});

describe("§1244, both ways on the lot's `section1244Answer`", () => {
  it("YES: 2026 −19,060, 47,000 carried; NO / not sure / no answer: the worked example's −660, 147,000 — side by side", () => {
    const yes = [lotOf({ section1244Answer: "YES" })];
    const dYes = deltas(input([WORTHLESS], yes), input([], yes));
    expect(dYes.get(2026)).toBeCloseTo(-19_060, 6);
    expect(at(run(input([WORTHLESS], yes)), 2026).capitalLoss).toMatchObject({
      section1244Ordinary: 100_000,
      allowedAgainstOrdinary: 3_000,
      carriedOut: { shortTerm: 0, longTerm: 47_000 },
    });
    for (const answer of ["NO", "NOT_SURE", null] as const) {
      const lots = [lotOf({ section1244Answer: answer })];
      expect(deltas(input([WORTHLESS], lots), input([], lots)).get(2026)).toBeCloseTo(-660, 6);
    }
    // The both-ways runs: the question is raised where the sale counts a loss; not sure → NO
    // projected, both shown.
    const lots = [lotOf({ section1244Answer: "NOT_SURE" })];
    const q = section1244QuestionOf(saleFactsOfMilestone(WORTHLESS, input([WORTHLESS], lots), YEAR).filter((f) => saleLossOf(f) > 0).map((f) => f.lotId), lotsOf(lots))!;

    expect(q).toEqual({ question: "SECTION_1244", lotIds: ["lot-1"], lines: [], stated: "NOT_SURE", projected: "NO", shown: ["YES", "NO"] });
    const base = input([], lots);
    const cols = q.shown.map((a) => deltas(inputWithAnswer(input([WORTHLESS], lots), "SECTION_1244", q.lotIds, a), inputWithAnswer(base, "SECTION_1244", q.lotIds, a)).get(2026));
    expect(cols[0]).toBeCloseTo(-19_060, 6);
    expect(cols[1]).toBeCloseTo(-660, 6);
  });

  it("a sale at a GAIN never raises the §1244 question (no two equal columns)", () => {
    const gain = row([pay("CLOSING_CASH", 400_000, 2026)]);
    const facts = saleFactsOfMilestone(gain, input([gain], LOT), YEAR);
    expect(section1244QuestionOf(facts.filter((f) => saleLossOf(f) > 0).map((f) => f.lotId), lotsOf(LOT))).toBeNull();
  });
});

describe("2028 resolution", () => {
  const lots = [lotOf({ costBasisTotal: 500_000 })];
  it("(a) the KAT of record: stated 5,000,000, paid 3,000,000 / 1,000,000 / 0 → a 100,000 loss in 2028; 3,000 offset, 97,000 carried", () => {
    const sched = installmentSchedule({
      basis: 500_000,
      saleMonthIndex: 2026 * 12 + 2,
      sellingPrice: 5_000_000,
      payments: [
        { monthIndex: 2026 * 12 + 2, amount: 3_000_000 },
        { monthIndex: 2027 * 12 + 2, amount: 1_000_000 },
        { monthIndex: 2028 * 12 + 2, amount: 0 },
      ],
    });
    expect(sched.lossAtResolution).toBe(100_000);
    const n = netCapitalLosses(
      { shortTermGains: 0, longTermGains: 0, rate28Gains: 0, shortTermLosses: 0, longTermLosses: sched.lossAtResolution, section1244Losses: { shortTerm: 0, longTerm: 0 }, carryIn: NO_CAPITAL_LOSS_CARRY },
      MFJ,
    );
    expect(n.allowedLoss).toBe(3_000);
    expect(capitalLossCarryover(n, 164_800)).toEqual({ shortTerm: 0, longTerm: 97_000 });
    expect(engineDelta({ longTermCapitalLoss: 100_000 }, 2028)).toBeCloseTo(-660, 6);
  });

  it("(c) the closing-cash-alone column through the projection: 2028 a 200,000 loss, 197,000 carried — RELATIONAL", () => {
    const ms = row([pay("CLOSING_CASH", 3_000_000, 2026, 3), pay("EARN_OUT", 1_000_000, 2027, 3), pay("EARN_OUT", 1_000_000, 2028, 3)]);
    const alone = inputWithClosingCashAlone(input([ms], lots), "ms-exit");
    const ys = run(alone);
    expect(at(ys, 2028).capitalLoss).toMatchObject({ realisedLongTerm: 200_000, carriedOut: { shortTerm: 0, longTerm: 197_000 } });
    const d = deltas(alone, input([], lots));
    expect(d.get(2028)).toBeCloseTo(engineDelta({ longTermCapitalLoss: 200_000 }, 2028), 6);
    expect(d.get(2029)).toBeCloseTo(engineDelta({ capitalLossCarryforward: { shortTerm: 0, longTerm: 197_000 } }, 2029), 6);

    const facts = saleFactsOfMilestone(alone.milestones[0]!, alone, YEAR);
    expect(facts.flatMap((f) => f.said)).not.toContain(SALE_SAID.lossNotCounted);
  });

  it("a contract priced BELOW its basis: the sale-year loss is NOT counted and `loss_not_counted` still speaks there", () => {
    const below = [lotOf({ costBasisTotal: 1_000_000 })];
    const ms = row([pay("CLOSING_CASH", 600_000, 2026, 3), pay("ESCROW", 200_000, 2027, 3)]);
    const facts = saleFactsOfMilestone(ms, input([ms], below), YEAR);
    const closing = facts.find((f) => f.installment?.receivedMonthIndex === f.installment?.saleMonthIndex)!;
    expect(closing.said).toContain(SALE_SAID.lossNotCounted);
    const ys = run(input([ms], below));
    expect(ys.every((y) => y.capitalLoss == null)).toBe(true);
  });
});

describe("the loss floor is gone only where the loss nets", () => {
  it("a sale below basis: the reader still floors the gain at 0; the loss is counted ONCE (147,000 carried, never 297,000)", () => {
    const ms = row([pay("CLOSING_CASH", 400_000, 2026)]);
    const lots = [lotOf({ costBasisTotal: 550_000 })];
    const [g] = saleGainsOfRow(withNominalLottedLines([ms])[0]!, YEAR, 2026, linePricingFor("WINDFALL", 0.025, YEAR), undefined, lotsOf(lots), MFJ);
    expect(g!.gain).toBe(0);
    expect(saleLossOf(g!)).toBe(150_000);
    expect(at(run(input([ms], lots)), 2026).capitalLoss!.carriedOut).toEqual({ shortTerm: 0, longTerm: 147_000 });
  });

  it("a plan with lots and no loss carries no `capitalLoss` key in any year", () => {
    const ys = run(input([row([pay("CLOSING_CASH", 400_000, 2026)])], LOT));
    expect(ys.every((y) => !("capitalLoss" in y))).toBe(true);
  });
});

describe("the carry moves ONCE, off the year's LAST published tax", () => {
  it("a carry year whose taxable draw realises a gain carries in − 3,000 − that gain (the draw's pass 2 absorbs carry)", () => {
    // Spending 260,000 on 200,000 of wages draws the taxable pool every year; basis ratio 0.5.
    const withLoss = run(input([WORTHLESS], LOT, { spending: 260_000, taxable: 2_000_000, basisRatio: 0.5 }));
    const y27 = at(withLoss, 2027);
    expect(y27.withdrawalByPool.taxable).toBeGreaterThan(0);
    expect(y27.taxableCapitalGains).toBeGreaterThan(0);
    const cin = y27.capitalLoss!.carriedIn.longTerm;
    expect(y27.capitalLoss!.carriedOut.longTerm).toBeCloseTo(cin - 3_000 - y27.taxableCapitalGains, 6);
    expect(at(withLoss, 2028).capitalLoss!.carriedIn).toEqual(y27.capitalLoss!.carriedOut);
  });
});

describe("the figure assumes the earn-out pays its line in full; if less, the sale year reads LOW — said", () => {
  const lots = [lotOf({ costBasisTotal: 500_000 })];
  const ms = row([pay("CLOSING_CASH", 3_000_000, 2026, 3), pay("EARN_OUT", 1_000_000, 2027, 3), pay("EARN_OUT", 0, 2028, 3)]);
  it("a contingent earn-out (3M / 1M / 0): 2026 gain 2,625,000 and every payment says the caution", () => {
    const [g26] = saleGainsOfRow(withNominalLottedLines([ms])[0]!, YEAR, 2026, linePricingFor("WINDFALL", 0.025, YEAR), undefined, lotsOf(lots), MFJ);
    expect(g26!.gain).toBeCloseTo(2_625_000, 6);
    const facts = saleFactsOfMilestone(ms, input([ms], lots), YEAR);
    expect(facts.length).toBeGreaterThan(0);
    for (const f of facts) expect(f.said).toContain(EARN_OUT_SAID.assumedPaidInFull);
  });
  it("paid in full (3M / 1M / 1M) says it too (conditional, vacuously true); a maximum on file (the closing-cash-alone column) or a fixed-price escrow says nothing", () => {
    const full = row([pay("CLOSING_CASH", 3_000_000, 2026, 3), pay("EARN_OUT", 1_000_000, 2027, 3), pay("EARN_OUT", 1_000_000, 2028, 3)]);
    const fullFacts = saleFactsOfMilestone(full, input([full], lots), YEAR);
    for (const f of fullFacts) expect(f.said).toContain(EARN_OUT_SAID.assumedPaidInFull);
    const alone = inputWithClosingCashAlone(input([ms], lots), "ms-exit");
    const aloneFacts = saleFactsOfMilestone(alone.milestones[0]!, alone, YEAR);
    expect(aloneFacts.flatMap((f) => f.said)).not.toContain(EARN_OUT_SAID.assumedPaidInFull);
    const escrow = row([pay("CLOSING_CASH", 900_000, 2026), pay("ESCROW", 100_000, 2027)]);
    const escrowFacts = saleFactsOfMilestone(escrow, input([escrow], [lotOf({ costBasisTotal: 200_000 })]), YEAR);
    expect(escrowFacts.flatMap((f) => f.said)).not.toContain(EARN_OUT_SAID.assumedPaidInFull);
  });
});

describe("an ISO lot at a loss", () => {
  // Exercised 1 Mar 2025 (before the plan): strike 1, value 5, 10,000 shares; granted 1 Mar
  // 2024. A sale below the strike is a disqualifying disposition with NO pay (§422(c)(2)); the
  // regular basis is the strike, 10,000; held from the exercise → long term.
  const iso = [
    lotOf({ kind: "ISO", costBasisTotal: null, pricePaidPerShare: 1, valueAtAcquisitionPerShare: 5, acquiredOn: "2025-03-01", grantedOn: "2024-03-01" }),
  ];
  it("worthless in 2026: pay 0, a 10,000 long-term loss → −660, 7,000 carried", () => {
    const d = deltas(input([WORTHLESS], iso), input([], iso));
    expect(d.get(2026)).toBeCloseTo(-660, 6);
    expect(at(run(input([WORTHLESS], iso)), 2026).capitalLoss).toMatchObject({ realisedLongTerm: 10_000, carriedOut: { shortTerm: 0, longTerm: 7_000 } });
  });
  it("sold for 5,000 in June 2026: pay 0, a 5,000 long-term loss → −660, 2,000 carried", () => {
    const sold = row([pay("CLOSING_CASH", 5_000, 2026)]);
    const d = deltas(input([sold], iso), input([], iso));
    expect(d.get(2026)).toBeCloseTo(-660, 6);
    expect(at(run(input([sold], iso)), 2026).capitalLoss).toMatchObject({ realisedLongTerm: 5_000, carriedOut: { shortTerm: 0, longTerm: 2_000 } });
  });
});
