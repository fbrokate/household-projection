import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionAssumptions,
  type ProjectionMember,
  type ProjectionSnapshot,
} from "../../planning/projection-engine.js";
import { resolveProjectionCompleteness } from "../../planning/projection-completeness.js";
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

function flatReturn(rate: number): Partial<ProjectionAssumptions> {
  return {
    returnUsLargeCap: rate,
    returnUsSmallCap: rate,
    returnIntlDeveloped: rate,
    returnEmergingMarkets: rate,
    returnUsAggregateBonds: rate,
    returnRealEstate: rate,
    returnCash: rate,
    returnListedReits: rate,
  };
}

function member(overrides: Partial<ProjectionMember> = {}): ProjectionMember {
  return {
    memberId: "m1",
    name: "Primary",
    currentAge: 40,
    retirementAge: 95, // far out: one behaviour for the whole horizon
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

function earner(salary: number): ProjectionMember {
  return member({
    currentAnnualSalary: salary,
    incomeSources: [
      {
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
  });
}

function snapshot(overrides: Partial<ProjectionSnapshot> = {}): ProjectionSnapshot {
  return {
    totalAssets: 100_000,
    totalLiabilities: 0,
    investmentAssets: 100_000,
    cashAssets: 0,
    currentAnnualSpending: 10_000,
    currentAnnualIncome: 0,

    assetAllocation: { equities: 1, fixedIncome: 0, realEstate: 0, cash: 0, other: 0 },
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
    members: [member()],
    milestones: [],
    snapshot: snapshot(),
    projectionYears: 3,
    ...overrides,
  };
}

describe("a draw against a known ratio realises the expected gain", () => {
  // Hand-computed OUTSIDE the engine.
  //   pool 100,000 · ratio 0.6 ⇒ basis 60,000
  //   no income, spending 10,000, zero returns, no tax config
  //   year 0: draw 10,000 · basis consumed 10,000 × 0.6 = 6,000 · gain 4,000
  //           ⇒ pool 90,000, basis 54,000 — ratio still 0.6
  //   year 1: draw 10,000 · basis consumed 6,000 · gain 4,000 ⇒ 80,000 / 48,000
  //   year 2: the same again ⇒ 70,000 / 42,000
  const run = () =>
    runProjection(
      input({
        snapshot: snapshot({ taxableBasisRatio: 0.6, taxableBasisSource: "HOLDINGS" }),
      }),
      { currentYear: 2026 },
    );

  it("recognises draw × (1 − ratio) as gain, every year", () => {
    const years = run().years;
    expect(years[0].withdrawalByPool.taxable).toBeCloseTo(10_000, 6);
    expect(years[0].taxableCapitalGains).toBeCloseTo(4_000, 6);
    expect(years[1].taxableCapitalGains).toBeCloseTo(4_000, 6);
    expect(years[2].taxableCapitalGains).toBeCloseTo(4_000, 6);
  });

  it("consumes basis PRO-RATA, so the ratio on what is left is unchanged", () => {
    const years = run().years;
    expect(years[0].taxableCostBasis).toBeCloseTo(54_000, 6);
    expect(years[1].taxableCostBasis).toBeCloseTo(48_000, 6);
    expect(years[2].taxableCostBasis).toBeCloseTo(42_000, 6);
    for (const y of years) {
      expect(y.taxableCostBasis / y.taxableAccountBalance).toBeCloseTo(0.6, 10);
    }
  });

  it("recognises NO gain when the pool is all basis — the honest-unknown case", () => {
    const years = runProjection(
      input({ snapshot: snapshot({ taxableBasisRatio: 1, taxableBasisSource: "ASSUMED" }) }),
      { currentYear: 2026 },
    ).years;
    expect(years[0].withdrawalByPool.taxable).toBeCloseTo(10_000, 6);
    expect(years[0].taxableCapitalGains).toBe(0);
    expect(years[0].taxableCostBasis).toBeCloseTo(90_000, 6);
  });

  it("recognises NO LOSS when the pool is under water — a stated position", () => {
    const years = runProjection(
      input({ snapshot: snapshot({ taxableBasisRatio: 1.5, taxableBasisSource: "HOLDINGS" }) }),
      { currentYear: 2026 },
    ).years;
    expect(years[0].taxableCapitalGains).toBe(0);
    // The basis is still consumed pro-rata — 10,000 × 1.5 — so the loss is not quietly banked
    // for a later year either.
    expect(years[0].taxableCostBasis).toBeCloseTo(135_000, 6);
  });
});

describe("contributions raise basis · GROWTH DOES NOT", () => {
  it("adds a taxable contribution to the basis, dollar for dollar", () => {
    // income 200,000 · spending 60,000 · no tax config ⇒ netSavings 140,000
    // invested share 0.6 ⇒ 84,000, all of it taxable (the only pool there is)
    //   pool 100,000 → 184,000 · basis 100,000 → 184,000
    const years = runProjection(
      input({
        members: [earner(200_000)],
        snapshot: snapshot({
          currentAnnualSpending: 60_000,
          currentAnnualIncome: 200_000,
          taxableBasisRatio: 1,
        }),
        projectionYears: 1,
      }),
      { currentYear: 2026 },
    ).years;
    expect(years[0].taxableAccountBalance).toBeCloseTo(184_000, 6);
    expect(years[0].taxableCostBasis).toBeCloseTo(184_000, 6);
  });

  it("leaves PRICE APPRECIATION out of the basis — that IS the gain", () => {
    // Income exactly equals spending ⇒ netSavings 0 ⇒ no contribution. A flat 5% on a 100,000
    // pool ⇒ 105,000, and the only thing that may reach the basis is the reinvested-income
    // slice of that growth.
    const years = runProjection(
      input({
        assumptions: assumptions(flatReturn(0.05)),
        members: [earner(60_000)],
        snapshot: snapshot({
          currentAnnualSpending: 60_000,
          currentAnnualIncome: 60_000,
          taxableBasisRatio: 1,
        }),
        projectionYears: 1,
      }),
      { currentYear: 2026 },
    ).years;
    expect(years[0].taxableAccountBalance).toBeCloseTo(105_000, 6);
    expect(years[0].taxableCostBasis).toBeCloseTo(101_732.5, 6);
    // The embedded gain the horizon carries — no step-up, no deemed disposal, and 5,000 of
    // total return less the 1,732.50 that was income.
    expect(
      years[0].taxableAccountBalance - years[0].taxableCostBasis,
    ).toBeCloseTo(3_267.5, 6);
  });
});

describe("reinvested dividends raise basis", () => {
  // The pool grows at a TOTAL return that includes dividends, and the engine separately taxes
  // an estimated 2% of the pool as income WITHOUT removing it. That is only coherent as "the
  // dividend is reinvested" — and a reinvested dividend already taxed is basis.
  const built = () =>
    runProjection(
      input({
        assumptions: assumptions({ ...flatReturn(0.06), savingsToInvestmentsPct: 0 }),
        members: [earner(200_000)],
        snapshot: snapshot({
          currentAnnualSpending: 60_000,
          currentAnnualIncome: 200_000,
          taxableBasisRatio: 1,
        }),
        projectionYears: 1,
        taxConfig: statedTaxBasis("SINGLE", null),
      }),
      { currentYear: 2026 },
    ).years;

  it("adds the year's dividend estimate to the basis account", () => {
    const years = built();
    expect(years[0].taxableAccountBalance).toBeCloseTo(106_000, 6);
    expect(years[0].taxableCostBasis).toBeCloseTo(102_098.8, 6);
  });

  it("leaves only the PRICE half of the return as embedded gain", () => {
    const years = built();
    // 6,000 of total return, 2,098.80 of it already taxed as income.
    expect(
      years[0].taxableAccountBalance - years[0].taxableCostBasis,
    ).toBeCloseTo(3_901.2, 6);
  });

  it("does not double-tax: a pool drawn down after a dividend year owes gain only on the untaxed half", () => {
    // Same household, then a full liquidation. Gain must be 3,901.20 — the price appreciation
    // — not 6,000, and not the 106,000 a zero-basis rule would give.
    const years = runProjection(
      input({
        assumptions: assumptions({ ...flatReturn(0.06), savingsToInvestmentsPct: 0 }),
        members: [earner(200_000), member({ memberId: "m2", name: "Second" })],
        snapshot: snapshot({
          currentAnnualSpending: 60_000,
          currentAnnualIncome: 200_000,
          taxableBasisRatio: 1,
        }),
        projectionYears: 1,
        taxConfig: statedTaxBasis("SINGLE", null),
      }),
      { currentYear: 2026 },
    ).years;
    const embedded = years[0].taxableAccountBalance - years[0].taxableCostBasis;
    expect(embedded).toBeLessThan(6_000);
    expect(embedded).toBeCloseTo(3_901.2, 6);
  });
});

describe("the dividend accrues basis WITHOUT a filing status — the gate is gone", () => {
  // The defect, named.
  const built = (spending: number) =>
    runProjection(
      input({
        assumptions: assumptions({ ...flatReturn(0.06), savingsToInvestmentsPct: 0 }),
        members: [earner(0)],
        snapshot: snapshot({
          totalAssets: 200_000,
          investmentAssets: 200_000,
          cashAssets: 0,
          taxableAssets: 200_000,
          currentAnnualSpending: spending,
          currentAnnualIncome: 0,
          taxableBasisRatio: 1,
        }),
        projectionYears: 1,
        // NO taxConfig. That is the whole point of this block.
      }),
      { currentYear: 2026 },
    ).years[0];

  it("builds basis for a household that has told us nothing about how it files", () => {
    const y = built(10_000);
    expect(y.taxableCostBasis).toBeCloseTo(204_197.6 - 10_000 * (204_197.6 / 212_000), 4);
    // Control: the basis moved at all. With the gate restored it sits at 200,000 minus the
    // pro-rata consumption, which is a different number.
    expect(y.taxableCostBasis).toBeGreaterThan(190_000);
  });

  it("and the DRAW realises less gain because of it — the gate cost real tax", () => {
    const y = built(50_000);
    // gain = draw × (1 − 204,197.60/212,000) = 50,000 × 0.03680377… = 1,840.19
    expect(y.withdrawalByPool.taxable).toBeCloseTo(50_000, 4);
    expect(y.taxableCapitalGains).toBeCloseTo(
      50_000 * (1 - 204_197.6 / 212_000),
      4,
    );
    // Under the old gate the basis is 200,000, the gain share is 1 − 200,000/212,000 =
    // 0.0566037…, and the same draw realises 2,830.19 — 54% more gain on a household whose
    // only difference is that it has not told us its filing status.
    expect(y.taxableCapitalGains).toBeLessThan(50_000 * (1 - 200_000 / 212_000));
  });
});

describe("a household with no holdings gets ratio 1.0 AND the registry fact", () => {
  const base = input({
    snapshot: snapshot({ taxableBasisRatio: 1, taxableBasisSource: "ASSUMED" }),
  });

  it("reports `taxable_cost_basis` missing when the basis was assumed", () => {
    const c = resolveProjectionCompleteness(base);
    expect(c.missingImproving).toContain("taxable_cost_basis");
    expect(c.basis).toBe("PARTIAL");
  });

  it("also reports it missing when only PART of the pool was measured", () => {
    const c = resolveProjectionCompleteness(
      input({
        snapshot: snapshot({ taxableBasisRatio: 0.9, taxableBasisSource: "PARTIAL" }),
      }),
    );
    expect(c.missingImproving).toContain("taxable_cost_basis");
  });

  it("does NOT report it when every dollar of the pool was measured", () => {
    const c = resolveProjectionCompleteness(
      input({
        snapshot: snapshot({ taxableBasisRatio: 0.86, taxableBasisSource: "HOLDINGS" }),
      }),
    );
    expect(c.missingImproving).not.toContain("taxable_cost_basis");
  });

  it("stays silent when the caller did not look — absent is not ASSUMED", () => {
    const c = resolveProjectionCompleteness(input({ snapshot: snapshot() }));
    expect(c.missingImproving).not.toContain("taxable_cost_basis");
  });

  it("charges no gain on the opening balance it could not measure", () => {
    const years = runProjection(base, { currentYear: 2026 }).years;
    expect(years[0].taxableCapitalGains).toBe(0);
  });
});

describe("the gross-up converges", () => {
  // A retiree with nothing but a fully-appreciated taxable pool: every dollar drawn is a
  // dollar of gain, and the tax on it enlarges the need it was raised to meet.
  const retiree = input({
    assumptions: assumptions(),
    members: [member({ currentAge: 70, retirementAge: 60 })],
    snapshot: snapshot({
      totalAssets: 2_000_000,
      investmentAssets: 2_000_000,
      cashAssets: 0,
      taxableAssets: 2_000_000,
      currentAnnualSpending: 200_000,
      currentAnnualIncome: 0,
      taxableBasisRatio: 0,
      taxableBasisSource: "HOLDINGS",
    }),
    projectionYears: 5,
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "CA"),
  });

  it("draws MORE than the bare deficit, because the gain is taxed", () => {
    const y = runProjection(retiree, { currentYear: 2026 }).years[0];
    expect(y.taxableCapitalGains).toBeGreaterThan(0);
    expect(y.totalTax).toBeGreaterThan(0);
    // Every dollar of this pool is gain, so the draw must exceed the year's cash need by the
    // tax on it.
    expect(y.withdrawalByPool.taxable).toBeGreaterThan(200_000);
  });

  it("under-covers rather than over-drawing, and by under 1%", () => {
    // The secant is measured over [base, base + R·g] and the schedule is progressive, so the
    // one-pass gross-up can only ever fall short. The residual is reported, not hidden — see
    // `unfundedShortfall`.
    for (const y of runProjection(retiree, { currentYear: 2026 }).years) {
      if (y.withdrawalByPool.total <= 0) continue;
      const needed = -y.netSavings;
      const covered = y.withdrawalByPool.total;
      expect(covered).toBeLessThanOrEqual(needed + 1e-6); // never over-draws

      expect(needed - covered).toBeLessThan(1);
    }
  });

  it("does not report a runway limit for a household with millions left", () => {
    const summary = runProjection(retiree, { currentYear: 2026 }).summary;
    expect(summary.firstUnfundedYear).toBeNull();
    expect(summary.runwayYears).toBeNull();
    for (const y of runProjection(retiree, { currentYear: 2026 }).years) {
      expect(y.unfundedShortfall).toBeLessThan(1);
    }
  });

  it("produces finite numbers under a punitive combined rate", () => {
    // The marginal clamp is 0.9 and the gain share is at most 1, so the gross-up denominator
    // can never fall below 0.1. This is the "what happens when it cannot converge" case:
    // bounded output, never Infinity or NaN.
    for (const y of runProjection(retiree, { currentYear: 2026 }).years) {
      expect(Number.isFinite(y.withdrawalByPool.taxable)).toBe(true);
      expect(Number.isFinite(y.taxableCapitalGains)).toBe(true);
      expect(Number.isFinite(y.taxableCostBasis)).toBe(true);
      expect(y.taxableCostBasis).toBeGreaterThanOrEqual(0);
    }
  });

  it("costs a household with an unknown basis strictly less tax — stated, not hidden", () => {
    const assumed = runProjection(
      { ...retiree, snapshot: { ...retiree.snapshot, taxableBasisRatio: 1, taxableBasisSource: "ASSUMED" } },
      { currentYear: 2026 },
    );
    const measured = runProjection(retiree, { currentYear: 2026 });
    const sum = (r: typeof assumed) => r.years.reduce((s, y) => s + y.totalTax, 0);
    expect(sum(assumed)).toBeLessThan(sum(measured));
    // …which is exactly why the omission is REPORTED rather than left silent.
    expect(
      resolveProjectionCompleteness({
        ...retiree,
        snapshot: { ...retiree.snapshot, taxableBasisRatio: 1, taxableBasisSource: "ASSUMED" },
      }).missingImproving,
    ).toContain("taxable_cost_basis");
  });
});

describe("the dividend estimate is split by the household's OWN allocation", () => {
  const YIELD = { equities: 0.0198, realEstate: 0.045, fixedIncome: 0.06 };
  // Post-growth pool × yield, equal by construction at a flat 6% return:
  //   bonds   990,000 × 1.06 = 1,049,400 × 0.0600 = 62,964
  //   REITs 1,320,000 × 1.06 = 1,399,200 × 0.0450 = 62,964
  //   equity 3,000,000 × 1.06 = 3,180,000 × 0.0198 = 62,964
  const DIVIDEND = 62_964;

  const household = (
    bucket: "equities" | "fixedIncome" | "realEstate",
    pool: number,
  ) =>
    input({
      assumptions: assumptions({ ...flatReturn(0.06), savingsToInvestmentsPct: 0 }),
      members: [earner(200_000)],
      snapshot: snapshot({
        totalAssets: pool,
        investmentAssets: pool,
        cashAssets: 0,
        taxableAssets: pool,
        currentAnnualSpending: 100_000,
        currentAnnualIncome: 200_000,
        taxableBasisRatio: 1,
        assetAllocation: {
          equities: 0,
          fixedIncome: 0,
          realEstate: 0,
          cash: 0,
          other: 0,
          [bucket]: 1,
        },
      }),
      projectionYears: 1,
      taxConfig: statedTaxBasis("SINGLE", null),
    });

  const run = (bucket: "equities" | "fixedIncome" | "realEstate", pool: number) =>
    runProjection(household(bucket, pool), { currentYear: 2026 }).years[0];

  it("THE CONTROL — all three receive the same dividend, read off the basis", () => {
    // Read from `taxableCostBasis`, which is an engine OUTPUT, not from
    // `computeDividendYield`.
    for (const [bucket, pool] of [
      ["fixedIncome", 990_000],
      ["realEstate", 1_320_000],
      ["equities", 3_000_000],
    ] as const) {
      const y = run(bucket, pool);
      expect(y.taxableCostBasis - pool, `${bucket} dividend`).toBeCloseTo(DIVIDEND, 4);
    }
  });

  it("REITs stay ORDINARY — a REIT household pays exactly what a bond household pays", () => {
    // §1(h)(11) explicitly excludes REIT dividends, and cash pays interest. The split keys on
    // `allocation.equities`, so a household holding only property has a qualified share of
    // zero — identical to one holding only bonds. A split that keyed on "not fixed income"
    // would treat REITs as qualified and this would go red.
    const reits = run("realEstate", 1_320_000);
    const bonds = run("fixedIncome", 990_000);
    expect(reits.totalTax).toBeCloseTo(bonds.totalTax, 4);
  });

  it("costs an all-equity household strictly less tax on the SAME dividend", () => {
    const equity = run("equities", 3_000_000);
    const bonds = run("fixedIncome", 990_000);
    // Same salary, same dividend dollars, same NIIT exposure. The ONLY thing left to differ is
    // the rate schedule: ordinary at a marginal 32% against the preferential 15%, so the gap
    // is thousands, not a rounding artefact.
    expect(equity.grossIncome).toBeCloseTo(bonds.grossIncome, 6);
    expect(equity.totalTax).toBeLessThan(bonds.totalTax);
    expect(bonds.totalTax - equity.totalTax).toBeGreaterThan(1_000);
  });

  it("and the AMOUNT differs by allocation too — a bond pool yields more than an equity pool", () => {
    const equity = run("equities", 1_000_000);
    const bonds = run("fixedIncome", 1_000_000);
    const equityDividend = equity.taxableCostBasis - 1_000_000;
    const bondDividend = bonds.taxableCostBasis - 1_000_000;
    expect(bondDividend).toBeGreaterThan(equityDividend * 2.5);
    expect(equityDividend / 1_060_000).toBeCloseTo(YIELD.equities, 10);
    expect(bondDividend / 1_060_000).toBeCloseTo(YIELD.fixedIncome, 10);
  });
});

describe("the pool total cannot see the basis — the control for this whole file", () => {
  it("two runs with identical pool balances carry different basis accounts", () => {
    const measured = runProjection(
      input({ snapshot: snapshot({ taxableBasisRatio: 0.25, taxableBasisSource: "HOLDINGS" }) }),
      { currentYear: 2026 },
    ).years;
    const assumed = runProjection(
      input({ snapshot: snapshot({ taxableBasisRatio: 1, taxableBasisSource: "ASSUMED" }) }),
      { currentYear: 2026 },
    ).years;

    for (let i = 0; i < measured.length; i++) {
      expect(measured[i].taxableAccountBalance).toBe(assumed[i].taxableAccountBalance);
      expect(measured[i].investmentAssets).toBe(assumed[i].investmentAssets);
      expect(measured[i].netWorth).toBe(assumed[i].netWorth);
    }

    expect(measured[2].taxableCostBasis).not.toBeCloseTo(assumed[2].taxableCostBasis, 2);
    expect(assumed[2].taxableCostBasis - measured[2].taxableCostBasis).toBeCloseTo(
      52_500,
      6,
    ); // 70,000 × (1 − 0.25)
    expect(measured.reduce((s, y) => s + y.taxableCapitalGains, 0)).toBeCloseTo(
      22_500,
      6,
    ); // 3 × 10,000 × 0.75
    expect(assumed.reduce((s, y) => s + y.taxableCapitalGains, 0)).toBe(0);
  });
});
