import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionAssumptions,
  type ProjectionMember,
  type ProjectionSnapshot,
} from "../../planning/projection-engine.js";
import { computeBlendedReturn } from "../../planning/asset-allocation.js";
import { runMonteCarloSimulation } from "../../planning/monte-carlo-engine.js";
import { computeBlendedVolatility } from "../../planning/asset-risk.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

// ── Fixtures ────────────────────────────────────────────────────────────────

function assumptions(overrides: Partial<ProjectionAssumptions> = {}): ProjectionAssumptions {
  return {
    inflationRate: 0.025,
    ssBenefitReduction: 0,
    returnUsLargeCap: 0.052,
    returnUsSmallCap: 0.045,
    returnIntlDeveloped: 0.071,
    returnEmergingMarkets: 0.059,
    returnUsAggregateBonds: 0.041,
    returnRealEstate: 0.058,
    returnCash: 0.038,
    returnListedReits: 0.062,
    retirementSpendingPct: 0.8,
    spendingGrowthRate: 0.005,
    savingsToInvestmentsPct: 0.6,
    ...overrides,
  };
}

function member(overrides: Partial<ProjectionMember> = {}): ProjectionMember {
  return {
    memberId: "primary",
    name: "Primary",
    currentAge: 60,
    retirementAge: 65,
    currentAnnualSalary: 0,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 2_400,
    ssClaimingAge: 67,
    salaryByYear: {},
    incomeSources: [
      {
        label: "Salary",
        type: "W2_SALARY",
        annualAmount: 140_000,
        growthRate: 0.03,
        annualBonus: 0,
        startYear: null,
        endYear: null,
        amountByYear: {},
        stopsAtRetirement: true,
      },
    ],
    ...overrides,
  };
}

function snapshot(overrides: Partial<ProjectionSnapshot> = {}): ProjectionSnapshot {
  return {
    totalAssets: 2_400_000,
    totalLiabilities: 300_000,
    investmentAssets: 1_600_000,
    cashAssets: 0,
    currentAnnualSpending: 96_000,
    currentAnnualIncome: 140_000,
    assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    taxableAssets: 600_000,
    taxDeferredAssets: 800_000,
    taxExemptAssets: 200_000,
    debts: [
      {
        label: "Mortgage",
        balance: 300_000,
        annualRateRatio: 0.065,
        monthlyPayment: 2_100,
      },
    ],
    ...overrides,
  };
}

function input(overrides: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: assumptions(),
    members: [member()],
    milestones: [],
    snapshot: snapshot(),
    projectionYears: 30,
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "NC"),
    ...overrides,
  };
}

/**
 * A zero-volatility allocation. `computeBlendedVolatility` must return 0 for it, because
 * `sampleReturn` short-circuits to the mean only when `vol <= 0` — if the volatility were
 * merely small the paths would differ and this whole file would be measuring nothing.
 */
const ZERO_VOL_ALLOCATION = {
  equities: 0,
  fixedIncome: 0,
  realEstate: 0,
  cash: 0,
  other: 0,
} as const;

/**
 * Zero volatility AND well enough capitalised to fund itself at a 0% blended return, so the
 * whole 30-year path is a real curve rather than a floor.
 */
function solventZeroVolInput(overrides: Partial<ProjectionSnapshot> = {}): ProjectionInput {
  return input({
    snapshot: snapshot({
      assetAllocation: { ...ZERO_VOL_ALLOCATION },
      totalAssets: 8_000_000,
      investmentAssets: 7_000_000,
      taxableAssets: 3_000_000,
      taxDeferredAssets: 3_000_000,
      taxExemptAssets: 1_000_000,
      ...overrides,
    }),
  });
}

// ── The gate ────────────────────────────────────────────────────────────────

describe("zero-volatility Monte Carlo ≡ the deterministic projection", () => {
  it("control: the fixture's allocation really does have zero volatility", () => {
    expect(computeBlendedVolatility(ZERO_VOL_ALLOCATION)).toBe(0);
    // …and the fixture used by the rest of the file does NOT, so the engine is genuinely being
    // asked for a stochastic run everywhere else.
    expect(computeBlendedVolatility(snapshot().assetAllocation)).toBeGreaterThan(0);
  });

  it("reproduces the deterministic net-worth path exactly, every percentile", () => {
    // THE ASSERTION. With zero volatility every sampled path is the blended mean, so all 1,000
    // runs are the same run — and that run must be the one `runProjection` produces. p10 ≡ p50
    // ≡ p90 ≡ the line.
    const base = solventZeroVolInput();
    const deterministic = runProjection(base);
    const mc = runMonteCarloSimulation(base, {
      numSimulations: 25,
      projectionYears: base.projectionYears,
      seed: 4242,
    });

    expect(deterministic.years).toHaveLength(base.projectionYears);
    for (let y = 0; y < base.projectionYears; y++) {
      const nw = deterministic.years[y].netWorth;
      expect(mc.percentiles.p10[y], `year index ${y} p10`).toBeCloseTo(nw, 6);
      expect(mc.percentiles.p50[y], `year index ${y} p50`).toBeCloseTo(nw, 6);
      expect(mc.percentiles.p90[y], `year index ${y} p90`).toBeCloseTo(nw, 6);
    }
    expect(mc.atEnd.p50).toBeCloseTo(deterministic.summary.endingNetWorth!, 6);
  });

  it("agrees about whether the household funded itself — success is one question", () => {
    const base = input({
      snapshot: snapshot({
        assetAllocation: { ...ZERO_VOL_ALLOCATION },
        currentAnnualSpending: 460_000, // spends far past what the plan supports
      }),
    });
    const deterministic = runProjection(base);
    const mc = runMonteCarloSimulation(base, {
      numSimulations: 20,
      projectionYears: base.projectionYears,
      seed: 7,
    });

    const deterministicFunded = deterministic.years.every((y) => y.unfundedShortfall === 0);
    expect(deterministicFunded).toBe(false); // control: this household DOES fail
    expect(mc.successRate).toBe(0);

    const solvent = solventZeroVolInput();
    expect(runProjection(solvent).years.every((y) => y.unfundedShortfall === 0)).toBe(true);
    expect(
      runMonteCarloSimulation(solvent, {
        numSimulations: 20,
        projectionYears: solvent.projectionYears,
        seed: 7,
      }).successRate,
    ).toBe(1);
  });

  it("carries the debt ledger into the band — the copy had none", () => {
    const withDebt = solventZeroVolInput();
    const withoutDebt = solventZeroVolInput({ debts: [] });
    const cfg = { numSimulations: 5, projectionYears: 30, seed: 1 };
    const a = runMonteCarloSimulation(withDebt, cfg);
    const b = runMonteCarloSimulation(withoutDebt, cfg);
    expect(a.atEnd.p50).not.toBeCloseTo(b.atEnd.p50, 0);
    // And each still matches its own deterministic run.
    expect(a.atEnd.p50).toBeCloseTo(runProjection(withDebt).summary.endingNetWorth!, 6);
    expect(b.atEnd.p50).toBeCloseTo(runProjection(withoutDebt).summary.endingNetWorth!, 6);
  });

  it("grows the house in the band — the copy did not", () => {
    const base = solventZeroVolInput();
    const flatPrices: ProjectionInput = {
      ...solventZeroVolInput(),
      assumptions: assumptions({ inflationRate: 0 }),
    };
    const cfg = { numSimulations: 5, projectionYears: 30, seed: 3 };
    expect(runMonteCarloSimulation(base, cfg).atEnd.p50).not.toBeCloseTo(
      runMonteCarloSimulation(flatPrices, cfg).atEnd.p50,
      0,
    );
  });

  it("uses the sampled sequence, not the blend, when volatility is real", () => {
    // Control in the other direction: the parameterisation is genuinely wired through. A run
    // with real volatility must NOT equal the deterministic one.
    const base = input();
    const mc = runMonteCarloSimulation(base, {
      numSimulations: 200,
      projectionYears: base.projectionYears,
      seed: 99,
    });
    expect(mc.atEnd.p10).toBeLessThan(mc.atEnd.p90);
    expect(computeBlendedReturn(base.assumptions, base.snapshot.assetAllocation)).toBeGreaterThan(0);
  });
});
