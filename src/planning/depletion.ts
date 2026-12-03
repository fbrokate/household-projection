/**
 * When the spendable money runs out — the one predicate.
 *
 * `depletionYearOf` is the rule Projections' *Money runs out* marker, lastsTo and now the
 * Monte Carlo's per-run poor-markets year all read.
 */

/** The fields of an engine year the predicate reads. */
export interface SpendableYear {
  readonly year: number;
  readonly investmentAssets: number;
  readonly cashAssets: number;
}

/**
 * The first year spendable money (investable + cash) is at or below zero after having been
 * positive in an earlier year.
 */
export function depletionYearOf(years: ReadonlyArray<SpendableYear>): number | null {
  const spendable = years.map((y) => y.investmentAssets + y.cashAssets);
  if (!spendable.some((v) => v > 0)) return null;
  for (let i = 1; i < years.length; i++) {
    if (spendable[i]! <= 0 && spendable[i - 1]! > 0) return years[i]!.year;
  }
  return null;
}

export type RunDepletion =
  | { readonly kind: "year"; readonly year: number }
  | { readonly kind: "never" }
  | { readonly kind: "neverPositive" };

export function runDepletionOf(years: ReadonlyArray<SpendableYear>): RunDepletion {
  if (!years.some((y) => y.investmentAssets + y.cashAssets > 0)) return { kind: "neverPositive" };
  const year = depletionYearOf(years);
  return year == null ? { kind: "never" } : { kind: "year", year };
}

/** The share of runs the poor-markets year stands at — *the worst 1 in 10 of my runs*. */
export const POOR_MARKETS_SHARE = 0.1;

/** The run the poor-markets year is read at: k = ⌈0.10 × N⌉, 1-based (the 100th of 1,000). */
export function poorMarketsRank(runs: number): number {
  return Math.ceil(POOR_MARKETS_SHARE * runs);
}

/**
 * The monte carlo's per-run depletion, summarised. Over the SAME seeded runs the band is drawn
 * from — one pass inside the existing loop, never a second simulation.
 */
export interface MonteCarloDepletion {
  /** N — the runs read (the simulation's own count). */
  readonly runs: number;
  /** k = ⌈0.10 × N⌉. */
  readonly rank: number;
  /**
   * d₁₀ — the k-th smallest first depletion year; `null` = +∞ (it never ran out by the
   * horizon).
   */
  readonly poorMarketsYear: number | null;
  /** Runs with nothing to run out of. Any → the figure is withheld, never read as +∞. */
  readonly neverPositiveRuns: number;
}

/** d₁₀ over the runs: sorted ascending with `never` as +∞, the k-th. */
export function summarizeRunDepletions(runs: readonly RunDepletion[]): MonteCarloDepletion {
  const n = runs.length;
  const neverPositiveRuns = runs.filter((r) => r.kind === "neverPositive").length;
  if (n === 0) return { runs: 0, rank: 0, poorMarketsYear: null, neverPositiveRuns };
  const sorted = runs
    .filter((r) => r.kind !== "neverPositive")
    .map((r) => (r.kind === "year" ? r.year : Number.POSITIVE_INFINITY))
    .sort((a, b) => a - b);
  const rank = poorMarketsRank(n);
  const kth = sorted[rank - 1];
  return {
    runs: n,
    rank,
    poorMarketsYear: kth != null && Number.isFinite(kth) ? kth : null,
    neverPositiveRuns,
  };
}
