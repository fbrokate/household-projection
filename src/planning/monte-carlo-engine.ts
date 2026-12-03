/**
 * Monte Carlo Simulation Engine
 *
 * Runs thousands of stochastic projections with randomized annual investment returns
 * (log-normal distribution) to produce probability distributions of outcomes. Designed to run
 * in a Web Worker for non-blocking computation.
 */

import { tallyEngineWork } from "./engine-work.js";
import {
  runProjection,
  type ProjectionInput,
} from "./projection-engine.js";
import {
  resolveProjectionCompleteness,
  type ProjectionCompleteness,
} from "./projection-completeness.js";
// The growth model is imported, not redeclared.
import { computeBlendedReturn } from "./asset-allocation.js";
// The volatility model is imported, not defined here.
import { computeBlendedVolatility } from "./asset-risk.js";
// The per-YEAR allocation is resolved by the one producer, not here. The simulator needs
// (mean, σ) per year and the engine needs the allocation per year; both read
// `resolveAllocationPath`. Interpolating in either file would let the confidence band and the
// line it wraps describe two different portfolios — which is precisely what two copies of
// `computeBlendedReturn` did, invisibly to the whole suite.
import { resolveAllocationPath, pathIndexForYear } from "./glidepath.js";
import { cyrb53 } from "../common/hash.js";
import { runDepletionOf, summarizeRunDepletions, type MonteCarloDepletion, type RunDepletion } from "./depletion.js";

export interface MonteCarloConfig {
  numSimulations: number;   // default 5000
  projectionYears: number;  // typically 40
  seed?: number;            // optional for reproducibility
  /** The YEAR the band is anchored to — One clock per response. */
  currentYear?: number;
}

export interface MonteCarloResult {
  /**
   * 0–1, the fraction of runs in which the household Funded its own spending from drawable
   * assets in every year of the horizon. `null` when the projection could not be run at all —
   * see `completeness`.
   */
  successRate: number | null;
  /** Percentile paths: net-worth value at each projection year */
  percentiles: {
    p10: number[];
    p25: number[];
    p50: number[];
    p75: number[];
    p90: number[];
  };
  /** Distribution at retirement year (null if no retirement year) */
  atRetirement: {
    p10: number;
    p50: number;
    p90: number;
  } | null;
  /** Distribution at final projection year */
  atEnd: {
    p10: number;
    p50: number;
    p90: number;
  };
  /** How many simulations were run */
  runsCompleted: number;
  /**
   * On what basis this simulation stands. Carried through from the engine so a confidence
   * figure and the curve it wraps can never disagree about whether the household is
   * projectable at all.
   */
  completeness: ProjectionCompleteness;
  /**
   * Each run's first depletion YEAR, summarised. Read inside the one loop, off each run's own
   * spendable path (`depletionYearOf` — lastsTo's predicate), never off `percentiles.p10`,
   * which is POINTWISE net worth with the home in it. d₁₀ is the k-th run with k = ⌈0.10 × N⌉.
   * `runs` 0 on a basis that ran nothing. Optional so a hand-built result stays valid; every
   * result this engine returns carries it.
   */
  depletion?: MonteCarloDepletion;
}

// ── The seed ─────────────────────────────────────────────────────────────────

/** The Monte Carlo seed for a household. Same household, same answer, every load. */
export function monteCarloSeedForHousehold(householdId: string): number {
  return cyrb53(householdId) | 0;
}

// ── Seeded PRNG (xoshiro128) ──

export function createRng(seed: number): () => number {
  // Splitmix64 to expand a single seed into 4 state values
  let s = seed | 0;
  function splitmix32(): number {
    s |= 0;
    s = (s + 0x9e3779b9) | 0;
    let t = s ^ (s >>> 16);
    t = Math.imul(t, 0x21f0aaad);
    t = t ^ (t >>> 15);
    t = Math.imul(t, 0x735a2d97);
    t = t ^ (t >>> 15);
    return t >>> 0;
  }

  let a = splitmix32();
  let b = splitmix32();
  let c = splitmix32();
  let d = splitmix32();

  return function xoshiro128ss(): number {
    const result = Math.imul(rotl(Math.imul(b, 5), 7), 9);
    const t = b << 9;
    c ^= a;
    d ^= b;
    b ^= c;
    a ^= d;
    c ^= t;
    d = rotl(d, 11);
    return (result >>> 0) / 4294967296;
  };
}

function rotl(x: number, k: number): number {
  return (x << k) | (x >>> (32 - k));
}

// ── Math helpers ──

/** Box-Muller transform: generate standard normal variate from uniform RNG */
function normalRandom(rng: () => number): number {
  let u1 = 0;
  let u2 = 0;
  while (u1 === 0) u1 = rng();
  while (u2 === 0) u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

/**
 * Sample a single annual return from the log-normal distribution.
 *
 * Given arithmetic expected return μ_a and volatility σ:
 *   σ_log = sqrt( ln(1 + (σ / (1 + μ_a))²) )
 *   μ_log = ln(1 + μ_a) - 0.5 × σ_log²
 *   return = exp(μ_log + σ_log × Z) - 1,  Z ~ N(0,1)
 */
export function sampleReturn(mean: number, vol: number, rng: () => number): number {
  if (vol <= 0) return mean;
  const ratio = vol / (1 + mean);
  const sigmaLog = Math.sqrt(Math.log(1 + ratio * ratio));
  const muLog = Math.log(1 + mean) - 0.5 * sigmaLog * sigmaLog;
  const z = normalRandom(rng);
  return Math.exp(muLog + sigmaLog * z) - 1;
}

/** Compute the pth percentile from a sorted array (linear interpolation) */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

// ── Blended return & volatility ──

// `computeBlendedVolatility` Used to be defined here, as `√(Σ wᵢ² σᵢ²)` — the no-cross-terms
// special case, applied across four equity classes that fall together. It read 6.489% on the
// 60/40 against 10.763% under a correlation matrix. It is now in `asset-risk.ts` with the
// quadratic form `σ² = wᵀΣw`, and it is IMPORTED rather than re-exported.

// ── The single year loop ─────────────────────────────────────────────────────
//
// Everything between here and `runMonteCarloSimulation` Used to be a second Copy of the
// projection engine — a hand-maintained `runSinglePath`, its own `findPhase`, its own
// `INCOME_TYPE_MAP`, its own `classifyIncome`.

// ── Main entry point ──

export function runMonteCarloSimulation(
  input: ProjectionInput,
  config: MonteCarloConfig,
): MonteCarloResult {
  const { numSimulations, projectionYears } = config;
  const rng = config.seed != null ? createRng(config.seed) : Math.random;
  // The pinned YEAR where the caller gave one — see `MonteCarloConfig.currentYear` for what
  // reading the wall clock here cost.
  const currentYear = config.currentYear ?? new Date().getFullYear();

  const completeness = resolveProjectionCompleteness(input);

  if (completeness.basis === "CANNOT_PROJECT" || completeness.licence !== "OBSERVED") {
    const empty = new Array<number>(projectionYears).fill(0);
    return {
      successRate: null,
      percentiles: { p10: [], p25: [], p50: [], p75: [], p90: [] },
      atRetirement: null,
      atEnd: { p10: empty[0] ?? 0, p50: empty[0] ?? 0, p90: empty[0] ?? 0 },
      runsCompleted: 0,
      completeness,
      depletion: summarizeRunDepletions([]),
    };
  }

  // ── Pre-compute shared values, Per YEAR of the allocation path ───────────
  const allocationPath = resolveAllocationPath(input);
  const blendedMeanByYear = allocationPath.map((a) =>
    computeBlendedReturn(input.assumptions, a),
  );
  const blendedVolByYear = allocationPath.map((a) => computeBlendedVolatility(a));

  const primary = input.members[0] ?? null;
  const primaryAge = primary?.currentAge ?? null;
  const retirementAge = primary?.retirementAge ?? 65;

  // Retirement year index (for extracting "at retirement" stats)
  const retirementYearIdx =
    primaryAge != null ? retirementAge - primaryAge : null;
  const validRetIdx =
    retirementYearIdx != null && retirementYearIdx >= 0 && retirementYearIdx < projectionYears
      ? retirementYearIdx
      : null;

  // Collect net-worth values per year across all simulations netWorthByYear[yearIdx] = array
  // of NW values across all runs
  const netWorthByYear: number[][] = Array.from({ length: projectionYears }, () => []);
  let successCount = 0;
  /** Each run's first depletion year — collected in the one loop. */
  const depletions: RunDepletion[] = [];

  if (numSimulations > 0) tallyEngineWork("monteCarloRuns");
  for (let sim = 0; sim < numSimulations; sim++) {
    tallyEngineWork("monteCarloPaths");
    // Generate stochastic annual returns
    const annualReturns = new Array<number>(projectionYears);
    for (let y = 0; y < projectionYears; y++) {
      const a = pathIndexForYear(allocationPath.length, y);
      annualReturns[y] = sampleReturn(blendedMeanByYear[a], blendedVolByYear[a], rng);
    }

    const path = runProjection(input, { annualReturns, currentYear }).years;

    depletions.push(runDepletionOf(path));

    // Collect results
    for (let y = 0; y < projectionYears; y++) {
      netWorthByYear[y].push(path[y]?.netWorth ?? 0);
    }

    // ── Success is PORTFOLIO-BASED ───────────────────────────────────────── The household
    // funded its own spending from drawable assets in every year of the horizon. Not "net
    // worth > 0 at the end", which passed a retiree whose portfolio ran out in 2041 because
    // the condo was still there.
    let funded = true;
    for (let y = 0; y < path.length; y++) {
      if (path[y].unfundedShortfall > 0) {
        funded = false;
        break;
      }
    }
    if (funded) successCount++;
  }

  // Sort each year's values for percentile computation
  for (let y = 0; y < projectionYears; y++) {
    netWorthByYear[y].sort((a, b) => a - b);
  }

  // Compute percentile paths
  const p10: number[] = [];
  const p25: number[] = [];
  const p50: number[] = [];
  const p75: number[] = [];
  const p90: number[] = [];

  for (let y = 0; y < projectionYears; y++) {
    const sorted = netWorthByYear[y];
    p10.push(percentile(sorted, 10));
    p25.push(percentile(sorted, 25));
    p50.push(percentile(sorted, 50));
    p75.push(percentile(sorted, 75));
    p90.push(percentile(sorted, 90));
  }

  // Retirement stats
  const atRetirement = validRetIdx != null
    ? {
        p10: p10[validRetIdx],
        p50: p50[validRetIdx],
        p90: p90[validRetIdx],
      }
    : null;

  const lastIdx = projectionYears - 1;

  return {
    successRate: successCount / numSimulations,
    percentiles: { p10, p25, p50, p75, p90 },
    atRetirement,
    atEnd: {
      p10: p10[lastIdx],
      p50: p50[lastIdx],
      p90: p90[lastIdx],
    },
    runsCompleted: numSimulations,
    completeness,
    depletion: summarizeRunDepletions(depletions),
  };
}
