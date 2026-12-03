import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
  type ProjectionYear,
} from "../../planning/projection-engine.js";
import type { CostLine } from "../../planning/cost-lines.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { saleFactsOfMilestone } from "../../planning/sale-facts.js";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import { ELECTION_83B_SAID } from "../../tax/equity-income.js";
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

const BASE_LOT: EngineEquityLot = {
  id: "lot",
  memberId: "A",
  issuerName: "Startup",
  kind: "NSO",
  shares: 100_000,
  grantedOn: "2026-01-01",
  grantedMonthOnly: false,
  acquiredOn: null,
  acquiredMonthOnly: false,
  pricePaidPerShare: 0.5,
  valueAtAcquisitionPerShare: 0.8,
  costBasisTotal: null,
  fmv409aPerShare: null,
  fmv409aOn: null,
  election83b: null,
  qsbsAnswer: null,
  section1244Answer: null,
  vestingStartsOn: "2026-06-01",
  vestingStartsMonthOnly: false,
  vestingMonths: 48,
  cliffMonths: 12,
  vestingEveryMonths: 1,
  exerciseWindowDays: null,
  sourceType: "STATED_ESTIMATE",
  workStates: [],
};

const exercise = (over: Partial<CostLine> = {}): CostLine => ({
  kind: "ONE_OFF_COST",
  label: "Exercise early",
  amount: 50_000,
  share: null,
  startsAtYear: YEAR,
  startsAtMonth: 6,
  runsForMonths: null,
  priceYear: YEAR,
  equityLotId: "lot",
  namesLot: true,
  ...over,
});

/** A vest's pay — the person's own estimate, delivered as shares. */
const vestPay = (year: number, month: number, amount: number, over: Partial<CostLine> = {}): CostLine => ({
  kind: "ONE_OFF_INFLOW",
  label: "Shares vest",
  amount,
  share: null,
  startsAtYear: year,
  startsAtMonth: month,
  runsForMonths: null,
  priceYear: year,
  incomeType: "W2_SALARY",
  equityLotId: "lot",
  namesLot: true,
  ...over,
});

const sale = (year: number, month: number, amount: number, sharesSold: number): CostLine => ({
  kind: "ONE_OFF_INFLOW",
  label: "Sell",
  amount,
  share: null,
  startsAtYear: year,
  startsAtMonth: month,
  runsForMonths: null,
  priceYear: year,
  equityLotId: "lot",
  namesLot: true,
  exitPayment: "CLOSING_CASH",
  sharesSold,
});

function row(lines: CostLine[], triggerYear = YEAR, id = `ms-${triggerYear}`): ProjectionMilestone {
  return { name: id, milestoneId: id, type: "CUSTOM", triggerYear, triggerAge: null, anchor: "YEAR", memberId: "A", costLines: lines };
}

function input(milestones: ProjectionMilestone[], lot: EngineEquityLot | null, years = 5): ProjectionInput {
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
    ...(lot != null ? { equityLots: { [lot.id]: lot } } : {}),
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

const run = (i: ProjectionInput, currentYear = YEAR) => runProjection(i, { currentYear }).years;
const at = (ys: readonly ProjectionYear[], y: number) => ys.find((r) => r.year === y)!;

describe("through the projection — WITH the election, $30,000 of pay in 2026", () => {
  const none = run(input([], null));
  const yes = run(input([row([exercise()])], { ...BASE_LOT, election83b: "YES" }));
  it("income tax +$7,200; Medicare $435 + Additional Medicare $270 = FICA +$705", () => {
    expect(at(yes, YEAR).federalTax - at(none, YEAR).federalTax).toBeCloseTo(7_200, 2);
    expect(at(yes, YEAR).ficaTax - at(none, YEAR).ficaTax).toBeCloseTo(705, 2);
  });
  it("the strike is paid ($50,000) — the spread adds no cash", () => {
    expect(at(yes, YEAR).oneTimeCost).toBe(50_000);
  });
  it("no AMT (TMT 36,348 < 44,668)", () => {
    expect(at(yes, YEAR).isoAmt).toBeUndefined();
  });
});

describe("not sure, null and no project the without column", () => {
  const taxOf = (answer: EngineEquityLot["election83b"]) =>
    at(run(input([row([exercise()])], { ...BASE_LOT, election83b: answer })), YEAR);
  it("NOT_SURE = null = NO: no pay at the exercise; YES differs by the spread's tax", () => {
    const no = taxOf("NO");
    for (const a of ["NOT_SURE", null] as const) {
      expect(taxOf(a).totalTax).toBeCloseTo(no.totalTax, 6);
    }
    expect(taxOf("YES").totalTax - no.totalTax).toBeCloseTo(7_905, 2);
  });
});

describe("WITH the election the vest lines add $0; the spread counts once", () => {
  const lines = [exercise(), vestPay(2027, 6, 25_000), vestPay(2028, 6, 25_000)];
  const withVests = (answer: EngineEquityLot["election83b"]) => run(input([row(lines)], { ...BASE_LOT, election83b: answer }));
  const bare = (answer: EngineEquityLot["election83b"]) => run(input([row([exercise()])], { ...BASE_LOT, election83b: answer }));
  it("YES: 2027 and 2028 are the same with or without the vest lines", () => {
    for (const y of [2027, 2028]) {
      expect(at(withVests("YES"), y).totalTax).toBeCloseTo(at(bare("YES"), y).totalTax, 6);
      expect(at(withVests("YES"), y).netWorth).toBeCloseTo(at(bare("YES"), y).netWorth, 6);
    }
  });
  it("CONTROL — without the election each vest line is that year's wages", () => {
    for (const y of [2027, 2028]) {
      expect(at(withVests("NO"), y).totalTax).toBeGreaterThan(at(bare("NO"), y).totalTax + 5_000);
    }
  });
});

describe("(engine) — an RSU's vest line is never skipped (no §83(b) arm)", () => {
  it("an RSU lot answered YES still taxes its vest", () => {
    const rsu: EngineEquityLot = { ...BASE_LOT, kind: "RSU", pricePaidPerShare: null, election83b: "YES", acquiredOn: "2026-06-01" };
    const withLine = at(run(input([row([vestPay(2027, 6, 25_000)])], rsu)), 2027);
    const without = at(run(input([], rsu)), 2027);
    expect(withLine.totalTax - without.totalTax).toBeGreaterThan(5_000);
  });
});

describe("a constructed KAT with a 2027 tranche through the projection", () => {
  /**
   * Founder stock bought 1 Mar 2026, 25% a year: the first vest is 1 Mar 2027, 250,000 shares.
   */
  const FOUNDER: EngineEquityLot = {
    ...BASE_LOT,
    kind: "FOUNDER_STOCK",
    shares: 1_000_000,
    acquiredOn: "2026-03-01",
    pricePaidPerShare: 0.001,
    valueAtAcquisitionPerShare: 0.001,
    vestingStartsOn: "2026-03-01",
    cliffMonths: 12,
    vestingEveryMonths: 12,
  };
  const vest2027 = vestPay(2027, 3, 124_750);
  const vest2028 = vestPay(2028, 3, 499_750);
  const vests = row([vest2027, vest2028], 2027, "vests");
  const sell1 = row([sale(2028, 6, 600_000, 300_000)], 2028, "sell-1");
  const sell2 = row([sale(2029, 6, 600_000, 300_000)], 2029, "sell-2");
  const i = input([vests, sell1, sell2], FOUNDER, 6);

  it("the 2027 vest is $124,750 of wages: the year's tax rises by the engine's own tax on it", () => {
    const withIt = at(run(i), 2027);
    const without = at(run(input([sell1, sell2], FOUNDER, 6)), 2027);
    const delta = (y: number) => {
      const a = computeAnnualTax({ ...emptyTaxableIncome(), w2Wages: 250_000 + 124_750 }, MFJ, "TX", y);
      const b = computeAnnualTax({ ...emptyTaxableIncome(), w2Wages: 250_000 }, MFJ, "TX", y);
      return a.federalIncomeTax + a.ficaTax - (b.federalIncomeTax + b.ficaTax);
    };
    expect(withIt.federalTax + withIt.ficaTax - (without.federalTax + without.ficaTax)).toBeCloseTo(delta(2027), 0);
  });
  it("the June 2028 sale: 250,000 from the 2027 vest (long term, basis $125,000) + 50,000 from the 2028 vest (short term)", () => {
    const facts = saleFactsOfMilestone(sell1, i, YEAR);
    expect(facts.map((f) => [f.acquiredOn, f.longTerm])).toEqual([
      ["2027-03-01", true],
      ["2028-03-01", false],
    ]);
    expect(facts[0]!.basis).toBeCloseTo(250 + 124_750, 6);
    expect(facts[1]!.basis).toBeCloseTo(50 + 99_950, 6);
    expect(facts[0]!.proceeds + facts[1]!.proceeds).toBeCloseTo(600_000, 6);
  });
  it("FIFO across rows: the June 2029 sale takes the next 200,000 of 2028 and 100,000 of 2029 (no pay line: said)", () => {
    const facts = saleFactsOfMilestone(sell2, i, YEAR);
    expect(facts.map((f) => [f.acquiredOn, f.proceeds])).toEqual([
      ["2028-03-01", 400_000],
      ["2029-03-01", 200_000],
    ]);
    expect(facts[1]!.said).toContain(ELECTION_83B_SAID.vestPayMissing);
  });
  it("the earlier favourable error is gone: no slice of the 2028 sale reads long term from 2026", () => {
    expect(saleFactsOfMilestone(sell1, i, YEAR).some((f) => f.acquiredOn === "2026-03-01")).toBe(false);
  });
  it("WITH the election (value on file): one slice from the transfer, basis = price paid + spread; the vest lines add $0", () => {
    const yes = input([vests, sell1, sell2], { ...FOUNDER, election83b: "YES" }, 6);
    const facts = saleFactsOfMilestone(sell1, yes, YEAR);
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ acquiredOn: "2026-03-01", longTerm: true });
    expect(facts[0]!.basis).toBeCloseTo(300, 6);
    const noVests = input([sell1, sell2], { ...FOUNDER, election83b: "YES" }, 6);
    expect(at(run(yes), 2027).totalTax).toBeCloseTo(at(run(noVests), 2027).totalTax, 6);
  });
});

describe("through the projection — the ISO's AMT at each vest", () => {
  const ISO: EngineEquityLot = {
    ...BASE_LOT,
    kind: "ISO",
    shares: 12_000,
    pricePaidPerShare: 1,
    valueAtAcquisitionPerShare: 1,
    fmv409aPerShare: 6,
    fmv409aOn: "2026-01-01",
    vestingStartsOn: "2025-12-01",
    vestingMonths: 12,
    cliffMonths: 0,
    vestingEveryMonths: 1,
  };
  const ex = row([exercise({ amount: 12_000, startsAtYear: 2025, startsAtMonth: 12, priceYear: 2025 })], 2025, "ex");
  it("exercised December 2025 with no election: 2025 carries no preference; 2026 carries 60,000", () => {
    const ys = run(input([ex], ISO), 2025);
    expect(at(ys, 2025).isoAmt?.bargainElement ?? 0).toBe(0);
    expect(at(ys, 2026).isoAmt!.bargainElement).toBe(60_000);
  });
  it("2026's tax rises by the AMT the engine itself computes on wages + 60,000 at the projection's 2026", () => {
    const withIt = at(run(input([ex], ISO), 2025), 2026);
    const none = at(run(input([], ISO), 2025), 2026);
    expect(withIt.isoAmt!.creditGenerated).toBeCloseTo(withIt.totalTax - none.totalTax, 2);
    expect(withIt.totalTax - none.totalTax).toBeGreaterThan(0);
  });
  it("WITH the election: the ISO-exercise — the preference at the exercise (the 409A on file)", () => {
    const ys = run(input([ex], { ...ISO, election83b: "YES" }), 2025);
    expect(at(ys, 2025).isoAmt!.bargainElement).toBe(60_000);
    expect(at(ys, 2026).isoAmt?.bargainElement ?? 0).toBe(0);
  });
});

describe("an ISO under YES reads the regular tax as under NO; the YES moves only the AMT", () => {
  const CASE_6E: EngineEquityLot = {
    ...BASE_LOT,
    kind: "ISO",
    shares: 12_000,
    grantedOn: "2024-01-01",
    acquiredOn: "2025-12-01",
    pricePaidPerShare: 1,
    valueAtAcquisitionPerShare: 1,
    fmv409aPerShare: 6,
    fmv409aOn: "2026-01-01",
    vestingStartsOn: "2026-01-01",
    vestingMonths: 12,
    cliffMonths: 0,
    vestingEveryMonths: 1,
  };
  const ms = row([sale(2026, 7, 120_000, 12_000)], 2026, "sell-all");
  const factsOf = (election83b: "YES" | "NO") => saleFactsOfMilestone(ms, input([ms], { ...CASE_6E, election83b }), YEAR);
  const sum = (fs: ReturnType<typeof factsOf>, k: (f: ReturnType<typeof factsOf>[number]) => number) => fs.reduce((s, f) => s + k(f), 0);

  it("YES = NO slice for slice — 12 slices, Σ pay 60,000, Σ basis 72,000, Σ gain 48,000 (red: 1 slice, 0 / 12,000 / 108,000)", () => {
    const yes = factsOf("YES");
    const no = factsOf("NO");
    const shape = (fs: typeof yes) => fs.map((f) => [f.acquiredOn, f.proceeds, f.basis, f.gain, f.isoDisposition?.pay ?? null, f.longTerm]);
    expect(sum(yes, (f) => f.isoDisposition?.pay ?? 0)).toBeCloseTo(60_000, 6);
    expect(sum(yes, (f) => f.basis)).toBeCloseTo(72_000, 6);
    expect(sum(yes, (f) => f.gain)).toBeCloseTo(48_000, 6);
    expect(yes).toHaveLength(12);
    expect(shape(yes)).toEqual(shape(no));
  });

  it("the §1202 standing under YES stays the transfer's (1 Dec 2025) on every slice — the election moves the regular split only", () => {
    const yes = factsOf("YES");
    expect(new Set(yes.map((f) => JSON.stringify(f.standing))).size).toBe(1);
    expect(new Set(factsOf("NO").map((f) => JSON.stringify(f.standing))).size).toBeGreaterThan(1);
  });

  it("the worked example: the 1 Jun 2026 vest under YES — pay 5,000, basis 6,000, gain 4,000 short term, held from the vest", () => {
    const june = factsOf("YES").find((f) => f.vestedOn === "2026-06-01")!;
    expect(june.isoDisposition).toMatchObject({ qualifying: false, pay: 5_000, basis: 6_000, gain: 4_000, longTerm: false, heldFrom: "2026-06-01" });
  });

  it("the year's FICA-and-NIIT rises by 1,824.00 under both answers — NIIT on the 48,000 gain, no FICA on the pay (red: 4,104.00)", () => {
    for (const a of ["YES", "NO"] as const) {
      const lot = { ...CASE_6E, election83b: a };
      const delta = at(run(input([ms], lot)), 2026).ficaTax - at(run(input([], lot)), 2026).ficaTax;
      expect(delta).toBeCloseTo(1_824, 2);
    }
  });

  it("under YES each slice's AMTI is the AMT gain on strike + the exercise's spread ($3 at exercise: Σ 84,000; red 108,000)", () => {
    const amti = (f: ReturnType<typeof factsOf>[number]) =>
      (f.isoDisposition?.pay ?? 0) + f.gain + (f.isoDisposition?.isoDispositionAmtReversal ?? 0) + (f.isoDisposition?.amtDispositionAdjustment ?? 0);
    const yes = saleFactsOfMilestone(ms, input([ms], { ...CASE_6E, valueAtAcquisitionPerShare: 3, election83b: "YES" }), YEAR);
    for (const f of yes) expect(amti(f)).toBeCloseTo(f.proceeds - 3 * (f.sharesSold ?? 0), 6);
    expect(sum(yes, amti)).toBeCloseTo(120_000 - 36_000, 6);
  });

  const CASE_6D: EngineEquityLot = { ...CASE_6E, vestingStartsOn: "2025-12-01" };
  const ex = row([exercise({ amount: 12_000, startsAtYear: 2025, startsAtMonth: 12, priceYear: 2025 })], 2025, "ex");
  it("under YES the 2026 vests carry no preference and no AMT (red: the vest preferences taken, AMT 6,680)", () => {
    const y = at(run(input([ex], { ...CASE_6D, election83b: "YES" }), 2025), 2026);
    expect(y.isoAmt?.bargainElement ?? 0).toBe(0);
    expect(y.isoAmt?.creditGenerated ?? 0).toBe(0);
  });

  it("a 409A stale at every 2026 vest, the first 1,000 sold 1 Jan 2027 — 9,000 long term, AMT adjustment 0 (red: −5,000)", () => {
    const lot = { ...CASE_6D, election83b: "NO" as const, fmv409aOn: "2025-01-01" };
    const sell = row([sale(2027, 1, 10_000, 1_000)], 2027, "sell-first");
    const [f] = saleFactsOfMilestone(sell, input([ex, sell], lot), 2025);
    expect(f!.isoDisposition).toMatchObject({ qualifying: true, gain: 9_000, longTerm: true });
    expect(f!.isoDisposition!.amtDispositionAdjustment).toBe(0);
  });
});
