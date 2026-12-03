import { runProjection, type ProjectionInput, type ProjectionYear } from "../../../planning/projection-engine.js";
import { monteCarloSeedForHousehold, runMonteCarloSimulation } from "../../../planning/monte-carlo-engine.js";

export const SOLVER_FIGURE_PERSONAS = [
  "dual-earner",
  "tight-budget",
  "retired",
  "underwater",
] as const;

export const SOLVER_NOW = "2026-09-14T12:00:00Z";
export const SOLVER_MC_SIMULATIONS = 1000;

/** The money fields a year row carries that the solver can reach. */
export const SOLVER_YEAR_FIELDS = [
  "grossIncome",
  "totalExpenses",
  "netSavings",
  "netWorth",
  "totalAssets",
  "cashAssets",
  "totalTax",
  "federalTax",
  "stateTax",
  "ficaTax",
  "electiveDeferral",
  "taxableAccountBalance",
  "taxableCostBasis",
  "taxDeferredAccountBalance",
  "taxExemptAccountBalance",
  "unfundedShortfall",
] as const satisfies readonly (keyof ProjectionYear)[];

export interface FrozenHousehold {
  readonly profile: string;
  readonly householdId: string;
  readonly input: ProjectionInput;
}

export interface HouseholdFigures {
  readonly years: Record<string, number>[];
  readonly successRate: number | null;
  readonly p10End: number | null;
  readonly p50End: number | null;
  readonly p90End: number | null;
  /**
   * Every Monte Carlo percentile path, every year — the band the Projections chart draws. The
   * end points alone did not catch a solver that moved 146 paths in the middle of the horizon.
   */
  readonly band: Readonly<Record<"p10" | "p25" | "p50" | "p75" | "p90", readonly number[]>>;
}

export function measureSolverFigures(p: FrozenHousehold): HouseholdFigures {
  const currentYear = new Date(SOLVER_NOW).getUTCFullYear();
  const det = runProjection(p.input, { currentYear });
  const mc = runMonteCarloSimulation(p.input, {
    numSimulations: SOLVER_MC_SIMULATIONS,
    projectionYears: p.input.projectionYears,
    seed: monteCarloSeedForHousehold(p.householdId),

    currentYear: new Date(SOLVER_NOW).getUTCFullYear(),
  });
  return {
    years: det.years.map((y) => {
      const row: Record<string, number> = { year: y.year };
      for (const f of SOLVER_YEAR_FIELDS) row[f] = y[f] as number;
      return row;
    }),
    successRate: mc.successRate,
    p10End: mc.percentiles.p10.at(-1) ?? null,
    p50End: mc.percentiles.p50.at(-1) ?? null,
    p90End: mc.percentiles.p90.at(-1) ?? null,
    band: {
      p10: mc.percentiles.p10,
      p25: mc.percentiles.p25,
      p50: mc.percentiles.p50,
      p75: mc.percentiles.p75,
      p90: mc.percentiles.p90,
    },
  };
}

