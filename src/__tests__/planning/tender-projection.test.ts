import { describe, it, expect } from "vitest";
import type { CostLine } from "../../planning/cost-lines.js";
import {
  exercisesOfRow,
  runProjection,
  saleGainCharacters,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { momentYearsOf, saleFactsOfMilestone } from "../../planning/sale-facts.js";
import {
  answerQuestionsOfLines,
  inputWithAnswer,
  milestoneWithLineMovedTo,
  saleDateVariants,
  withHigherPicks,
} from "../../planning/answer-variants.js";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import { TENDER_SAID } from "../../tax/tender-offer.js";
import { SALE_SAID } from "../../tax/section-1202.js";
import { LOSS_SAID } from "../../tax/capital-loss.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const YEAR = 2026;
const WAGES = 250_000;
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
    acquiredOn: "2023-01-01",
    acquiredMonthOnly: false,
    pricePaidPerShare: null,
    valueAtAcquisitionPerShare: null,
    costBasisTotal: 10_000,
    fmv409aPerShare: 8,
    fmv409aOn: "2026-03-01",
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

const tenderLine = (payPartAnswer: CostLine["payPartAnswer"], over: Partial<CostLine> = {}): CostLine => ({
  kind: "ONE_OFF_INFLOW",
  label: "The tender",
  amount: 120_000,
  share: null,
  startsAtYear: YEAR,
  startsAtMonth: 6,
  runsForMonths: null,
  priceYear: YEAR,
  equityLotId: "lot-1",
  namesLot: true,
  exitPayment: "TENDER",
  sharesSold: 10_000,
  ...(payPartAnswer != null ? { payPartAnswer } : {}),
  ...over,
});

const saleLine = (amount: number, year: number, month: number, over: Partial<CostLine> = {}): CostLine => ({
  kind: "ONE_OFF_INFLOW",
  label: "The sale",
  amount,
  share: null,
  startsAtYear: year,
  startsAtMonth: month,
  runsForMonths: null,
  priceYear: YEAR,
  equityLotId: "lot-1",
  namesLot: true,
  exitPayment: "CLOSING_CASH",
  ...over,
});

const row = (lines: CostLine[], memberId: string | null = "A"): ProjectionMilestone => ({
  name: "The liquidity event",
  milestoneId: "ms-event",
  type: "WINDFALL",
  triggerYear: lines[0]!.startsAtYear,
  triggerAge: null,
  anchor: "YEAR",
  memberId,
  costLines: lines,
});

function input(milestones: ProjectionMilestone[], lots: EngineEquityLot[], wages = WAGES): ProjectionInput {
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
    projectionYears: 6,
    taxConfig: statedTaxBasis(MFJ, "TX"),
    equityLots: Object.fromEntries(lots.map((l) => [l.id, l])),
  } as ProjectionInput;
}

const run = (i: ProjectionInput) => runProjection(i, { currentYear: YEAR });
const yearOf = (i: ProjectionInput, year: number) => run(i).years.find((y) => y.year === year)!;

const resolved = (i: ProjectionInput): ProjectionInput =>
  withHigherPicks(
    i,
    (x) => run(x).years,
    (ms, x) => saleFactsOfMilestone(ms, x, YEAR).map((f) => f.year),
  );

/** The row's tax in `year`: with it minus without it, no draw in either. */
function eventTax(withIt: ProjectionInput, year = YEAR): number {
  const without = yearOf({ ...withIt, milestones: [] }, year);
  const w = yearOf(withIt, year);
  expect(without.withdrawalByPool.total).toBe(0);
  expect(w.withdrawalByPool.total).toBe(0);
  return w.totalTax - without.totalTax;
}

/** The engine's own delta on the same income; `cpi` 0 for the absolute one. */
function engineDelta(extra: Partial<TaxableIncome>, year: number, cpi?: number, wages = WAGES): number {
  const base = { ...emptyTaxableIncome(), w2Wages: wages, earners: [{ w2Wages: wages, selfEmploymentIncome: 0 }] };
  return computeAnnualTax({ ...base, ...extra }, MFJ, "TX", year, cpi).totalTax - computeAnnualTax(base, MFJ, "TX", year, cpi).totalTax;
}

describe("the tender, both columns, through the projection (2026, absolute)", () => {
  it("NO (all gain): 15% × 110,000 + NIIT 3.8% × 110,000 = $20,680", () => {
    expect(eventTax(input([row([tenderLine("NO")])], [lotOf()]))).toBeCloseTo(20_680, 6);
  });

  it("YES (the lot names A): 24% × 40,000 + 15% × 70,000 + NIIT 2,660 + Medicare 580 + Additional 360 = $23,700; the difference $3,020", () => {
    const yes = eventTax(input([row([tenderLine("YES")])], [lotOf()]));
    const no = eventTax(input([row([tenderLine("NO")])], [lotOf()]));
    expect(yes).toBeCloseTo(23_700, 6);
    expect(yes - no).toBeCloseTo(3_020, 6);
  });

  it("neither the lot nor the row names a member: the pay part on its own earner row (+6.2% Social Security) → $26,180, said", () => {
    const i = input([row([tenderLine("YES")], null)], [lotOf({ memberId: null })]);
    expect(eventTax(i)).toBeCloseTo(26_180, 6);
    const [f] = saleFactsOfMilestone(i.milestones[0]!, i, YEAR);
    expect(f!.said).toContain(TENDER_SAID.payPartNoMember);
  });

  it("the withholding on the pay part is the pay-at-the-deal one function's: 22% × 40,000 = $8,800 on the year", () => {
    const y = yearOf(input([row([tenderLine("YES")])], [lotOf()]), YEAR);
    expect(y.federalReturn.withheldOnPay.flatPart).toBeCloseTo(8_800, 6);
    // CONTROL — all gain is no pay: nothing withheld.
    expect(yearOf(input([row([tenderLine("NO")])], [lotOf()]), YEAR).federalReturn.withheldOnPay.flatPart).toBe(0);
  });

  it("the pay part is wages with FICA, never NII (the engine's own delta on wages 290,000 + LTCG 70,000)", () => {
    const yes = eventTax(input([row([tenderLine("YES")])], [lotOf()]));
    expect(yes).toBeCloseTo(
      engineDelta({ w2Wages: WAGES + 40_000, earners: [{ w2Wages: WAGES + 40_000, selfEmploymentIncome: 0 }], longTermCapitalGains: 70_000 }, YEAR),
      6,
    );
  });

  it("both columns pay the full $120,000 as cash; the pay part adds $0", () => {
    const yes = yearOf(input([row([tenderLine("YES")])], [lotOf()]), YEAR);
    const no = yearOf(input([row([tenderLine("NO")])], [lotOf()]), YEAR);

    const windfall = (y: typeof yes) => y.incomeBySource.filter((s) => s.kind === "windfall" || s.kind === "sale").reduce((s, e) => s + e.amount, 0);
    expect(windfall(yes)).toBe(120_000);
    expect(windfall(no)).toBe(120_000);
    expect(yes.grossIncome).toBe(no.grossIncome);
  });

  it("an orphaned tender (its lot deleted) realises nothing and pays nothing — as a SALE", () => {
    const orphan = tenderLine("YES", { equityLotId: null });
    expect(eventTax(input([row([orphan])], [lotOf()]))).toBe(0);
  });
});

describe("not sure and no answer project the HIGHER computed column", () => {
  it("(held 3 years): the pay column is higher → NOT_SURE and no answer project $23,700", () => {
    for (const a of ["NOT_SURE", null] as const) {
      expect(eventTax(resolved(input([row([tenderLine(a)])], [lotOf()])))).toBeCloseTo(23_700, 6);
    }
  });

  it("(basis = 409A $8, held < 1 yr): all gain $11,120 > pay $10,540 → NOT_SURE projects ALL GAIN", () => {
    const lot = lotOf({ acquiredOn: "2026-01-15", costBasisTotal: 80_000 });
    expect(eventTax(input([row([tenderLine("NO")])], [lot]))).toBeCloseTo(11_120, 6);
    expect(eventTax(input([row([tenderLine("YES")])], [lot]))).toBeCloseTo(10_540, 6);
    for (const a of ["NOT_SURE", null] as const) {
      expect(eventTax(resolved(input([row([tenderLine(a)])], [lot])))).toBeCloseTo(11_120, 6);
    }
  });

  it("the pick is carried beside the stated answer and reported as projected; the person's NO and YES stand", () => {
    const i = resolved(input([row([tenderLine("NOT_SURE")])], [lotOf({ acquiredOn: "2026-01-15", costBasisTotal: 80_000 })]));
    const [q] = answerQuestionsOfLines(i.milestones[0]!.costLines, i.equityLots);
    expect(q).toMatchObject({ question: "PAY_PART", stated: "NOT_SURE", projected: "NO", shown: ["NO", "YES"] });
    // A plan with no tender is returned as the same object — no run.
    const plain = input([row([saleLine(400_000, YEAR, 6)])], [lotOf()]);
    expect(resolved(plain)).toBe(plain);
    // The person's own answers are never re-picked.
    expect(eventTax(resolved(input([row([tenderLine("NO")])], [lotOf()])))).toBeCloseTo(20_680, 6);
    expect(eventTax(resolved(input([row([tenderLine("YES")])], [lotOf()])))).toBeCloseTo(23_700, 6);
  });

  it("unresolved (a direct run on an input that skipped the builder): the pay column, the stated ones", () => {
    expect(eventTax(input([row([tenderLine("NOT_SURE")])], [lotOf()]))).toBeCloseTo(23_700, 6);
  });
});

describe("a missing or stale 409A: the pay column is NOT computed; the plan takes the higher of the two ends", () => {
  // The bound: the whole gain above the basis (110,000) as A's wages.
  const bound = () =>
    engineDelta({ w2Wages: WAGES + 110_000, earners: [{ w2Wages: WAGES + 110_000, selfEmploymentIncome: 0 }] }, YEAR);

  it("stale (more than 12 months before the tender): YES and NOT_SURE both project the higher end — here the bound", () => {
    const lot = lotOf({ fmv409aOn: "2025-01-15" });
    expect(bound()).toBeGreaterThan(20_680);
    for (const a of ["YES", "NOT_SURE"] as const) {
      const i = resolved(input([row([tenderLine(a)])], [lot]));
      expect(eventTax(i)).toBeCloseTo(bound(), 6);
      const [f] = saleFactsOfMilestone(i.milestones[0]!, i, YEAR);
      expect(f!.said).toContain(TENDER_SAID.payPartNo409a);

      if (a === "YES") expect(f!.said).not.toContain(TENDER_SAID.higherProjected);
      else expect(f!.said).toContain(TENDER_SAID.higherProjected);
    }
  });

  it("a CURRENT 409A with no share count: the 409A line is absent; the count's held line speaks", () => {
    const lot = lotOf({ shares: null });
    const i = input([row([tenderLine("YES", { sharesSold: null })])], [lot]);
    const [f] = saleFactsOfMilestone(i.milestones[0]!, i, YEAR);
    expect(f!.tender!.usable409a).toBe(false);
    expect(f!.said).not.toContain(TENDER_SAID.payPartNo409a);
    expect(f!.said).toContain("equity.said.share_count_missing");
    expect(f!.said).not.toContain(TENDER_SAID.higherProjected);
  });

  it("missing: the same; NO needs no 409A (all gain, nothing said about it)", () => {
    const lot = lotOf({ fmv409aPerShare: null, fmv409aOn: null });
    expect(eventTax(resolved(input([row([tenderLine("NOT_SURE")])], [lot])))).toBeCloseTo(bound(), 6);
    const i = input([row([tenderLine("NO")])], [lot]);
    expect(eventTax(i)).toBeCloseTo(20_680, 6);
    expect(saleFactsOfMilestone(i.milestones[0]!, i, YEAR)[0]!.said).not.toContain(TENDER_SAID.payPartNo409a);
  });
});

describe("the both-ways runs vary the LINE's answer", () => {
  it("the row's TENDER line raises PAY_PART of that line; the YES and NO runs differ by $3,020", () => {
    const i = input([row([tenderLine("NOT_SURE")])], [lotOf()]);
    const [q] = answerQuestionsOfLines(i.milestones[0]!.costLines, i.equityLots);
    expect(q!.question).toBe("PAY_PART");
    expect(q!.lines).toEqual([i.milestones[0]!.costLines[0]]);
    const column = (a: "YES" | "NO") => eventTax(inputWithAnswer(i, "PAY_PART", q!.lotIds, a, q!.lines));
    expect(column("YES")).toBeCloseTo(23_700, 6);
    expect(column("NO")).toBeCloseTo(20_680, 6);
    expect(column("YES") - column("NO")).toBeCloseTo(3_020, 6);
  });

  it("a column is its own answer even where the reader would set a YES aside (stale 409A → the YES column is the bound)", () => {
    const i = resolved(input([row([tenderLine("NOT_SURE")])], [lotOf({ acquiredOn: "2026-01-15", costBasisTotal: 80_000, fmv409aOn: "2024-01-01" })]));
    const [q] = answerQuestionsOfLines(i.milestones[0]!.costLines, i.equityLots);

    expect(eventTax(inputWithAnswer(i, "PAY_PART", [], "YES", q!.lines))).toBeCloseTo(10_540, 6);
    expect(eventTax(inputWithAnswer(i, "PAY_PART", [], "NO", q!.lines))).toBeCloseTo(11_120, 6);
  });
});

describe("a tender is a sale of the lot's shares", () => {
  it("its year is a sale year of the moment, with the split on its facts", () => {
    const i = input([row([tenderLine("YES")])], [lotOf()]);
    const [f] = saleFactsOfMilestone(i.milestones[0]!, i, YEAR);
    expect(f).toMatchObject({ year: YEAR, role: "TENDER", proceeds: 120_000, basis: 10_000, gain: 70_000, longTerm: true });
    expect(f!.tender).toEqual({ column: "YES", stated: "YES", usable409a: true, payPart: 40_000, amountRealised: 80_000 });
  });

  it("a tender's loss is read on what the shares realised: YES with 409A × shares below the basis COUNTS it; NO above it has none", () => {
    const lot = lotOf({ costBasisTotal: 100_000 });
    const said = (a: "YES" | "NO") => {
      const i = input([row([tenderLine(a)])], [lot]);
      return saleFactsOfMilestone(i.milestones[0]!, i, YEAR)[0]!.said;
    };
    expect(said("YES")).not.toContain(SALE_SAID.lossNotCounted);
    expect(said("YES")).toContain(LOSS_SAID.carryBeforePlanNotCounted);
    expect(said("NO")).not.toContain(LOSS_SAID.carryBeforePlanNotCounted);
  });

  it("YES +$9,820.00 with 17,000 long-term carried; NO +$3,760.00", () => {
    const lot = lotOf({ costBasisTotal: 100_000 });
    const yes = input([row([tenderLine("YES")])], [lot]);
    expect(Math.round(eventTax(yes) * 100) / 100).toBe(9_820);
    expect(yearOf(yes, YEAR).capitalLoss?.carriedOut).toEqual({ shortTerm: 0, longTerm: 17_000 });
    expect(Math.round(eventTax(input([row([tenderLine("NO")])], [lot])) * 100) / 100).toBe(3_760);
  });

  it("the ISO-exercise year-end carve-out reads a tender as a sale of the lot shares", () => {
    const events = exercisesOfRow(row([tenderLine("NO")]), YEAR, YEAR);
    expect(events.sales).toEqual([{ lotId: "lot-1", monthIndex: YEAR * 12 + 5, sharesSold: 10_000 }]);
  });
});

describe("the lock-up and the long-term date", () => {
  const rsu = lotOf({ kind: "RSU", acquiredOn: "2026-06-01", valueAtAcquisitionPerShare: 20, costBasisTotal: null, qsbsAnswer: null });
  const lockUp = () => input([row([saleLine(500_000, 2027, 2)])], [rsu]);

  it("absolute, `computeAnnualTax` at cpi 0: short term $92,700.50 · long term $56,400 · difference $36,300.50", () => {
    const st = engineDelta({ shortTermCapitalGains: 300_000 }, 2027, 0);
    const lt = engineDelta({ longTermCapitalGains: 300_000 }, 2027, 0);
    expect(st).toBeCloseTo(92_700.5, 6);
    expect(lt).toBeCloseTo(56_400, 6);
    expect(st - lt).toBeCloseTo(36_300.5, 6);
  });

  it("ONE long-term run, in JULY 2027; the same proceeds, shares and gain; only the date moves", () => {
    const i = lockUp();
    const ms = i.milestones[0]!;
    const facts = saleFactsOfMilestone(ms, i, YEAR);
    expect(facts.map((f) => [f.year, f.soldOn, f.longTerm])).toEqual([[2027, "2027-02-01", false]]);
    const variants = saleDateVariants(facts);
    // The long-term run first; the RSU shares' next §1202 tier (OBBBA: 50% from the third
    // anniversary, 1 Jun 2029 — `section1202Standing`'s own day) is a second run.
    expect(variants[0]).toEqual({ kind: "LONG_TERM", lineIndex: 0, from: "2027-06-02", year: 2027, month: 7 });
    expect(variants.slice(1)).toEqual([
      { kind: "NEXT_SECTION_1202_TIER", lineIndex: 0, from: "2029-06-01", pct: 0.5, year: 2029, month: 6 },
    ]);
    const moved = milestoneWithLineMovedTo(ms, 0, variants[0]!.year, variants[0]!.month);
    const movedInput = { ...i, milestones: [moved] };
    const [g] = saleFactsOfMilestone(moved, movedInput, YEAR);
    expect(g).toMatchObject({ soldOn: "2027-07-01", longTerm: true });
    expect(g!.proceeds).toBe(facts[0]!.proceeds);
    expect(g!.gain).toBe(facts[0]!.gain);
    expect(moved.costLines[0]!.amount).toBe(ms.costLines[0]!.amount);
    expect(moved.costLines[0]!.sharesSold).toBe(ms.costLines[0]!.sharesSold);
    expect({ ...moved.costLines[0], startsAtMonth: 2 }).toEqual(ms.costLines[0]);
  });

  it("relational through the projection: each run is the engine's own delta on the same gain; the variant saves the difference", () => {
    const i = lockUp();
    const variant = { ...i, milestones: [milestoneWithLineMovedTo(i.milestones[0]!, 0, 2027, 7)] };
    const st = eventTax(i, 2027);
    const lt = eventTax(variant, 2027);
    expect(st).toBeCloseTo(engineDelta({ shortTermCapitalGains: 300_000 }, 2027), 6);
    expect(lt).toBeCloseTo(engineDelta({ longTermCapitalGains: 300_000 }, 2027), 6);
    expect(st - lt).toBeGreaterThan(0);
  });

  it("a lot whose holder said QSBS NO has no tier to wait for: the long-term run alone", () => {
    const i = lockUp();
    const facts = saleFactsOfMilestone(i.milestones[0]!, i, YEAR);
    expect(saleDateVariants(facts, { "lot-1": { qsbsAnswer: "NO" } }).map((v) => v.kind)).toEqual(["LONG_TERM"]);
    expect(saleDateVariants(facts, { "lot-1": { qsbsAnswer: "NOT_SURE" } }).map((v) => v.kind)).toEqual([
      "LONG_TERM",
      "NEXT_SECTION_1202_TIER",
    ]);
  });

  it("June 2027 (the month of the long-term day) would still be short term — the July pin is the edge", () => {
    const i = lockUp();
    const june = milestoneWithLineMovedTo(i.milestones[0]!, 0, 2027, 6);
    expect(saleFactsOfMilestone(june, { ...i, milestones: [june] }, YEAR)[0]!.longTerm).toBe(false);
  });

  it("a TENDER line never gets a date run (the company sets it)", () => {
    const i = input([row([tenderLine("NO", { startsAtYear: 2026, startsAtMonth: 6 })])], [lotOf({ acquiredOn: "2026-01-01" })]);
    const facts = saleFactsOfMilestone(i.milestones[0]!, i, YEAR);
    expect(facts[0]!.longTerm).toBe(false);
    expect(saleDateVariants(facts)).toEqual([]);
  });
});

describe("the next §1202 tier", () => {
  const qsbs = lotOf({ acquiredOn: "2025-08-01", costBasisTotal: 100_000, qsbsAnswer: "YES", fmv409aPerShare: null, fmv409aOn: null });
  const i = () => input([row([saleLine(1_100_000, 2029, 1)])], [qsbs]);
  // The row as the engine reads it, through the engine's own readers.
  const characters = (x: ProjectionInput, year: number) =>
    saleGainCharacters(
      saleFactsOfMilestone(x.milestones[0]!, x, YEAR).filter((f) => f.year === year),
      0,
    );

  it("sold Jan 2029 (the 50% tier): excluded 500,000, 500,000 at the 28% class", () => {
    const c = characters(i(), 2029);
    expect(c.section1202ExcludedGain).toBe(500_000);
    expect(c.section1202Gain).toBe(500_000);
  });

  it("one run at the next tier's first month, in 2029 at the same price: excluded 750,000", () => {
    const x = i();
    const facts = saleFactsOfMilestone(x.milestones[0]!, x, YEAR);
    const variants = saleDateVariants(facts);
    expect(variants).toHaveLength(1);
    const v = variants[0]!;
    expect(v).toMatchObject({ kind: "NEXT_SECTION_1202_TIER", lineIndex: 0, year: 2029, pct: 0.75 });
    const moved = { ...x, milestones: [milestoneWithLineMovedTo(x.milestones[0]!, 0, v.year, v.month)] };
    const c = characters(moved, 2029);
    expect(c.section1202ExcludedGain).toBe(750_000);
    expect(c.section1202Gain).toBe(250_000);
    expect(eventTax({ ...moved, projectionYears: 6 }, 2029)).toBeCloseTo(
      engineDelta({ section1202Gain: 250_000, section1202ExcludedGain: 750_000 }, 2029),
      6,
    );
  });
});

describe("the disqualifying-disposition rule extended to TENDER: ISO shares tendered before §422's dates", () => {
  const iso = lotOf({
    kind: "ISO",
    grantedOn: "2025-01-01",
    acquiredOn: "2026-01-01",
    pricePaidPerShare: 1,
    valueAtAcquisitionPerShare: 5,
    costBasisTotal: null,
    fmv409aPerShare: 8,
    fmv409aOn: "2026-03-01",
  });
  const tendered = () => input([row([tenderLine("YES", { startsAtMonth: 11 })])], [iso]);

  it("the year's tax rises by $28,480", () => {
    expect(eventTax(tendered())).toBeCloseTo(28_480, 6);
  });

  it("the facts: a TENDER disposition, pay 40,000 on the amount realised, gain 30,000 short term; the tender's pay part 40,000", () => {
    const i = tendered();
    const [f] = saleFactsOfMilestone(i.milestones[0]!, i, YEAR);
    expect(f).toMatchObject({ role: "TENDER", gain: 30_000, basis: 50_000, longTerm: false });
    expect(f!.tender).toMatchObject({ column: "YES", payPart: 40_000, amountRealised: 80_000 });
    expect(f!.isoDisposition).toMatchObject({ pay: 40_000, gain: 30_000 });
  });

  it("the engine's own delta on the same income: wages +40,000 (FICA), ordinary +70,000 (no FICA), short-term gain 30,000", () => {
    expect(eventTax(tendered())).toBeCloseTo(
      engineDelta(
        {
          w2Wages: WAGES + 40_000,
          earners: [{ w2Wages: WAGES + 40_000, selfEmploymentIncome: 0 }],
          nonFicaCompensation: 40_000,
          shortTermCapitalGains: 30_000,
        },
        YEAR,
      ),
      6,
    );
  });
});

describe("a tender of a tranched lot: slices short and long term, the pay part unchanged", () => {
  const FOUNDER = lotOf({
    kind: "FOUNDER_STOCK",
    shares: 1_000_000,
    acquiredOn: "2026-03-01",
    pricePaidPerShare: 0.001,
    valueAtAcquisitionPerShare: 0.001,
    costBasisTotal: null,
    fmv409aPerShare: 2.5,
    fmv409aOn: "2028-01-01",
    qsbsAnswer: "NO",
    vestingStartsOn: "2026-03-01",
    vestingMonths: 48,
    cliffMonths: 12,
    vestingEveryMonths: 12,
  });
  const FLAT = { ...FOUNDER, vestingStartsOn: null, vestingMonths: null, cliffMonths: null, vestingEveryMonths: null };
  const vestLine = (year: number, amount: number): CostLine => ({
    kind: "ONE_OFF_INFLOW",
    label: "Shares vest",
    amount,
    share: null,
    startsAtYear: year,
    startsAtMonth: 3,
    runsForMonths: null,
    priceYear: year,
    incomeType: "W2_SALARY",
    equityLotId: "lot-1",
    namesLot: true,
  });
  const vests: ProjectionMilestone = { ...row([vestLine(2027, 124_750), vestLine(2028, 499_750)]), milestoneId: "vests", triggerYear: 2027 };
  const tender: ProjectionMilestone = {
    ...row([tenderLine("YES", { amount: 900_000, sharesSold: 300_000, startsAtYear: 2028, priceYear: 2028 })]),
    milestoneId: "tender",
    triggerYear: 2028,
  };
  const later: ProjectionMilestone = { ...row([saleLine(600_000, 2029, 6, { sharesSold: 300_000 })]), milestoneId: "later", triggerYear: 2029 };
  const plan = (lot: EngineEquityLot) => ({ ...input([vests, tender, later], [lot]), projectionYears: 6 });

  it("FIFO by vest: 250,000 from the 2027 vest (long term) + 50,000 from the 2028 vest (short term), each a TENDER slice", () => {
    const facts = saleFactsOfMilestone(tender, plan(FOUNDER), YEAR);
    expect(facts.map((f) => [f.role, f.acquiredOn, f.longTerm])).toEqual([
      ["TENDER", "2027-03-01", true],
      ["TENDER", "2028-03-01", false],
    ]);
  });

  it("Σ gains = the amount realised − Σ slice bases; Σ slice pay parts = the line's pay part (150,000)", () => {
    const facts = saleFactsOfMilestone(tender, plan(FOUNDER), YEAR);
    const realised = facts.reduce((s, f) => s + f.tender!.amountRealised, 0);
    const bases = facts.reduce((s, f) => s + f.basis, 0);
    expect(realised).toBeCloseTo(750_000, 6);
    expect(facts.reduce((s, f) => s + f.gain, 0)).toBeCloseTo(realised - bases, 6);
    expect(facts.reduce((s, f) => s + f.tender!.payPart, 0)).toBeCloseTo(150_000, 6);
  });

  it("the pay part is the line's own, unchanged by the slicing: the pay arm's withholding and Additional Medicare equal the untranched lot's", () => {
    // (`ficaTax` carries NIIT too, which moves with the slices' bases — so the pay arm is read
    // on its own.)
    const at2028 = (lot: EngineEquityLot) => yearOf(plan(lot), 2028).federalReturn;
    expect(saleFactsOfMilestone(tender, plan(FLAT), YEAR)).toHaveLength(1);
    expect(at2028(FOUNDER).withheldOnPay.flatPart).toBeGreaterThan(0);
    expect(at2028(FOUNDER).withheldOnPay.flatPart).toBeCloseTo(at2028(FLAT).withheldOnPay.flatPart, 6);
    expect(at2028(FOUNDER).additionalMedicareTax).toBeCloseTo(at2028(FLAT).additionalMedicareTax, 6);
  });

  it("the one index: a later SALE starts after the tender's 300,000 — the next 200,000 of 2028 and 100,000 of 2029", () => {
    // Red when TENDER is not a selling line of the index (the sale would re-sell the 2027
    // vest).
    const facts = saleFactsOfMilestone(later, plan(FOUNDER), YEAR);
    expect(facts.map((f) => [f.acquiredOn, f.proceeds])).toEqual([
      ["2028-03-01", 400_000],
      ["2029-03-01", 200_000],
    ]);
  });
});

describe("a STALE 409A on a tranched lot: the bound's amount realised is shared by BASIS", () => {
  const F = lotOf({
    kind: "FOUNDER_STOCK",
    shares: 400_000,
    acquiredOn: "2026-01-01",
    pricePaidPerShare: 0.01,
    valueAtAcquisitionPerShare: 0.01,
    costBasisTotal: null,
    fmv409aPerShare: 3,
    fmv409aOn: "2026-01-01",
    qsbsAnswer: "NO",
    vestingStartsOn: "2026-01-01",
    vestingMonths: 48,
    cliffMonths: 12,
    vestingEveryMonths: 12,
  });
  const vestLine = (year: number, amount: number): CostLine => ({
    kind: "ONE_OFF_INFLOW",
    label: "Shares vest",
    amount,
    share: null,
    startsAtYear: year,
    startsAtMonth: 1,
    runsForMonths: null,
    priceYear: year,
    incomeType: "W2_SALARY",
    equityLotId: "lot-1",
    namesLot: true,
  });
  const vests: ProjectionMilestone = { ...row([vestLine(2027, 99_000), vestLine(2028, 199_000)]), milestoneId: "vests", triggerYear: 2027 };
  const tender: ProjectionMilestone = {
    ...row([tenderLine("YES", { amount: 600_000, sharesSold: 150_000, startsAtYear: 2028, startsAtMonth: 9, priceYear: 2028 })]),
    milestoneId: "tender",
    triggerYear: 2028,
  };

  it("YES set aside (the 409A 32 months old): pay = 600,000 − Σ bases 200,000 = 400,000; realised 200,000; the gain 0", () => {
    const facts = saleFactsOfMilestone(tender, { ...input([vests, tender], [F]), projectionYears: 6 }, YEAR);
    expect(facts.map((f) => [f.tender!.usable409a, f.tender!.column, f.basis])).toEqual([
      [false, "YES", 100_000],
      [false, "YES", 100_000],
    ]);
    expect(facts.reduce((s, f) => s + f.tender!.payPart, 0)).toBeCloseTo(400_000, 6);
    expect(facts.reduce((s, f) => s + f.tender!.amountRealised, 0)).toBeCloseTo(200_000, 6);
    expect(facts.reduce((s, f) => s + f.gain, 0)).toBe(0);
    expect(facts.map((f) => f.tender!.amountRealised)).toEqual([100_000, 100_000]);
  });
});

describe("two line questions on one row: each varies only its own lines", () => {
  const B = lotOf({ id: "lot-b", acquiredOn: "2020-01-01", costBasisTotal: 100_000 });
  const cash: CostLine = saleLine(300_000, YEAR, 6, { equityLotId: "lot-b" });
  const stock: CostLine = { ...saleLine(700_000, YEAR, 6, { equityLotId: "lot-b" }), exitPayment: "BUYER_STOCK", reorgAnswer: "YES" };
  const tender = tenderLine("NO");
  const i = () => input([row([tender, cash, stock])], [lotOf(), B]);

  it("the row raises PAY_PART of the tender line and REORG of the stock line, each of its own line only", () => {
    const qs = answerQuestionsOfLines(i().milestones[0]!.costLines, i().equityLots);
    expect(qs.find((q) => q.question === "PAY_PART")!.lines).toEqual([tender]);
    expect(qs.find((q) => q.question === "REORG")!.lines).toEqual([stock]);
  });

  it("the REORG columns differ, and the tender's figure is the same in both (its line untouched)", () => {
    const x = i();
    const yes = inputWithAnswer(x, "REORG", [], "YES", [stock]);
    const no = inputWithAnswer(x, "REORG", [], "NO", [stock]);
    expect(no.milestones[0]!.costLines[0]).toBe(tender);
    const yesFacts = saleFactsOfMilestone(yes.milestones[0]!, yes, YEAR).find((f) => f.role === "TENDER")!;
    const noFacts = saleFactsOfMilestone(no.milestones[0]!, no, YEAR).find((f) => f.role === "TENDER")!;
    expect(noFacts.gain).toBe(yesFacts.gain);
    expect(yearOf(no, YEAR).totalTax).toBeGreaterThan(yearOf(yes, YEAR).totalTax);
  });

  it("the PAY_PART columns leave the stock line as it is", () => {
    const x = i();
    const pay = inputWithAnswer(x, "PAY_PART", [], "YES", [tender]);
    expect(pay.milestones[0]!.costLines[2]).toBe(stock);
    expect(pay.milestones[0]!.costLines[1]).toBe(cash);
  });
});

describe("through the resolution — ELECTION_83B's *not sure* projects the HIGHER column over the LOT's own years", () => {
  const NSO = lotOf({
    id: "lot-1",
    kind: "NSO",
    shares: 100_000,
    grantedOn: "2026-01-01",
    acquiredOn: null,
    pricePaidPerShare: 0.5,
    valueAtAcquisitionPerShare: 0.8,
    costBasisTotal: null,
    fmv409aPerShare: null,
    fmv409aOn: null,
    qsbsAnswer: null,
    vestingStartsOn: "2026-06-01",
    vestingMonths: 48,
    cliffMonths: 12,
    vestingEveryMonths: 1,
  });
  const exercise: CostLine = {
    kind: "ONE_OFF_COST",
    label: "Exercise early",
    amount: 50_000,
    share: null,
    startsAtYear: YEAR,
    startsAtMonth: 6,
    runsForMonths: null,
    priceYear: YEAR,
    equityLotId: "lot-1",
    namesLot: true,
  };
  const vest = (year: number, amount: number): CostLine => ({
    kind: "ONE_OFF_INFLOW",
    label: "Shares vest",
    amount,
    share: null,
    startsAtYear: year,
    startsAtMonth: 6,
    runsForMonths: null,
    priceYear: year,
    incomeType: "W2_SALARY",
    equityLotId: "lot-1",
    namesLot: true,
  });

  const resolvedByLot = (i: ProjectionInput): ProjectionInput =>
    withHigherPicks(
      i,
      (x) => run(x).years,
      (ms, x, q) => momentYearsOf(ms, x, q, YEAR),
    );
  const plan = (answer: EngineEquityLot["election83b"], lines: CostLine[]) =>
    ({ ...input([row(lines)], [{ ...NSO, election83b: answer }]), projectionYears: 4 }) as ProjectionInput;
  const total = (i: ProjectionInput) => run(i).years.reduce((s, y) => s + y.totalTax, 0);

  it("the lot's own years: the transfer (2026) and every vest year after it in the plan, never only the row's sale years", () => {
    const i = plan(null, [exercise]);
    const q = answerQuestionsOfLines(i.milestones[0]!.costLines, i.equityLots).find((r) => r.question === "ELECTION_83B")!;
    expect(momentYearsOf(i.milestones[0]!, i, q, YEAR)).toEqual([2026, 2027, 2028, 2029, 2030]);
    // The row has no sale, so the sale-years reading would compare nothing.
    expect(momentYearsOf(i.milestones[0]!, i, { question: "QSBS", lotIds: ["lot-1"] }, YEAR)).toEqual([]);
  });

  it("no vest pay on file (the without column counts no vest income): *not sure* projects the WITH column — the higher", () => {
    for (const a of ["NOT_SURE", null] as const) {
      const r = resolvedByLot(plan(a, [exercise]));
      expect(total(r)).toBeCloseTo(total(plan("YES", [exercise])), 6);
      expect(total(r)).toBeGreaterThan(total(plan("NO", [exercise])));
    }
  });

  it("the value rose (vest pay 25,000 a year on file): *not sure* projects the WITHOUT column — the higher; the person's own answers stand", () => {
    const lines = [exercise, vest(2027, 25_000), vest(2028, 25_000)];
    for (const a of ["NOT_SURE", null] as const) {
      expect(total(resolvedByLot(plan(a, lines)))).toBeCloseTo(total(plan("NO", lines)), 6);
    }
    expect(total(resolvedByLot(plan("YES", lines)))).toBeCloseTo(total(plan("YES", lines)), 6);
    expect(total(resolvedByLot(plan("NO", [exercise])))).toBeCloseTo(total(plan("NO", [exercise])), 6);
  });
});

describe("a sale of a tranched lot gets ONE long-term run, when its last slice is long term", () => {
  const slice = (acquiredOn: string, longTerm: boolean, longTermFrom: string) => ({
    role: "SALE" as const,
    lineIndex: 0,
    acquiredOn,
    longTerm,
    longTermFrom,
    standing: { nextTier: null },
    lotId: "lot-1",
  });
  it("two short-term slices of one line (vested Mar 2027 and Mar 2028, sold Jun 2028): one LONG_TERM run, from 2 Mar 2029 → April 2029", () => {
    const v = saleDateVariants([slice("2026-03-01", true, "2027-03-02"), slice("2027-03-01", false, "2028-03-02"), slice("2028-03-01", false, "2029-03-02")]);
    // Red when each slice gets its own run (two runs for one line, the first leaving a slice
    // short term).
    expect(v).toEqual([{ kind: "LONG_TERM", lineIndex: 0, from: "2029-03-02", year: 2029, month: 4 }]);
  });
  it("one slice — the line itself, unchanged", () => {
    expect(saleDateVariants([slice("2027-03-01", false, "2028-03-02")])).toEqual([{ kind: "LONG_TERM", lineIndex: 0, from: "2028-03-02", year: 2028, month: 4 }]);
  });
});

