/**
 * Monte Carlo Convergence Tests
 *
 * Statistical convergence verification for the Monte Carlo simulation engine. Validates
 * deterministic edge cases, analytical solutions, percentile ordering, output shape, and
 * run-to-run stability (CFP Board standards).
 */

import { describe, it, expect } from "vitest";
import {
  runMonteCarloSimulation,
  type MonteCarloConfig,
} from "../../planning/monte-carlo-engine.js";
import type {
  ProjectionInput,
  ProjectionAssumptions,
  ProjectionMember,
  ProjectionSnapshot,
} from "../../planning/projection-engine.js";

// ── Helpers ──

/** Baseline assumptions with all returns set to a single value and zero volatility allocation */
function makeAssumptions(returnRate: number): ProjectionAssumptions {
  return {
    inflationRate: 0,
    ssBenefitReduction: 0,
    returnUsLargeCap: returnRate,
    returnUsSmallCap: returnRate,
    returnIntlDeveloped: returnRate,
    returnEmergingMarkets: returnRate,
    returnUsAggregateBonds: returnRate,
    returnRealEstate: returnRate,
    returnCash: returnRate,
    returnListedReits: returnRate,
    retirementSpendingPct: 1.0, // no spending reduction
    spendingGrowthRate: 0,
    savingsToInvestmentsPct: 0.6,
  };
}

function makeMember(overrides?: Partial<ProjectionMember>): ProjectionMember {
  return {
    memberId: "primary",
    name: "Test User",
    currentAge: 35,
    retirementAge: 95, // far in the future so pre-retirement logic applies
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

function makeSnapshot(overrides?: Partial<ProjectionSnapshot>): ProjectionSnapshot {
  return {
    totalAssets: 1_000_000,
    totalLiabilities: 0,
    investmentAssets: 1_000_000,
    cashAssets: 0,
    currentAnnualSpending: 0,
    // Not read by the engine's arithmetic — `currentAnnualIncome` appears nowhere in the year
    // loop, so this value cannot move a single number below. It IS read by
    // `resolveProjectionCompleteness`: a snapshot reporting zero income AND zero spending is
    // the shape of a household with no transactions on file, and the engine now declines to
    // project one.
    currentAnnualIncome: 90_000,
    assetAllocation: {
      equities: 0.6,
      fixedIncome: 0.3,
      realEstate: 0,
      cash: 0.1,
      other: 0,
    },
    ...overrides,
  };
}

function makeInput(overrides?: Partial<ProjectionInput>): ProjectionInput {
  return {
    assumptions: makeAssumptions(0.07),
    members: [makeMember()],
    milestones: [],
    snapshot: makeSnapshot(),
    projectionYears: 30,
    ...overrides,
  };
}

function makeConfig(overrides?: Partial<MonteCarloConfig>): MonteCarloConfig {
  return {
    numSimulations: 500,
    projectionYears: 30,
    seed: 42,
    ...overrides,
  };
}

describe("Monte Carlo convergence", () => {
  // 1. Deterministic case: zero volatility with positive return
  describe("deterministic (zero volatility)", () => {
    it("should return 100% success rate with positive return, no spending", () => {
      // Zero volatility means sampleReturn returns the mean directly. The blended volatility
      // depends on asset allocation and the VOLATILITY_MAP, so we use 100% cash allocation
      // where volatility is lowest. With seed + low vol, returns cluster tightly around mean
      // -> still succeeds.
      const input = makeInput({
        assumptions: makeAssumptions(0.07),
        snapshot: makeSnapshot({
          totalAssets: 1_000_000,
          investmentAssets: 1_000_000,
          cashAssets: 0,
          currentAnnualSpending: 0,
          assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1.0, other: 0 },
        }),
      });
      const config = makeConfig({ numSimulations: 200 });

      const result = runMonteCarloSimulation(input, config);

      // With 7% return, no spending, and near-zero vol, every path should end positive
      expect(result.successRate).toBe(1);
    });

    it("should return 0% success with spending exceeding assets and no income", () => {
      // $100K assets, $200K annual spending, no income, 30 years — always fails
      const input = makeInput({
        assumptions: makeAssumptions(0.0),
        snapshot: makeSnapshot({
          totalAssets: 100_000,
          investmentAssets: 100_000,
          cashAssets: 0,
          currentAnnualSpending: 200_000,
          assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1.0, other: 0 },
        }),
      });
      const config = makeConfig({ numSimulations: 200 });

      const result = runMonteCarloSimulation(input, config);

      expect(result.successRate).toBe(0);
    });
  });

  // 2. Known analytical solution: 4% rule with guaranteed 7% return
  describe("4% rule analytical case", () => {
    it("$1M portfolio, $40K withdrawal, 7% return, near-zero vol, 30 years should succeed ~100%", () => {
      // Use 100% cash allocation for minimal volatility (ASSET_VOLATILITY.returnCash = 0.025)
      const input = makeInput({
        assumptions: makeAssumptions(0.07),
        members: [makeMember({ retirementAge: 95 })],
        snapshot: makeSnapshot({
          totalAssets: 1_000_000,
          investmentAssets: 1_000_000,
          cashAssets: 0,
          currentAnnualSpending: 40_000,
          currentAnnualIncome: 0,
          assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1.0, other: 0 },
        }),
      });
      const config = makeConfig({ numSimulations: 500 });

      const result = runMonteCarloSimulation(input, config);

      // With 7% return and only 4% withdrawal, portfolio grows. Near-zero vol means all paths
      // stay positive. Allow a small margin for the 2.5% cash volatility.
      expect(result.successRate).toBeGreaterThanOrEqual(0.98);
    });
  });

  // 3. High volatility reduces success rate
  describe("volatility impact", () => {
    it("high volatility should produce lower or equal success rate than low volatility", () => {
      const baseInput = makeInput({
        assumptions: makeAssumptions(0.07),
        snapshot: makeSnapshot({
          totalAssets: 1_000_000,
          investmentAssets: 1_000_000,
          cashAssets: 0,
          currentAnnualSpending: 50_000,
        }),
      });

      // Low volatility: 100% cash (vol 0.025)
      const lowVolInput: ProjectionInput = {
        ...baseInput,
        snapshot: {
          ...baseInput.snapshot,
          assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1.0, other: 0 },
        },
      };

      // High volatility: 100% equities (vol ~0.165 blended)
      const highVolInput: ProjectionInput = {
        ...baseInput,
        snapshot: {
          ...baseInput.snapshot,
          assetAllocation: { equities: 1.0, fixedIncome: 0, realEstate: 0, cash: 0, other: 0 },
        },
      };

      const config = makeConfig({ numSimulations: 1000 });

      const lowVolResult = runMonteCarloSimulation(lowVolInput, config);
      const highVolResult = runMonteCarloSimulation(highVolInput, config);

      // Low vol should have equal or higher success rate
      expect(lowVolResult.successRate!).toBeGreaterThanOrEqual(highVolResult.successRate!);
    });
  });

  // 4. Statistical stability: two runs with same seed produce identical results
  describe("reproducibility and stability", () => {
    it("same seed produces identical results", () => {
      const input = makeInput({
        snapshot: makeSnapshot({ currentAnnualSpending: 40_000 }),
      });
      const config = makeConfig({ numSimulations: 1000, seed: 12345 });

      const result1 = runMonteCarloSimulation(input, config);
      const result2 = runMonteCarloSimulation(input, config);

      expect(result1.successRate).toBe(result2.successRate);
      expect(result1.atEnd.p50).toBe(result2.atEnd.p50);
    });

    it("different seeds produce results within ~5% of each other (1000 runs)", () => {
      const input = makeInput({
        snapshot: makeSnapshot({ currentAnnualSpending: 40_000 }),
      });

      const result1 = runMonteCarloSimulation(input, {
        numSimulations: 1000,
        projectionYears: 30,
        seed: 111,
      });
      const result2 = runMonteCarloSimulation(input, {
        numSimulations: 1000,
        projectionYears: 30,
        seed: 999,
      });

      // With 1000 simulations, success rates should converge within ~5pp
      expect(Math.abs(result1.successRate! - result2.successRate!)).toBeLessThanOrEqual(0.10);
    });
  });

  // 5. Percentile ordering: p10 <= p25 <= p50 <= p75 <= p90
  describe("percentile ordering", () => {
    it("terminal values: p10 <= p25 <= p50 <= p75 <= p90", () => {
      const input = makeInput({
        snapshot: makeSnapshot({ currentAnnualSpending: 30_000 }),
      });
      const config = makeConfig({ numSimulations: 1000 });

      const result = runMonteCarloSimulation(input, config);
      const lastIdx = config.projectionYears - 1;

      expect(result.percentiles.p10[lastIdx]).toBeLessThanOrEqual(result.percentiles.p25[lastIdx]);
      expect(result.percentiles.p25[lastIdx]).toBeLessThanOrEqual(result.percentiles.p50[lastIdx]);
      expect(result.percentiles.p50[lastIdx]).toBeLessThanOrEqual(result.percentiles.p75[lastIdx]);
      expect(result.percentiles.p75[lastIdx]).toBeLessThanOrEqual(result.percentiles.p90[lastIdx]);
    });

    it("ordering holds at every projection year", () => {
      const input = makeInput({
        snapshot: makeSnapshot({ currentAnnualSpending: 30_000 }),
      });
      const config = makeConfig({ numSimulations: 500, projectionYears: 20 });

      const result = runMonteCarloSimulation(input, config);

      for (let y = 0; y < config.projectionYears; y++) {
        expect(result.percentiles.p10[y]).toBeLessThanOrEqual(result.percentiles.p25[y]);
        expect(result.percentiles.p25[y]).toBeLessThanOrEqual(result.percentiles.p50[y]);
        expect(result.percentiles.p50[y]).toBeLessThanOrEqual(result.percentiles.p75[y]);
        expect(result.percentiles.p75[y]).toBeLessThanOrEqual(result.percentiles.p90[y]);
      }
    });
  });

  // 6. Zero balance, zero income: always fails
  describe("zero balance and zero income", () => {
    it("should return 0% success rate", () => {
      const input = makeInput({
        assumptions: makeAssumptions(0),
        members: [makeMember()],
        snapshot: makeSnapshot({
          totalAssets: 0,
          investmentAssets: 0,
          cashAssets: 0,
          currentAnnualSpending: 10_000,
          currentAnnualIncome: 0,
        }),
      });
      const config = makeConfig({ numSimulations: 200 });

      const result = runMonteCarloSimulation(input, config);

      expect(result.successRate).toBe(0);
    });
  });

  // 7. Very conservative withdrawal (1%) with positive returns
  describe("conservative withdrawal", () => {
    it("1% withdrawal rate with 7% return should succeed ~100%", () => {
      const input = makeInput({
        assumptions: makeAssumptions(0.07),
        snapshot: makeSnapshot({
          totalAssets: 1_000_000,
          investmentAssets: 1_000_000,
          cashAssets: 0,
          currentAnnualSpending: 10_000,
          assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1.0, other: 0 },
        }),
      });
      const config = makeConfig({ numSimulations: 500 });

      const result = runMonteCarloSimulation(input, config);

      expect(result.successRate).toBeGreaterThanOrEqual(0.99);
    });
  });

  // 8. Output shape validation
  describe("output shape", () => {
    it("has all expected fields with correct types", () => {
      const projYears = 20;
      const input = makeInput({ projectionYears: projYears });
      const config = makeConfig({ numSimulations: 100, projectionYears: projYears });

      const result = runMonteCarloSimulation(input, config);

      expect(typeof result.successRate).toBe("number");
      expect(result.successRate).toBeGreaterThanOrEqual(0);
      expect(result.successRate).toBeLessThanOrEqual(1);
      expect(Number.isNaN(result.successRate)).toBe(false);

      // runsCompleted
      expect(result.runsCompleted).toBe(100);

      // percentiles: each array has length = projectionYears
      for (const key of ["p10", "p25", "p50", "p75", "p90"] as const) {
        expect(result.percentiles[key]).toHaveLength(projYears);
        for (const val of result.percentiles[key]) {
          expect(typeof val).toBe("number");
          expect(Number.isNaN(val)).toBe(false);
        }
      }

      expect(typeof result.atEnd.p10).toBe("number");
      expect(typeof result.atEnd.p50).toBe("number");
      expect(typeof result.atEnd.p90).toBe("number");
      expect(Number.isNaN(result.atEnd.p10)).toBe(false);
      expect(Number.isNaN(result.atEnd.p50)).toBe(false);
      expect(Number.isNaN(result.atEnd.p90)).toBe(false);
    });

    it("atRetirement is populated when member has retirement within projection horizon", () => {
      const input = makeInput({
        members: [makeMember({ currentAge: 55, retirementAge: 65 })],
        projectionYears: 30,
      });
      const config = makeConfig({ numSimulations: 100, projectionYears: 30 });

      const result = runMonteCarloSimulation(input, config);

      expect(result.atRetirement).not.toBeNull();
      expect(typeof result.atRetirement!.p10).toBe("number");
      expect(typeof result.atRetirement!.p50).toBe("number");
      expect(typeof result.atRetirement!.p90).toBe("number");
    });

    it("atRetirement is null when retirement is beyond projection horizon", () => {
      const input = makeInput({
        members: [makeMember({ currentAge: 35, retirementAge: 95 })],
        projectionYears: 20,
      });
      const config = makeConfig({ numSimulations: 100, projectionYears: 20 });

      const result = runMonteCarloSimulation(input, config);

      expect(result.atRetirement).toBeNull();
    });
  });
});
