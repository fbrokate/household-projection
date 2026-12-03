import { describe, it, expect } from "vitest";
import type { CostLine } from "../../planning/cost-lines.js";
import type { ProjectionInput, ProjectionMember, ProjectionMilestone } from "../../planning/projection-engine.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { saleFactsOfMilestone, saleNotComputedOf, section1202PlanGainsOf } from "../../planning/sale-facts.js";
import { SALE_SAID } from "../../tax/section-1202.js";
import { LOSS_SAID } from "../../tax/capital-loss.js";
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

/**
 * The previewed row's lines said; `lots` one lot or several; `earlier` rows the plan already
 * holds.
 */
function said(lines: CostLine[], lots: EngineEquityLot | readonly EngineEquityLot[], earlier: readonly CostLine[][] = []): string[] {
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
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "TX"),
    equityLots: Object.fromEntries(lotList.map((l) => [l.id, l])),
  } as ProjectionInput;
  return saleNotComputedOf(saleFactsOfMilestone(ms, input, YEAR), input.equityLots, section1202PlanGainsOf(input, YEAR));
}

const SALE = [line("CLOSING_CASH", 500_000, 2026, 6)];
const TENDER = [line("TENDER", 500_000, 2026, 6, { sharesSold: 1_000 })];

describe("row by row", () => {
  it("the unconditional list is gone: a tender of a QSBS-NO bought lot says none of the eleven", () => {
    expect(said(TENDER, lotOf())).toEqual([]);
  });
  it("1 §1045 — a lot whose QSBS answer is not NO (YES, not sure, none) | NO → absent", () => {
    for (const q of ["YES", "NOT_SURE", null] as const) expect(said(SALE, lotOf({ qsbsAnswer: q }))).toContain(SALE_SAID.notComputedSection1045);
    expect(said(SALE, lotOf())).not.toContain(SALE_SAID.notComputedSection1045);
  });
  it("2 §280G — a sale at a deal (a closing) | a tender (the company buys) → absent", () => {
    expect(said(SALE, lotOf())).toEqual([SALE_SAID.notComputed280G]);
    expect(said(TENDER, lotOf())).not.toContain(SALE_SAID.notComputed280G);
  });
  it("3 ESPP and 6 §1202(h)(4) — never on the sale list", () => {
    for (const lot of [lotOf(), lotOf({ kind: "RSU" }), lotOf({ qsbsAnswer: "YES" })]) {
      expect(said(SALE, lot)).not.toContain(SALE_SAID.notComputedEspp);
      expect(said(SALE, lot)).not.toContain(SALE_SAID.notComputed1202h4);
    }
  });
  it("4 imputed interest — a payment more than 12 months after the closing | 12 months exactly → absent", () => {
    const at = (year: number, month: number) => said([line("CLOSING_CASH", 400_000, 2026, 6), line("ESCROW", 100_000, year, month)], lotOf());
    expect(at(2027, 7)).toContain(SALE_SAID.notComputedImputedInterest);
    expect(at(2027, 6)).not.toContain(SALE_SAID.notComputedImputedInterest);
  });
  it("5 §453A — more than $5,000,000 deferred | $5,000,000 exactly → absent (the boundary)", () => {
    const deferred = (amount: number) => said([line("CLOSING_CASH", 1_000_000, 2026, 6), line("ESCROW", amount, 2027, 6)], lotOf());
    expect(deferred(5_000_001)).toContain(SALE_SAID.notComputed453A);
    expect(deferred(5_000_000)).not.toContain(SALE_SAID.notComputed453A);
  });
  it("7 gifting / trusts — a QSBS sale whose gain exceeds the §1202 cap | under the cap → absent", () => {
    const qsbs = lotOf({ qsbsAnswer: "YES", acquiredOn: "2018-01-01", costBasisTotal: 100_000 });
    expect(said([line("CLOSING_CASH", 20_000_000, 2026, 6)], qsbs)).toContain(SALE_SAID.notComputedGifting);
    expect(said([line("CLOSING_CASH", 2_000_000, 2026, 6)], qsbs)).not.toContain(SALE_SAID.notComputedGifting);

    expect(said([line("CLOSING_CASH", 20_000_000, 2026, 6)], { ...qsbs, qsbsAnswer: "NOT_SURE" })).toContain(SALE_SAID.notComputedGifting);
    expect(said([line("CLOSING_CASH", 2_000_000, 2026, 6)], { ...qsbs, qsbsAnswer: "NOT_SURE" })).not.toContain(SALE_SAID.notComputedGifting);
  });
  it("7 — the year's one cap: the same 10,000 shares as TWO lines of 6,500,000 (Σ gain 12.9M over the 10M cap) say it too", () => {
    const qsbs = lotOf({ qsbsAnswer: "YES", acquiredOn: "2018-01-01", costBasisTotal: 100_000 });
    const half = (m: number) => line("CLOSING_CASH", 6_500_000, 2026, m, { sharesSold: 5_000 });
    expect(said([half(6), half(7)], qsbs)).toContain(SALE_SAID.notComputedGifting);
    expect(said([line("CLOSING_CASH", 4_500_000, 2026, 6, { sharesSold: 5_000 }), line("CLOSING_CASH", 4_500_000, 2026, 7, { sharesSold: 5_000 })], qsbs)).not.toContain(
      SALE_SAID.notComputedGifting,
    );
  });
  it("7 — the 10 × basis prong: basis 2,000,000 → room 20M; a gain of 15M is under it → absent (red: the dollar cap alone)", () => {
    const big = lotOf({ qsbsAnswer: "YES", acquiredOn: "2018-01-01", costBasisTotal: 2_000_000 });
    expect(said([line("CLOSING_CASH", 17_000_000, 2026, 6)], big)).not.toContain(SALE_SAID.notComputedGifting);
    expect(said([line("CLOSING_CASH", 23_000_000, 2026, 6)], big)).toContain(SALE_SAID.notComputedGifting);
  });
  it("7 (F7b) — the cap is LIFETIME: 6,500,000 in 2026 then 6,500,000 in 2027 → 2027's room max(10M − 6.45M, 500,000) = 3.55M < 6.45M → said (red: the per-year sum)", () => {
    const qsbs = lotOf({ qsbsAnswer: "YES", acquiredOn: "2018-01-01", costBasisTotal: 100_000 });
    const sold = (amount: number, year: number) => line("CLOSING_CASH", amount, year, 6, { sharesSold: 5_000 });
    expect(said([sold(6_500_000, 2026), sold(6_500_000, 2027)], qsbs)).toContain(SALE_SAID.notComputedGifting);
    // Control: 4.45M + 4.45M = 8.9M, inside the lifetime 10M → absent.
    expect(said([sold(4_500_000, 2026), sold(4_500_000, 2027)], qsbs)).not.toContain(SALE_SAID.notComputedGifting);
  });
  it("7 (F7b) — the carry crosses ROWS: an earlier row's 2026 sale fills the cap the previewed row's 2027 sale meets → said (red: the row's facts alone)", () => {
    const qsbs = lotOf({ qsbsAnswer: "YES", acquiredOn: "2018-01-01", costBasisTotal: 100_000 });
    const sold = (amount: number, year: number) => line("CLOSING_CASH", amount, year, 6, { sharesSold: 5_000 });
    expect(said([sold(6_500_000, 2027)], qsbs, [[sold(6_500_000, 2026)]])).toContain(SALE_SAID.notComputedGifting);
    expect(said([sold(6_500_000, 2027)], qsbs)).not.toContain(SALE_SAID.notComputedGifting);
  });
  it("7 (F7b) — an exchange's boot fills the cap too: a 2026 tax-free exchange with 6,500,000 cash, then a 2027 sale → said (red: sales alone)", () => {
    const qsbs = lotOf({ qsbsAnswer: "YES", acquiredOn: "2018-01-01", costBasisTotal: 100_000 });
    const exchange = [
      line("CLOSING_CASH", 6_500_000, 2026, 6, { sharesSold: 5_000 }),
      line("BUYER_STOCK", 1_000_000, 2026, 6, { sharesSold: 5_000, reorgAnswer: "YES" }),
    ];
    const sale = [line("CLOSING_CASH", 6_500_000, 2027, 6, { sharesSold: 5_000 })];
    expect(said(sale, qsbs, [exchange])).toContain(SALE_SAID.notComputedGifting);
  });
  it("7 — TWO lots, one cap: 6.45M + 6.45M over 10M → said (red: keyed by lot)", () => {
    const a = lotOf({ id: "a", qsbsAnswer: "YES", acquiredOn: "2018-01-01", shares: 5_000, costBasisTotal: 50_000 });
    const b = lotOf({ id: "b", qsbsAnswer: "YES", acquiredOn: "2018-01-01", shares: 5_000, costBasisTotal: 50_000 });
    const sold = (lot: string, amount: number) => line("CLOSING_CASH", amount, 2026, 6, { equityLotId: lot });
    expect(said([sold("a", 6_500_000), sold("b", 6_500_000)], [a, b])).toContain(SALE_SAID.notComputedGifting);
    expect(said([sold("a", 6_500_000), sold("b", 6_500_000)], [a, { ...b, issuerName: "Other Co" }])).toContain(SALE_SAID.notComputedGifting);
    expect(said([sold("a", 4_500_000), sold("b", 4_500_000)], [a, b])).not.toContain(SALE_SAID.notComputedGifting);
  });
  it("7 (F13a) — the row's OWN sale must take the exclusion: an earlier row binds 2026, the previewed row sells a NO lot in 2026 → absent (red: the fact's gate dropped)", () => {
    const a = lotOf({ id: "a", qsbsAnswer: "YES", acquiredOn: "2018-01-01" });
    const b = lotOf({ id: "b", acquiredOn: "2018-01-01" });
    const sold = (lot: string, amount: number, year: number) => line("CLOSING_CASH", amount, year, 6, { equityLotId: lot });
    expect(said([sold("b", 2_000_000, 2026)], [a, b], [[sold("a", 13_000_000, 2026)]])).not.toContain(SALE_SAID.notComputedGifting);
    expect(said([sold("a", 13_000_000, 2026)], [a, b])).toContain(SALE_SAID.notComputedGifting);
  });
  it("7 (F13b) — the cap must bind in the row's OWN year: 2026 is bound by an earlier row; the previewed 2027 sale fits the 10× prong (basis 500,000 → room 5M ≥ gain 1M) → absent (red: any year binding)", () => {
    const a = lotOf({ id: "a", qsbsAnswer: "YES", acquiredOn: "2018-01-01" });
    const b = lotOf({ id: "b", qsbsAnswer: "YES", acquiredOn: "2018-01-01", costBasisTotal: 500_000 });
    const sold = (lot: string, amount: number, year: number) => line("CLOSING_CASH", amount, year, 6, { equityLotId: lot });
    expect(said([sold("b", 1_500_000, 2027)], [a, b], [[sold("a", 13_000_000, 2026)]])).not.toContain(SALE_SAID.notComputedGifting);
    // Control: the same 2027 sale with a basis whose prong cannot hold it (100,000 → room 1M <
    // gain 1.4M) → said.
    expect(said([sold("b", 1_500_000, 2027)], [a, { ...b, costBasisTotal: 100_000 }], [[sold("a", 13_000_000, 2026)]])).toContain(SALE_SAID.notComputedGifting);
  });
  it("7 — a lot answered NO takes no exclusion, so it fills no cap: a NO lot's 20M sale → absent", () => {
    expect(said([line("CLOSING_CASH", 20_000_000, 2026, 6)], lotOf({ acquiredOn: "2018-01-01" }))).not.toContain(SALE_SAID.notComputedGifting);
  });
  it("8 RSU FICA timing — an RSU lot only | an ISO or bought lot → absent", () => {
    expect(said(SALE, lotOf({ kind: "RSU", costBasisTotal: 100_000 }))).toContain(SALE_SAID.notComputedRsuFicaTiming);
    expect(said(SALE, lotOf())).not.toContain(SALE_SAID.notComputedRsuFicaTiming);
  });
  it("9 Form 3921 / 3922 — an ISO lot only | an RSU lot → absent", () => {
    const iso = lotOf({ kind: "ISO", grantedOn: "2015-01-01", acquiredOn: "2016-01-01", pricePaidPerShare: 1, valueAtAcquisitionPerShare: 5, costBasisTotal: null });
    expect(said(SALE, iso)).toContain(SALE_SAID.notComputedForm3921Import);
    expect(said(SALE, lotOf({ kind: "RSU" }))).not.toContain(SALE_SAID.notComputedForm3921Import);
  });
  it("10 the AMT carryover (NEW key) — an ISO sold at an AMT loss | an ISO sold above its AMT basis → absent", () => {
    // Exercised 2016 at a $1 strike with $50 a share on file: AMT basis $51 a share (510,000).
    const iso = lotOf({ kind: "ISO", grantedOn: "2015-01-01", acquiredOn: "2016-01-01", pricePaidPerShare: 1, valueAtAcquisitionPerShare: 50, costBasisTotal: null });
    expect(said([line("CLOSING_CASH", 300_000, 2026, 6)], iso)).toContain(LOSS_SAID.amtCarryoverNotComputed);
    expect(said([line("CLOSING_CASH", 600_000, 2026, 6)], iso)).not.toContain(LOSS_SAID.amtCarryoverNotComputed);
  });
});
