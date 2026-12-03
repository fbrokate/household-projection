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
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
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

function row(lines: CostLine[], triggerYear = YEAR): ProjectionMilestone {
  return {
    name: "Exercise",
    milestoneId: `ms-${triggerYear}`,
    type: "CUSTOM",
    triggerYear,
    triggerAge: null,
    anchor: "YEAR",
    memberId: "A",
    costLines: lines,
  };
}

function input(
  milestones: ProjectionMilestone[],
  over: { lots?: Record<string, EngineEquityLot> | undefined; openingCredit?: number; years?: number; snapshot?: Partial<ProjectionInput["snapshot"]>; spending?: number } = {},
): ProjectionInput {
  const lots = "lots" in over ? over.lots : { [LOT.id]: LOT };
  const basis = statedTaxBasis(MFJ, "TX");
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
    ...(lots != null ? { equityLots: lots } : {}),
    snapshot: {
      totalAssets: 0,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 0,
      currentAnnualIncome: 0,
      currentAnnualSpending: over.spending ?? 60_000,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
      ...over.snapshot,
    },
    projectionYears: over.years ?? 5,
    taxConfig: over.openingCredit != null ? { ...basis, openingMinimumTaxCredit: over.openingCredit } : basis,
  } as ProjectionInput;
}

const run = (i: ProjectionInput) => runProjection(i, { currentYear: YEAR }).years;
const yearOf = (ys: readonly ProjectionYear[], y: number) => ys.find((r) => r.year === y)!;
/**
 * The projection's own regular tax less TMT on the frame's wages in `year` (default cpi) — the
 * relational cap.
 */
const capAt = (year: number) => {
  const r = computeAnnualTax({ ...emptyTaxableIncome(), w2Wages: 250_000 }, MFJ, "TX", year);
  return r.federalIncomeTax - r.amt.tentativeMinimumTax;
};

describe("through the projection — the exercise year (2026, absolute)", () => {
  const none = run(input([]));
  const withIt = run(input([row([exercise()])]));
  const y = yearOf(withIt, YEAR);
  const n = yearOf(none, YEAR);
  it("the year's total tax rises by the AMT, $72,386", () => {
    expect(y.totalTax - n.totalTax).toBeCloseTo(72_386, 2);
  });
  it("the cash needed is the strike plus the AMT: net worth falls by $20,000 + $72,386", () => {
    expect(n.netWorth - y.netWorth).toBeCloseTo(20_000 + 72_386, 2);
    expect(y.oneTimeCost).toBe(20_000);
  });
  it("the year publishes its preference and the credit it creates", () => {
    expect(y.isoAmt).toEqual({
      bargainElement: 300_000,
      creditAvailable: 0,
      creditUsed: 0,
      creditGenerated: expect.closeTo(72_386, 2),
      creditCarried: expect.closeTo(72_386, 2),
    });
  });
});

describe("through the projection — the credit comes back", () => {
  const withIt = run(input([row([exercise()])], { years: 14 }));
  const none = run(input([], { years: 14 }));
  it("2027: used = the projection year's regular − TMT; the tax falls by exactly that", () => {
    const y = yearOf(withIt, 2027);
    expect(y.isoAmt!.creditUsed).toBeCloseTo(capAt(2027), 2);
    expect(yearOf(none, 2027).totalTax - y.totalTax).toBeCloseTo(capAt(2027), 2);
    expect(y.isoAmt!.creditCarried).toBeCloseTo(72_386 - capAt(2027), 2);
  });
  it("the chain holds every year, and the whole $72,386 comes back over the horizon — no more", () => {
    let carried = 0;
    let used = 0;
    for (const y of withIt) {
      if (y.isoAmt == null) {
        expect(carried).toBeCloseTo(0, 6);
        continue;
      }
      expect(y.isoAmt.creditAvailable).toBeCloseTo(carried, 6);
      expect(y.isoAmt.creditCarried).toBeCloseTo(
        y.isoAmt.creditAvailable - y.isoAmt.creditUsed + y.isoAmt.creditGenerated,
        6,
      );
      carried = y.isoAmt.creditCarried;
      used += y.isoAmt.creditUsed;
    }
    expect(used).toBeCloseTo(72_386, 2);
    expect(carried).toBeCloseTo(0, 6);
  });
});

describe("the strike is nominal: an exercise in 2028 still pays $20,000", () => {
  it("a row in 2028 priced in 2026: the year's one-time cost is $20,000, not 20,000 × 1.025²", () => {
    // A 409A current for a 2028 exercise.
    const lots = { [LOT.id]: { ...LOT, fmv409aOn: "2028-01-15" } };
    const ys = run(input([row([exercise({ startsAtYear: 2028 })], 2028)], { lots }));
    expect(yearOf(ys, 2028).oneTimeCost).toBe(20_000);
    expect(yearOf(ys, 2028).isoAmt!.bargainElement).toBe(300_000);
  });
  it("CONTROL — an ordinary up-front cost on the same row is priced by the row (it grows)", () => {
    const ys = run(input([row([exercise({ startsAtYear: 2028, equityLotId: null, namesLot: false })], 2028)]));
    expect(yearOf(ys, 2028).oneTimeCost).toBeCloseTo(20_000 * 1.025 ** 2, 6);
  });
});

describe("a sale of the lot in the exercise year removes its shares from the preference", () => {
  it("sold in November 2026 (all — no sharesSold): no preference", () => {
    const y = yearOf(run(input([row([exercise()]), { ...row([sale()]), milestoneId: "ms-sale" }])), YEAR);
    expect(y.isoAmt?.bargainElement ?? 0).toBe(0);
  });
  it("a partial sale reads sharesSold: 5,000 sold → 15,000 held → 225,000", () => {
    const y = yearOf(run(input([row([exercise(), sale({ sharesSold: 5_000 })])])), YEAR);
    expect(y.isoAmt!.bargainElement).toBe(225_000);
  });
  it("CONTROL — a sale in 2027 leaves 2026's preference whole", () => {
    const y = yearOf(run(input([row([exercise()]), row([sale({ startsAtYear: 2027 })], 2027)])), YEAR);
    expect(y.isoAmt!.bargainElement).toBe(300_000);
  });
});

describe("FIN (a) — an orphaned exercise still pays its strike, and adds no preference", () => {
  const none = run(input([]));
  const orphan = run(input([row([exercise({ equityLotId: null })])]));
  it("net worth falls by exactly the $20,000 strike; the tax does not move; no isoAmt", () => {
    const y = yearOf(orphan, YEAR);
    const n = yearOf(none, YEAR);
    expect(n.netWorth - y.netWorth).toBeCloseTo(20_000, 6);
    expect(y.totalTax).toBe(n.totalTax);
    expect(y.isoAmt).toBeUndefined();
  });
  it("a lot edited to UNKNOWN after its line: the same — strike paid, tax unmoved, no preference", () => {
    const ys = run(input([row([exercise()])], { lots: { [LOT.id]: { ...LOT, kind: "UNKNOWN" } } }));
    const y = yearOf(ys, YEAR);
    const n = yearOf(none, YEAR);
    expect(n.netWorth - y.netWorth).toBeCloseTo(20_000, 6);
    expect(y.totalTax).toBe(n.totalTax);
    expect(y.isoAmt).toBeUndefined();
  });
  it("a 2026 exercise against a 409A from 2024: strike paid, no preference (the moment asks)", () => {
    const ys = run(input([row([exercise()])], { lots: { [LOT.id]: { ...LOT, fmv409aOn: "2024-12-31" } } }));
    expect(yearOf(ys, YEAR).totalTax).toBe(yearOf(none, YEAR).totalTax);
    expect(yearOf(none, YEAR).netWorth - yearOf(ys, YEAR).netWorth).toBeCloseTo(20_000, 6);
  });
  it("CONTROL — an orphaned exit INFLOW still pays nothing", () => {
    const ys = run(input([row([sale({ equityLotId: null })])]));
    expect(ys.map((y) => y.netWorth)).toEqual(none.map((y) => y.netWorth));
  });
});

describe("a year that publishes its tax more than once uses the credit once", () => {
  // A credit far above twice the cap, and a deficit the taxable pool funds with a gross-up
  // (pass 1 publishes, the draw publishes again; the probes call taxOf).
  const ys = run(
    input([], {
      lots: undefined,
      openingCredit: 200_000,
      years: 4,
      spending: 400_000,
      snapshot: {
        totalAssets: 5_000_000,
        investmentAssets: 5_000_000,
        assetAllocation: { equities: 1, fixedIncome: 0, realEstate: 0, cash: 0, other: 0 },
        taxableBasisRatio: 0.5,
      },
    }),
  );
  it("the frame draws (a gross-up ran) and the credit is used", () => {
    const y = yearOf(ys, YEAR);
    expect(y.withdrawalByPool.taxable).toBeGreaterThan(0);
    expect(y.isoAmt!.creditUsed).toBeGreaterThan(0);
  });
  it("every year: carried = available − used + generated, and the next year opens at it", () => {
    let expected = 200_000;
    for (const y of ys) {
      expect(y.isoAmt!.creditAvailable).toBeCloseTo(expected, 6);
      expect(y.isoAmt!.creditCarried).toBeCloseTo(
        y.isoAmt!.creditAvailable - y.isoAmt!.creditUsed + y.isoAmt!.creditGenerated,
        6,
      );
      expected = y.isoAmt!.creditCarried;
    }
  });
});

describe("the opening credit — read from the tax basis", () => {
  it("$5,000 carried in: 2026 uses it all (under the cap) and the tax falls by $5,000", () => {
    const none = yearOf(run(input([], { lots: undefined })), YEAR);
    const y = yearOf(run(input([], { lots: undefined, openingCredit: 5_000 })), YEAR);
    expect(y.isoAmt).toEqual({ bargainElement: 0, creditAvailable: 5_000, creditUsed: 5_000, creditGenerated: 0, creditCarried: 0 });
    expect(none.totalTax - y.totalTax).toBeCloseTo(5_000, 6);
  });
});

describe("no lot and no credit: every year keeps its exact shape", () => {
  it("no year carries `isoAmt`, and an input with the lots but no exercise is byte-identical to one without", () => {
    const without = run(input([], { lots: undefined }));
    const withLots = run(input([]));
    expect(without.some((y) => "isoAmt" in y)).toBe(false);
    expect(withLots).toEqual(without);
  });
});
