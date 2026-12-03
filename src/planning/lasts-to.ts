/** How long the money lasts — the typical age and the poor-markets age. */
import { PLANNING_HORIZON_AGE, type HorizonBasis } from "./projection-horizon.js";
import type { MonteCarloDepletion } from "./depletion.js";

export interface LastsToMember {
  readonly memberId: string;
  readonly birthYear: number | null;
}

export type LastsToWithheld =
  | "STATED_BASIS"
  | "NEVER_ANYTHING" // (iii) spendable never > 0
  | "HORIZON_NOT_AGE_DERIVED" // (vi) the floor, the cap, no known age
  | "NO_RUNS" // the Monte Carlo did not run (lastsToPoor only)
  | "NO_DATE_OF_BIRTH"
  | "ORDER"; // poor > typical — both withheld

export type LastsToForm =
  | { readonly kind: "until"; readonly depletionYear: number; readonly lastFullYear: number; readonly ages: readonly { readonly memberId: string; readonly age: number }[] }
  | { readonly kind: "past"; readonly horizonAge: number }
  | { readonly kind: "withheld"; readonly reason: LastsToWithheld };

function form(depletionYear: number | null, members: readonly LastsToMember[]): LastsToForm {
  if (depletionYear == null) return { kind: "past", horizonAge: PLANNING_HORIZON_AGE };
  const lastFullYear = depletionYear - 1;
  const ages = members
    .filter((m): m is LastsToMember & { birthYear: number } => m.birthYear != null)
    .map((m) => ({ memberId: m.memberId, age: lastFullYear - m.birthYear }));
  if (ages.length === 0) return { kind: "withheld", reason: "NO_DATE_OF_BIRTH" };
  return { kind: "until", depletionYear, lastFullYear, ages };
}

export interface LastsToArgs {
  readonly licence: "OBSERVED" | "STATED" | "CANNOT_PROJECT";
  /** `resolveProjectionHorizon`'s basis — only the age-derived one speaks (condition vi). */
  readonly horizonBasis: HorizonBasis;
  /** The plan's adults, in the plan's order (dependents never). */
  readonly members: readonly LastsToMember[];
  /** The deterministic run's first depletion year (`depletionYearOf`), null when none. */
  readonly typicalDepletionYear: number | null;
  /** The deterministic run's LAST year's spendable (investable + cash). */
  readonly lastYearSpendable: number;
}

function gate(a: LastsToArgs): LastsToWithheld | null {
  if (a.licence !== "OBSERVED") return "STATED_BASIS";
  if (a.horizonBasis !== "LIFE_EXPECTANCY") return "HORIZON_NOT_AGE_DERIVED";
  if (a.typicalDepletionYear == null && !(a.lastYearSpendable > 0)) return "NEVER_ANYTHING";
  if (!a.members.some((m) => m.birthYear != null)) return "NO_DATE_OF_BIRTH";
  return null;
}

/** The typical age — lastsTo.v1's rule over the deterministic run. */
export function lastsTo(a: LastsToArgs): LastsToForm {
  const withheld = gate(a);
  if (withheld) return { kind: "withheld", reason: withheld };
  return form(a.typicalDepletionYear, a.members);
}

export interface LastsToPairResult {
  readonly typical: LastsToForm;
  readonly poor: LastsToForm;

  readonly method: { readonly runs: number; readonly rank: number } | null;
}

/** Comparable position of a form: an `until`'s depletion year, +∞ for `past`. */
function position(f: LastsToForm): number {
  return f.kind === "until" ? f.depletionYear : Number.POSITIVE_INFINITY;
}

/**
 * The two ages, side by side — the typical (lastsTo.v1) and the poor markets (lastsToPoor.v1).
 */
export function lastsToPair(a: LastsToArgs & { readonly monteCarlo: MonteCarloDepletion | null }): LastsToPairResult {
  const typical = lastsTo(a);
  if (typical.kind === "withheld") return { typical, poor: typical, method: null };
  if (a.monteCarlo == null || !(a.monteCarlo.runs > 0)) {
    return { typical, poor: { kind: "withheld", reason: "NO_RUNS" }, method: null };
  }

  if (a.monteCarlo.neverPositiveRuns > 0) {
    return { typical, poor: { kind: "withheld", reason: "NEVER_ANYTHING" }, method: null };
  }
  const poor = form(a.monteCarlo.poorMarketsYear, a.members);
  if (position(poor) > position(typical)) {
    const order: LastsToForm = { kind: "withheld", reason: "ORDER" };
    return { typical: order, poor: order, method: null };
  }
  return { typical, poor, method: { runs: a.monteCarlo.runs, rank: a.monteCarlo.rank } };
}

export function lastsToMembersOf(
  members: readonly { readonly memberId: string; readonly birthYear?: number | null }[],
): LastsToMember[] {
  return members.map((m) => ({ memberId: m.memberId, birthYear: m.birthYear ?? null }));
}
