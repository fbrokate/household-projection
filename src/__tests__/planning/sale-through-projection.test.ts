import { describe, it, expect } from "vitest";
import { linePricingFor, type CostLine } from "../../planning/cost-lines.js";
import {
  runProjection,
  saleGainsOfRow,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { saleFactsOfMilestone } from "../../planning/sale-facts.js";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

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
    ...over,
  };
}

const saleLine = (amount: number, year = YEAR, month = 6, over: Partial<CostLine> = {}): CostLine => ({
  kind: "ONE_OFF_INFLOW",
  label: "Cash at the closing",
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

function input(wages: number, milestones: ProjectionMilestone[], lots?: EngineEquityLot[]): ProjectionInput {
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
    ...(lots != null ? { equityLots: Object.fromEntries(lots.map((l) => [l.id, l])) } : {}),
  } as ProjectionInput;
}

/**
 * The sale's tax in `year`: the run with the row minus the run without it, with no draw in
 * either.
 */
function saleTax(wages: number, lines: CostLine[], lots: EngineEquityLot[] | undefined, year = YEAR): number {
  const without = runProjection(input(wages, [], lots), { currentYear: YEAR }).years.find((y) => y.year === year)!;
  const withIt = runProjection(input(wages, [row(lines)], lots), { currentYear: YEAR }).years.find((y) => y.year === year)!;
  expect(without.withdrawalByPool.total).toBe(0);
  expect(withIt.withdrawalByPool.total).toBe(0);
  return withIt.totalTax - without.totalTax;
}

/** The engine's own tax on the same income. */
function engineDelta(wages: number, sale: Partial<TaxableIncome>, year: number): number {
  const base = { ...emptyTaxableIncome(), w2Wages: wages };
  return (
    computeAnnualTax({ ...base, ...sale }, MFJ, "TX", year).totalTax - computeAnnualTax(base, MFJ, "TX", year).totalTax
  );
}

describe("The lot KATs as one lot plus one SALE line, through the projection (2026)", () => {
  it("proceeds 400,000, basis 50,000, long term: $63,900", () => {
    expect(saleTax(200_000, [saleLine(400_000)], [lotOf({ costBasisTotal: 50_000, qsbsAnswer: "NO" })])).toBeCloseTo(63_900, 6);
  });

  it("the same, short term (acquired Dec 2025): $103,828.50", () => {
    expect(
      saleTax(200_000, [saleLine(400_000)], [lotOf({ costBasisTotal: 50_000, acquiredOn: "2025-12-01" })]),
    ).toBeCloseTo(103_828.5, 6);
  });

  it("basis 450,000 above the 400,000 proceeds: the gain floors at 0; the loss counts the 50,000 loss (−660)", () => {
    expect(saleTax(200_000, [saleLine(400_000)], [lotOf({ costBasisTotal: 450_000 })])).toBeCloseTo(-660, 6);
    // The floor itself: a negative "gain" leaves federal tax unchanged in Texas but would
    // lower AGI (and a state's tax) with no §1211 limit — so read it directly.
    const [g] = saleGainsOfRow(row([saleLine(400_000)]), YEAR, YEAR, linePricingFor("WINDFALL", 0.025, YEAR), undefined, {
      "lot-1": lotOf({ costBasisTotal: 450_000 }),
    }, MFJ);
    expect(g!.gain).toBe(0);
    expect(g!.proceeds).toBe(400_000);
  });

  it("acquired 1 Mar 2019, YES: $0; NO: $63,900", () => {
    expect(saleTax(200_000, [saleLine(400_000)], [lotOf({ costBasisTotal: 50_000, qsbsAnswer: "YES" })])).toBe(0);
    expect(saleTax(200_000, [saleLine(400_000)], [lotOf({ costBasisTotal: 50_000, qsbsAnswer: "NO" })])).toBeCloseTo(63_900, 6);
  });

  it("NOT_SURE and no answer project the full-tax column ($63,900)", () => {
    for (const qsbsAnswer of ["NOT_SURE", null] as const) {
      expect(saleTax(200_000, [saleLine(400_000)], [lotOf({ costBasisTotal: 50_000, qsbsAnswer })])).toBeCloseTo(63_900, 6);
    }
  });

  it("acquired 2015, basis 500,000, proceeds 14M: YES $834,465 / NO $3,214,465 (the difference 2,380,000)", () => {
    const lot = { acquiredOn: "2015-01-01", costBasisTotal: 500_000 };
    const yes = saleTax(200_000, [saleLine(14_000_000)], [lotOf({ ...lot, qsbsAnswer: "YES" })]);
    const no = saleTax(200_000, [saleLine(14_000_000)], [lotOf({ ...lot, qsbsAnswer: "NO" })]);
    expect(yes).toBeCloseTo(834_465, 6);
    expect(no).toBeCloseTo(3_214_465, 6);
    expect(no - yes).toBeCloseTo(2_380_000, 6);
  });

  it("basis 1,500,000: the cap is 15M ≥ the 12.5M gain → YES $0", () => {
    expect(
      saleTax(200_000, [saleLine(14_000_000)], [lotOf({ acquiredOn: "2015-01-01", costBasisTotal: 1_500_000, qsbsAnswer: "YES" })]),
    ).toBe(0);
  });

  it("10,000 BOUGHT shares, no price, no basis, sold at $30: $54,500; with a $100,000 basis $35,700; the missing basis costs $18,800", () => {
    const none = saleTax(200_000, [saleLine(300_000)], [lotOf({ acquiredOn: "2023-01-01" })]);
    const stated = saleTax(200_000, [saleLine(300_000)], [lotOf({ acquiredOn: "2023-01-01", costBasisTotal: 100_000 })]);
    expect(none).toBeCloseTo(54_500, 6);
    expect(stated).toBeCloseTo(35_700, 6);
    expect(none - stated).toBeCloseTo(18_800, 6);
  });

  it("NSO, strike $2, value at exercise $30, 10,000 sold at $30: basis $300,000, gain $0, tax $0", () => {
    expect(
      saleTax(
        200_000,
        [saleLine(300_000, YEAR, 6, { sharesSold: 10_000 })],
        [lotOf({ kind: "NSO", pricePaidPerShare: 2, valueAtAcquisitionPerShare: 30, acquiredOn: "2026-01-15" })],
      ),
    ).toBe(0);
  });
});

describe("years after 2026 — relational through the projection", () => {
  const lot = lotOf({ acquiredOn: "2025-08-15", costBasisTotal: 10_000 });

  it("2029, wages 300,000, proceeds 350,000: YES = the engine's tax on 85,000 at 28% class + 255,000 excluded; NO = on 340,000 long-term", () => {
    const yes = saleTax(300_000, [saleLine(350_000, 2029, 11)], [{ ...lot, qsbsAnswer: "YES" }], 2029);
    const no = saleTax(300_000, [saleLine(350_000, 2029, 11)], [{ ...lot, qsbsAnswer: "NO" }], 2029);
    expect(yes).toBeCloseTo(engineDelta(300_000, { section1202Gain: 85_000, section1202ExcludedGain: 255_000 }, 2029), 6);
    expect(no).toBeCloseTo(engineDelta(300_000, { longTermCapitalGains: 340_000 }, 2029), 6);
    expect(no).toBeGreaterThan(yes);
  });

  it("a SALE line is nominal: the 2029 proceeds are 350,000, not grown by inflation", () => {
    const withIt = runProjection(input(300_000, [row([saleLine(350_000, 2029, 11)])], [{ ...lot, qsbsAnswer: "NO" }]), {
      currentYear: YEAR,
    }).years.find((y) => y.year === 2029)!;

    const windfall = withIt.incomeBySource.filter((e) => e.kind === "windfall" || e.kind === "sale").reduce((s, e) => s + e.amount, 0);
    expect(windfall).toBe(350_000);
  });

  it("the preview's sale facts read the row as the engine does: 2029 proceeds 350,000 and gain 340,000, not grown", () => {
    const i = input(300_000, [row([saleLine(350_000, 2029, 11)])], [{ ...lot, qsbsAnswer: "NO" }]);
    const [f] = saleFactsOfMilestone(i.milestones[0]!, i, YEAR);
    expect(f).toMatchObject({ year: 2029, proceeds: 350_000, gain: 340_000 });
  });

  it("'August 2025' month-only, sold June 2028: the 0% tier — the YES column equals the NO column", () => {
    const m = lotOf({ acquiredOn: "2025-08-01", acquiredMonthOnly: true, costBasisTotal: 10_000 });
    const yes = saleTax(300_000, [saleLine(350_000, 2028, 6)], [{ ...m, qsbsAnswer: "YES" }], 2028);
    const no = saleTax(300_000, [saleLine(350_000, 2028, 6)], [{ ...m, qsbsAnswer: "NO" }], 2028);
    expect(yes).toBeCloseTo(no, 6);
    expect(yes).toBeGreaterThan(0);
  });

  it("the cap carried: 8M excluded in 2026, so 2027's sale of 8M excludes only 2M", () => {
    const lots = [
      lotOf({ id: "lot-1", acquiredOn: "2015-01-01", costBasisTotal: 0, qsbsAnswer: "YES" }),
      lotOf({ id: "lot-2", acquiredOn: "2015-01-01", costBasisTotal: 0, qsbsAnswer: "YES" }),
    ];
    const rows = [row([saleLine(8_000_000, 2026, 6)], "ms-a"), row([saleLine(8_000_000, 2027, 6, { equityLotId: "lot-2" })], "ms-b")];
    const years = runProjection(input(200_000, rows, lots), { currentYear: YEAR }).years;
    const base = runProjection(input(200_000, [], lots), { currentYear: YEAR }).years;
    const at = (ys: typeof years, y: number) => ys.find((r) => r.year === y)!.totalTax;
    expect(at(years, 2026) - at(base, 2026)).toBe(0);
    expect(at(years, 2027) - at(base, 2027)).toBeCloseTo(
      engineDelta(200_000, { longTermCapitalGains: 6_000_000, section1202ExcludedGain: 2_000_000 }, 2027),
      6,
    );
  });
});

describe("the dates and the edges", () => {
  it("acquired 15 Jun 2025, sold 'June 2026' reads 1 Jun 2026: SHORT term ($103,828.50)", () => {
    expect(
      saleTax(200_000, [saleLine(400_000)], [lotOf({ acquiredOn: "2025-06-15", costBasisTotal: 50_000 })]),
    ).toBeCloseTo(103_828.5, 6);
  });

  it("a line naming a lot the input lacks is the whole amount short-term gain — never untaxed cash", () => {
    expect(saleTax(200_000, [saleLine(400_000)], undefined)).toBeCloseTo(engineDelta(200_000, { shortTermCapitalGains: 400_000 }, YEAR), 6);
  });

  it("a plan with lots and no SALE line is byte-identical to the plan without lots", () => {
    const years = (lots?: EngineEquityLot[]) => runProjection(input(200_000, [], lots), { currentYear: YEAR }).years;
    const { equityLots: _l, ...withLots } = input(200_000, [], [lotOf()]);
    expect(runProjection(withLots as ProjectionInput, { currentYear: YEAR }).years).toEqual(years());
    expect(years([lotOf()])).toEqual(years());
  });
});
