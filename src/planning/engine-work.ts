/** The engine's work, counted — NOT TIMED. */

/** The units of engine work the budget pins. Every field is a whole count. */
export interface EngineWork {
  /** `runProjection` calls (one per deterministic run and one per Monte-Carlo path). */
  projectionRuns: number;
  /**
   * Years simulated, summed over every `runProjection` call — Monte-Carlo path-years included.
   */
  projectionYears: number;
  /** `computeAnnualTax` invocations from the projection engine (the year's tax, every probe). */
  taxComputations: number;
  /** `runMonteCarloSimulation` calls that simulated at least one path. */
  monteCarloRuns: number;
  /** Monte-Carlo paths simulated, summed over every run. */
  monteCarloPaths: number;
  /** Plan readouts measured (`measurePlanRuns` — a memo hit is not one). */
  planReadouts: number;
  /** Solver: deterministic candidate runs (`solvePlan`, `solveStatedGap`). */
  solverDeterministicRuns: number;
  /** Solver: full Monte-Carlo readouts asked of a candidate. */
  solverReadouts: number;
  /** Solver: search readouts asked of a candidate (the cheaper, fewer-path readout). */
  solverSearchReadouts: number;
}

export type EngineWorkKey = keyof EngineWork;

/** Every key, in a fixed order — the ledger's order. */
export const ENGINE_WORK_KEYS: readonly EngineWorkKey[] = [
  "projectionRuns",
  "projectionYears",
  "taxComputations",
  "monteCarloRuns",
  "monteCarloPaths",
  "planReadouts",
  "solverDeterministicRuns",
  "solverReadouts",
  "solverSearchReadouts",
];

function zeroWork(): EngineWork {
  return {
    projectionRuns: 0,
    projectionYears: 0,
    taxComputations: 0,
    monteCarloRuns: 0,
    monteCarloPaths: 0,
    planReadouts: 0,
    solverDeterministicRuns: 0,
    solverReadouts: 0,
    solverSearchReadouts: 0,
  };
}

/** The meter in force, or `null` (the production state). */
let meter: EngineWork | null = null;

/** Tally `n` units of `key` — a no-op unless a meter is installed. */
export function tallyEngineWork(key: EngineWorkKey, n = 1): void {
  if (meter !== null) meter[key] += n;
}

/**
 * Run `fn` under a fresh meter and return its result with the work it did. Throws if a meter
 * is already installed. The meter is removed on every exit, a throw included.
 */
export function countEngineWork<T>(fn: () => T): { readonly result: T; readonly work: EngineWork } {
  if (meter !== null) throw new Error("countEngineWork: a meter is already installed (one at a time)");
  const work = zeroWork();
  meter = work;
  try {
    const result = fn();
    if (result != null && typeof (result as { then?: unknown }).then === "function") {
      throw new Error("countEngineWork: fn returned a promise — the meter counts synchronous work only");
    }
    return { result, work: { ...work } };
  } finally {
    meter = null;
  }
}
