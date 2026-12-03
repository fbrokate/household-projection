import { describe, it, expect } from "vitest";
import { milestoneFromImpact } from "../../planning/cost-lines.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionAssumptions,
  type ProjectionMember,
  type ProjectionSnapshot,
} from "../../planning/projection-engine.js";
import { runMonteCarloSimulation } from "../../planning/monte-carlo-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

// ── Fixtures ────────────────────────────────────────────────────────────────

function assumptions(overrides: Partial<ProjectionAssumptions> = {}): ProjectionAssumptions {
  return {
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
    retirementSpendingPct: 1,
    spendingGrowthRate: 0,
    savingsToInvestmentsPct: 0.6,
    ...overrides,
  };
}

/** A member with NO income — every dollar spent has to come out of a pool. */
function retiree(overrides: Partial<ProjectionMember> = {}): ProjectionMember {
  return {
    memberId: "m1",
    name: "Primary",
    currentAge: 40,
    retirementAge: 95,
    currentAnnualSalary: 0,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    salaryByYear: {},
    incomeSources: [],
    ...overrides,
  };
}

/** A member earning $200,000, still working for the whole horizon. */
function earner(overrides: Partial<ProjectionMember> = {}): ProjectionMember {
  return retiree({
    currentAnnualSalary: 200_000,
    incomeSources: [
      {
        label: "Salary",
        type: "W2_SALARY",
        annualAmount: 200_000,
        growthRate: 0,
        annualBonus: 0,
        startYear: null,
        endYear: null,
        amountByYear: {},
        stopsAtRetirement: true,
      },
    ],
    ...overrides,
  });
}

/** Zero volatility, so the Monte Carlo's sampled return IS the deterministic blend. */
const ZERO_VOL_ALLOCATION = {
  equities: 0,
  fixedIncome: 0,
  realEstate: 0,
  cash: 0,
  other: 0,
} as const;

function snapshot(overrides: Partial<ProjectionSnapshot> = {}): ProjectionSnapshot {
  return {
    totalAssets: 150_000,
    totalLiabilities: 0,
    investmentAssets: 100_000,
    cashAssets: 50_000,
    currentAnnualSpending: 30_000,
    currentAnnualIncome: 0,
    assetAllocation: { ...ZERO_VOL_ALLOCATION },
    assetAllocationBasis: "HOLDINGS",
    taxableAssets: 100_000,
    taxDeferredAssets: 0,
    taxExemptAssets: 0,
    assumedTaxPoolAccountCount: 0,
    ...overrides,
  };
}

function input(overrides: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: assumptions(),
    members: [retiree()],
    milestones: [],
    snapshot: snapshot(),
    projectionYears: 10,
    taxConfig: statedTaxBasis("SINGLE", "TX"),
    ...overrides,
  };
}

/** The never-drawn half, by the identity the engine promises on every row. */
const house = (y: { totalAssets: number; investmentAssets: number; cashAssets: number }) =>
  y.totalAssets - y.investmentAssets - y.cashAssets;

// ── 1 · Cash is drawn FIRST ──

describe("cash is drawn first", () => {
  it("the taxable pool is untouched until the cash is gone", () => {
    // $50k cash · $100k taxable · $30k a year to fund, no income, no returns.
    const { years } = runProjection(input(), { currentYear: 2026 });
    const [y0, y1, y2] = years;

    // Year 1: all $30k from cash. Taxable not touched.
    expect(y0.withdrawalByPool.cash).toBe(30_000);
    expect(y0.withdrawalByPool.taxable).toBe(0);
    expect(y0.withdrawalByPool.total).toBe(30_000);
    expect(y0.cashAssets).toBe(20_000);
    expect(y0.taxableAccountBalance).toBe(100_000);
    expect(y0.investmentAssets).toBe(100_000);

    // Year 2: the last $20k of cash, then $10k from taxable.
    expect(y1.withdrawalByPool.cash).toBe(20_000);
    expect(y1.withdrawalByPool.taxable).toBeCloseTo(10_000, 6);
    expect(y1.withdrawalByPool.total).toBeCloseTo(30_000, 6);
    expect(y1.cashAssets).toBe(0);
    expect(y1.taxableAccountBalance).toBeCloseTo(90_000, 6);

    expect(y2.withdrawalByPool.cash).toBe(0);
    expect(y2.withdrawalByPool.taxable).toBeCloseTo(30_000, 6);
    expect(y2.cashAssets).toBe(0);
  });

  it("a cash draw realises no gain, creates no income and pays no tax", () => {
    const { years } = runProjection(input(), { currentYear: 2026 });
    const y0 = years[0];
    expect(y0.taxableCapitalGains).toBe(0);
    expect(y0.grossIncome).toBe(0);
    expect(y0.totalTax).toBe(0);
    expect(y0.unfundedShortfall).toBe(0);
  });

  it("does NOT keep a floor — every dollar of cash is drawable before a pool is sold", () => {
    // $30k cash against a $30k need: the pool is emptied exactly, nothing held back.
    const { years } = runProjection(
      input({ snapshot: snapshot({ cashAssets: 30_000, totalAssets: 130_000 }) }),
      { currentYear: 2026 },
    );
    expect(years[0].withdrawalByPool.cash).toBe(30_000);
    expect(years[0].cashAssets).toBe(0);
    expect(years[0].withdrawalByPool.taxable).toBe(0);
  });
});

// ── 2 · Cash grows at the CASH return ──

describe("cash grows at returnCash", () => {
  it("not inflation, not the blended portfolio return", () => {
    // Three rates that can be told apart: cash 5%, inflation 2%, equities 10%. $1M of cash,
    // nothing invested, $30k to fund → year-1 cash is exactly 1,000,000 × 1.05 − 30,000 =
    // 1,020,000. At inflation it would be 990,000; at the equity blend, 1,070,000.
    const { years } = runProjection(
      input({
        assumptions: assumptions({ returnCash: 0.05, inflationRate: 0.02, returnUsLargeCap: 0.1 }),
        taxConfig: undefined,
        snapshot: snapshot({
          cashAssets: 1_000_000,
          totalAssets: 1_000_000,
          investmentAssets: 0,
          taxableAssets: 0,
          assetAllocation: { equities: 1, fixedIncome: 0, realEstate: 0, cash: 0, other: 0 },
        }),
      }),
      { currentYear: 2026 },
    );
    expect(years[0].cashAssets).toBeCloseTo(1_020_000, 6);
    expect(years[0].totalAssets).toBeCloseTo(1_020_000, 6);
    // And it is not counted as portfolio growth.
    expect(years[0].investmentGrowth).toBe(0);
  });

  it("the interest is ORDINARY INCOME under a filing status — the yield is not principal", () => {
    // $1M of cash at 5% → $50,000 of interest, nothing else earned. The DRAW is untaxed
    // principal; the interest is not.
    const { years } = runProjection(
      input({
        assumptions: assumptions({ returnCash: 0.05 }),
        snapshot: snapshot({
          cashAssets: 1_000_000,
          totalAssets: 1_000_000,
          investmentAssets: 0,
          taxableAssets: 0,
        }),
      }),
      { currentYear: 2026 },
    );
    const y0 = years[0];
    expect(y0.grossIncome).toBe(0); // control: no salary, no SS — interest is not gross income
    expect(y0.totalTax).toBeGreaterThan(0);
    expect(y0.federalTax).toBeGreaterThan(0);
    // Sanity on magnitude: $50K of ordinary income, SINGLE, 2026 — federal tax lands well
    // inside the first two brackets after the standard deduction.
    expect(y0.federalTax).toBeGreaterThan(2_000);
    expect(y0.federalTax).toBeLessThan(8_000);
    // …and the tax is funded by the draw, so the draw is spending PLUS tax.
    expect(y0.withdrawalByPool.cash).toBeCloseTo(30_000 + y0.totalTax, 6);

    // The same household WITHOUT a filing status pays nothing — the treatment is gated, the
    // balance is not.
    const untaxed = runProjection(
      input({
        assumptions: assumptions({ returnCash: 0.05 }),
        taxConfig: undefined,
        snapshot: snapshot({
          cashAssets: 1_000_000,
          totalAssets: 1_000_000,
          investmentAssets: 0,
          taxableAssets: 0,
        }),
      }),
      { currentYear: 2026 },
    );
    expect(untaxed.years[0].totalTax).toBe(0);
  });

  it("compounds year over year on what is LEFT after the draw", () => {
    const { years } = runProjection(
      input({
        assumptions: assumptions({ returnCash: 0.05 }),
        taxConfig: undefined, // see above — the rate, not the tax
        snapshot: snapshot({
          cashAssets: 1_000_000,
          totalAssets: 1_000_000,
          investmentAssets: 0,
          taxableAssets: 0,
        }),
      }),
      { currentYear: 2026 },
    );
    let expected = 1_000_000;
    for (const y of years) {
      expected = expected * 1.05 - 30_000;
      expect(y.cashAssets, `year ${y.year}`).toBeCloseTo(expected, 4);
    }
  });
});

// ── 3 · The uninvested share of savings lands in CASH — observed as a SPLIT ──

describe("uninvested savings land in cash, not in the house", () => {
  /** $200k earned, $60k spent, no tax config → $140k saved; 60% invested. */
  const saver = () =>
    input({
      members: [earner()],
      taxConfig: undefined,
      snapshot: snapshot({
        cashAssets: 0,
        investmentAssets: 100_000,
        taxableAssets: 100_000,
        totalAssets: 400_000, // + a $300k house
        currentAnnualSpending: 60_000,
        currentAnnualIncome: 200_000,
      }),
    });

  it("the 40% is in cashAssets and the house does not move — BOTH halves, separately", () => {
    const { years } = runProjection(saver(), { currentYear: 2026 });
    const y0 = years[0];
    expect(y0.netSavings).toBeCloseTo(140_000, 6); // control: the saving is real

    // The uninvested 40% → cash.
    expect(y0.cashAssets).toBeCloseTo(56_000, 6);
    // The invested 60% → the taxable pool (the only pool this household has).
    expect(y0.taxableAccountBalance).toBeCloseTo(184_000, 6);
    // And the house is EXACTLY what it was. This is the line an identity on `totalAssets −
    // investmentAssets` could never see.
    expect(house(y0)).toBeCloseTo(300_000, 6);
    expect(y0.totalAssets).toBeCloseTo(540_000, 6);
  });

  it("accumulates: year after year, cash is the running sum of every 40%", () => {
    const { years } = runProjection(saver(), { currentYear: 2026 });
    let cash = 0;
    for (const y of years) {
      cash += 0.4 * y.netSavings;
      expect(y.cashAssets, `year ${y.year}`).toBeCloseTo(cash, 4);
      expect(house(y), `year ${y.year}: the house`).toBeCloseTo(300_000, 4);
    }
  });

  it("…and with the dial at 100% nothing lands in cash at all", () => {
    const base = saver();
    const { years } = runProjection(
      { ...base, assumptions: assumptions({ savingsToInvestmentsPct: 1 }) },
      { currentYear: 2026 },
    );
    expect(years[0].cashAssets).toBe(0);
    expect(years[0].taxableAccountBalance).toBeCloseTo(240_000, 6);
  });
});

// ── 4 · The identity: total = cash + investable + non-investable, on EVERY row ──

describe("total = cash + investable + non-investable, on every row", () => {
  it("holds through depletion and into the unfunded years", () => {
    // $5k cash · $10k invested · $200k house · $50k a year with no income. Cash lasts a
    // fraction of a year, the pool the rest of it, and from year 2 the household is unfunded.
    // Inflation is on, so the house track is non-trivial: 200,000 × 1.02^(n+1) until the
    // shortfall starts consuming it.
    const { years, summary } = runProjection(
      input({
        assumptions: assumptions({ inflationRate: 0.02 }),
        snapshot: snapshot({
          cashAssets: 5_000,
          investmentAssets: 10_000,
          taxableAssets: 10_000,
          totalAssets: 215_000,
          currentAnnualSpending: 50_000,
        }),
      }),
      { currentYear: 2026 },
    );
    expect(summary.firstUnfundedYear).toBe(2026); // control: it IS unfunded

    for (const y of years) {
      // Nothing negative, ever.
      expect(y.cashAssets, `year ${y.year}: cash`).toBeGreaterThanOrEqual(0);
      expect(y.investmentAssets, `year ${y.year}: investable`).toBeGreaterThanOrEqual(0);
      expect(house(y), `year ${y.year}: house`).toBeGreaterThanOrEqual(-1e-6);

      if (y.unfundedShortfall > 0) {
        expect(y.cashAssets, `year ${y.year}: cash with a shortfall`).toBe(0);
        expect(y.investmentAssets, `year ${y.year}: pools with a shortfall`).toBe(0);
      }
    }
    // Year 1: cash and pool both drained ($15k of $50k), the rest unfunded.
    expect(years[0].withdrawalByPool.cash).toBe(5_000);
    expect(years[0].withdrawalByPool.taxable).toBeCloseTo(10_000, 6);
    expect(years[0].unfundedShortfall).toBeCloseTo(35_000, 6);
  });

  it("a removed asset comes out of the non-invested half, never out of cash", () => {
    const { years } = runProjection(
      input({
        snapshot: snapshot({
          cashAssets: 50_000,
          investmentAssets: 0,
          taxableAssets: 0,
          totalAssets: 50_000,
          currentAnnualSpending: 1_000,
        }),
        milestones: [
          milestoneFromImpact({
            name: "Car written off",
            type: "OTHER",
            triggerYear: 2026,
            triggerAge: null,
            oneTimeCost: null,
            oneTimeWindfall: null,
            monthlyIncomeChange: null,
            monthlyExpenseChange: null,
            assetChange: -20_000,
            liabilityChange: null,
            durationMonths: null,
          }),
        ],
      }),
      { currentYear: 2026 },
    );
    const y0 = years[0];
    expect(y0.totalAssets).toBeCloseTo(49_000, 6);
    expect(y0.cashAssets).toBeCloseTo(49_000, 6);
    expect(y0.cashAssets).toBeLessThanOrEqual(y0.totalAssets);
    expect(house(y0)).toBeCloseTo(0, 6);
    expect(years[1].cashAssets).toBeCloseTo(48_000, 6);
  });

  it("the house track is exactly inflation while the household still funds itself", () => {
    // Enough cash to fund the whole horizon — no shortfall touches the house.
    const { years } = runProjection(
      input({
        assumptions: assumptions({ inflationRate: 0.02 }),
        snapshot: snapshot({
          cashAssets: 500_000,
          investmentAssets: 0,
          taxableAssets: 0,
          totalAssets: 700_000, // + a $200k house
        }),
      }),
      { currentYear: 2026 },
    );
    years.forEach((y, n) => {
      expect(y.unfundedShortfall).toBe(0);
      expect(house(y), `year ${y.year}`).toBeCloseTo(200_000 * Math.pow(1.02, n + 1), 4);
    });
  });
});

// ── 5 · The Monte Carlo inherits the cash pool — there is ONE year loop ──

describe("the Monte Carlo inherits the cash pool", () => {
  it("at zero volatility the simulated median IS the deterministic path, cash included", () => {
    // Five years, $150k of which $50k is cash, $30k a year: the deterministic path funds
    // itself to the last dollar. A twin WITHOUT the cash runs out in year 4. If the simulator
    // ran anything but `runProjection`, the cash would not reach it and both would fail.
    const withCash = input({ projectionYears: 5 });
    const withoutCash = input({
      projectionYears: 5,
      snapshot: snapshot({ cashAssets: 0, totalAssets: 100_000 }),
    });

    const det = runProjection(withCash, { currentYear: new Date().getFullYear() });
    const mc = runMonteCarloSimulation(withCash, { numSimulations: 5, projectionYears: 5, seed: 11 });
    const mcTwin = runMonteCarloSimulation(withoutCash, { numSimulations: 5, projectionYears: 5, seed: 11 });

    expect(det.summary.firstUnfundedYear).toBeNull();
    expect(mc.successRate).toBe(1);
    expect(mcTwin.successRate).toBe(0);
    det.years.forEach((y, i) => {
      expect(mc.percentiles.p50[i], `year ${i}`).toBeCloseTo(y.netWorth, 6);
    });
  });
});

// ── 6 · The single-pool path (no split, no tax config) draws cash first too ──

describe("the single-pool path", () => {
  it("draws cash before the (single) investment pool, exactly like the three-pool path", () => {
    const { years } = runProjection(
      input({
        taxConfig: undefined,
        snapshot: snapshot({
          taxableAssets: undefined,
          taxDeferredAssets: undefined,
          taxExemptAssets: undefined,
        }),
      }),
      { currentYear: 2026 },
    );
    const [y0, y1] = years;
    expect(y0.withdrawalByPool.cash).toBe(30_000);
    expect(y0.withdrawalByPool.taxable).toBe(0);
    expect(y0.withdrawalByPool.total).toBe(30_000);
    expect(y0.cashAssets).toBe(20_000);
    expect(y0.investmentAssets).toBe(100_000);
    expect(y1.withdrawalByPool.cash).toBe(20_000);
    expect(y1.withdrawalByPool.taxable).toBeCloseTo(10_000, 6);
    expect(y1.investmentAssets).toBeCloseTo(90_000, 6);
    expect(y1.cashAssets).toBe(0);
  });

  it("lands the uninvested share of savings in cash on this path too", () => {
    const { years } = runProjection(
      input({
        members: [earner()],
        taxConfig: undefined,
        snapshot: snapshot({
          cashAssets: 0,
          totalAssets: 400_000,
          currentAnnualSpending: 60_000,
          currentAnnualIncome: 200_000,
          taxableAssets: undefined,
          taxDeferredAssets: undefined,
          taxExemptAssets: undefined,
        }),
      }),
      { currentYear: 2026 },
    );
    expect(years[0].cashAssets).toBeCloseTo(56_000, 6);
    expect(years[0].investmentAssets).toBeCloseTo(184_000, 6);
    expect(house(years[0])).toBeCloseTo(300_000, 6);
  });
});

// ── 7 · A producer that cannot say is a producer that must be fixed ──

describe("cashAssets is REQUIRED", () => {
  it("throws on a non-finite cashAssets rather than emitting a curve of NaN", () => {
    const broken = input({
      snapshot: snapshot({ cashAssets: undefined as unknown as number }),
    });
    expect(() => runProjection(broken, { currentYear: 2026 })).toThrow(/cashAssets/);
  });

  it("treats an explicit 0 as a real answer — the two-pool arithmetic", () => {
    const { years } = runProjection(
      input({ snapshot: snapshot({ cashAssets: 0, totalAssets: 100_000 }) }),
      { currentYear: 2026 },
    );
    expect(years[0].cashAssets).toBe(0);
    expect(years[0].withdrawalByPool.cash).toBe(0);
    expect(years[0].withdrawalByPool.taxable).toBeCloseTo(30_000, 6);
  });
});
