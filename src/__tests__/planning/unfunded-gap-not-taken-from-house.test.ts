/**
 * A gap the pools cannot fund is reported, never taken out of the house.
 *
 * ── The defect ────────────────────────────────────────────────────────────── The year loop
 * added the WHOLE `netSavings` to `currentAssets`. On a deficit the pools then drew what they
 * held and the rest was published as `unfundedShortfall` — money that had ALREADY been
 * subtracted from the total, so the floor clamp shrank the non-investable half to fit. The
 * same dollars twice: retired's 2032 shortfall $38,922 took its condo $387,242 → $358,001, and
 * the condo reached $0 by 2041, eaten by money that never existed.
 */
import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionAssumptions,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionSnapshot,
} from "../../planning/projection-engine.js";

const INFLATION = 0.03;
const HOUSE = 300_000;
const POOL = 100_000;
const SPEND = 30_000;
const YEARS = 12;

function assumptions(): ProjectionAssumptions {
  return {
    inflationRate: INFLATION,
    ssBenefitReduction: 0,
    returnUsLargeCap: 0,
    returnUsSmallCap: 0,
    returnIntlDeveloped: 0,
    returnEmergingMarkets: 0,
    returnUsAggregateBonds: 0,
    returnRealEstate: 0,
    returnCash: 0,
    returnListedReits: 0,
    retirementSpendingPct: 1,
    spendingGrowthRate: 0,
    savingsToInvestmentsPct: 0.6,
  };
}

/** No pay, no benefit: every dollar spent comes out of a pool, or is unfunded. */
const retiree: ProjectionMember = {
  memberId: "m1",
  name: "Primary",
  currentAge: 70,
  retirementAge: 65,
  currentAnnualSalary: 0,
  salaryGrowthRate: 0,
  annualBonusEstimate: 0,
  ssBenefitMonthly: 0,
  ssClaimingAge: 70,
  salaryByYear: {},
  incomeSources: [],
};

function snapshot(threePool: boolean): ProjectionSnapshot {
  return {
    totalAssets: HOUSE + POOL,
    totalLiabilities: 0,
    investmentAssets: POOL,
    cashAssets: 0,
    currentAnnualSpending: SPEND,
    currentAnnualIncome: 0,
    assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 0, other: 0 },
    assetAllocationBasis: "HOLDINGS",
    // `taxableAssets` present → the three-pool branch; absent → the single-pool one.
    ...(threePool
      ? { taxableAssets: POOL, taxDeferredAssets: 0, taxExemptAssets: 0 }
      : {}),
    assumedTaxPoolAccountCount: 0,
  } as ProjectionSnapshot;
}

function run(threePool: boolean) {
  const input: ProjectionInput = {
    assumptions: assumptions(),
    members: [retiree],
    milestones: [],
    snapshot: snapshot(threePool),
    projectionYears: YEARS,
    taxConfig: undefined,
  };
  return runProjection(input, { currentYear: 2026 });
}

/** The spending the plan must fund in year index i — independent of the engine. */
const need = (i: number) => SPEND * Math.pow(1 + INFLATION, i);

/** Year index in which cumulative need first exceeds the pool. */
function firstShortIndex(): number {
  let spent = 0;
  for (let i = 0; i < YEARS; i++) {
    spent += need(i);
    if (spent > POOL) return i;
  }
  return -1;
}

describe.each([
  ["three-pool branch", true],
  ["single-pool branch", false],
] as const)("on the %s", (_label, threePool) => {
  const { years, summary } = run(threePool);
  const short = firstShortIndex();

  it("the house is worth $300K × 1.03ⁿ at every year-end — the gap never touches it", () => {
    expect(short).toBeGreaterThan(0);
    expect(short).toBeLessThan(YEARS - 1);
    years.forEach((y, i) => {
      const house = y.totalAssets - y.investmentAssets - y.cashAssets;
      expect(house, `year ${y.year}`).toBeCloseTo(HOUSE * Math.pow(1 + INFLATION, i + 1), 2);
    });
  });

  it("the gap is still REPORTED: Σ unfundedShortfall is what the pools could not pay", () => {
    const totalNeed = years.reduce((s, _y, i) => s + need(i), 0);
    const sigmaUnfunded = years.reduce((s, y) => s + y.unfundedShortfall, 0);
    expect(sigmaUnfunded).toBeCloseTo(totalNeed - POOL, 2);
    expect(summary.firstUnfundedYear).toBe(2026 + short);
  });

  it("net worth after the first short year is the house — not zero", () => {
    const after = years[YEARS - 1];
    expect(after.investmentAssets).toBeCloseTo(0, 2);
    expect(after.netWorth).toBeCloseTo(HOUSE * Math.pow(1 + INFLATION, YEARS), 2);
    expect(summary.endingNetWorth).toBeCloseTo(HOUSE * Math.pow(1 + INFLATION, YEARS), 2);
  });
});
