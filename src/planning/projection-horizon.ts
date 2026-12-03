/** The AGE every plan runs to. One number, for every household. */
export const PLANNING_HORIZON_AGE = 95;

/**
 * Where `PLANNING_HORIZON_AGE` comes from. Never empty — an unsourced default that governs
 * every curve is the defect this constant exists to name.
 */
export const PLANNING_HORIZON_SOURCE_OF_RECORD = Object.freeze({
  source:
    "Social Security Administration, Office of the Chief Actuary — Period Life Table, 2023, as used in the 2026 Trustees Report (ssa.gov/oact/STATS/table4c6.html, read 2026-10-22). Of those alive at 65, 14.4% of women and 8.0% of men reach 95, and 21% of couples have one who does. A planning horizon, not a forecast of any life.",
});

/** The source string itself — the citation behind `PLANNING_HORIZON_AGE`. */
export const PLANNING_HORIZON_SOURCE: string = PLANNING_HORIZON_SOURCE_OF_RECORD.source;

/**
 * The shortest horizon we will project. Reached when the youngest adult is within four years
 * of `PLANNING_HORIZON_AGE` or past it (at 95: aged 92 or more) — without a floor the engine
 * would be asked for zero or negative years and no curve could be drawn.
 */
export const MIN_HORIZON_YEARS = 5;

/** The longest horizon we will project. */
export const MAX_HORIZON_YEARS = 100;

/**
 * Used ONLY when no member has a known age, so there is nothing to derive from. This is the
 * incumbent hardcoded value, kept for exactly that case and given a name that says what it is.
 */
export const NO_AGE_FALLBACK_YEARS = 35;

export type HorizonBasis =
  | "LIFE_EXPECTANCY"
  | "PAST_LIFE_EXPECTANCY"
  | "CAPPED"
  | "NO_KNOWN_AGE";

export interface ProjectionHorizon {
  /**
   * The value to pass as `ProjectionInput.projectionYears`.
   *
   * The engine emits index 0 for `currentYear`, so this is INCLUSIVE of the current year:
   * reaching `endYear` needs `endYear - currentYear + 1` rows.
   */
  years: number;
  /** The last year the projection covers (inclusive). */
  endYear: number;
  /** How we arrived at it. */
  basis: HorizonBasis;
  /**
   * The adult whose age set the end point — `null` for every basis other than
   * `LIFE_EXPECTANCY` and `CAPPED`, where nothing governed it.
   */
  governedBy: { memberId: string; name: string } | null;
}

/** The member fields this authority reads. Deliberately narrow. */
export interface HorizonMemberInput {
  memberId: string;
  name: string;
  /** `null` when the member has no date of birth on file. */
  currentAge: number | null;
  /**
   * The calendar YEAR of birth, from the date of birth. When present the member's end year is
   * `birthYear + PLANNING_HORIZON_AGE` — the year they TURN 95. Completed age alone
   * (`currentYear + 95 − currentAge`) lands a year late for anyone whose birthday falls after
   * the run date, and the end year flipped on each birthday. Optional: an input without it
   * (the frozen fixtures, a caller with only an age) keeps the age arithmetic.
   */
  birthYear?: number | null;
}

/**
 * Resolve how far out this household's projection should run.
 *
 * @param members     Every member the projection covers. Members without a known
 *                    age are skipped — they cannot contribute an end point.
 * @param currentYear The year the projection starts from (index 0).
 */
export function resolveProjectionHorizon(
  members: readonly HorizonMemberInput[],
  currentYear: number,
): ProjectionHorizon {
  let latestEndYear: number | null = null;
  let governedBy: { memberId: string; name: string } | null = null;

  for (const m of members) {
    const memberEndYear =
      m.birthYear != null
        ? m.birthYear + PLANNING_HORIZON_AGE
        : m.currentAge != null
          ? currentYear + (PLANNING_HORIZON_AGE - m.currentAge)
          : null;
    if (memberEndYear == null) continue;
    if (latestEndYear == null || memberEndYear > latestEndYear) {
      latestEndYear = memberEndYear;
      governedBy = { memberId: m.memberId, name: m.name };
    }
  }

  // Nothing to derive from. The one case the legacy constant survives for.
  if (latestEndYear == null) {
    return {
      years: NO_AGE_FALLBACK_YEARS,
      endYear: currentYear + NO_AGE_FALLBACK_YEARS - 1,
      basis: "NO_KNOWN_AGE",
      governedBy: null,
    };
  }

  // Inclusive of `currentYear` — see the note on `years`.
  const derivedYears = latestEndYear - currentYear + 1;

  if (derivedYears < MIN_HORIZON_YEARS) {
    return {
      years: MIN_HORIZON_YEARS,
      endYear: currentYear + MIN_HORIZON_YEARS - 1,
      basis: "PAST_LIFE_EXPECTANCY",
      governedBy: null,
    };
  }

  if (derivedYears > MAX_HORIZON_YEARS) {
    return {
      years: MAX_HORIZON_YEARS,
      endYear: currentYear + MAX_HORIZON_YEARS - 1,
      basis: "CAPPED",
      governedBy,
    };
  }

  return {
    years: derivedYears,
    endYear: latestEndYear,
    basis: "LIFE_EXPECTANCY",
    governedBy,
  };
}

/** A household member as stored — the fields the no-input horizon reads. */
export interface HouseholdMemberForHorizon {
  readonly id: string;
  readonly isDependent: boolean;
  readonly dateOfBirth: Date | null;
}

export function horizonForHouseholdMembers(
  members: readonly HouseholdMemberForHorizon[],
  now: Date,
  currentYear: number,
): ProjectionHorizon {
  return resolveProjectionHorizon(
    members
      .filter((m) => !m.isDependent)
      .map((m) => ({
        memberId: m.id,
        name: "",
        currentAge:
          m.dateOfBirth == null ? null : Math.floor((now.getTime() - m.dateOfBirth.getTime()) / (365.25 * 24 * 60 * 60 * 1000)),
        birthYear: m.dateOfBirth == null ? null : m.dateOfBirth.getUTCFullYear(),
      })),
    currentYear,
  );
}

/** The convention line's keys — the horizon said as a planning age. */
export const HORIZON_CONVENTION_KEYS = Object.freeze({
  /** Your plan runs until the youngest of you turns 95…* — two or more adults. */
  household: "outlook.horizon.convention",
  /** Your plan runs until you turn 95…* — one adult. */
  one: "outlook.horizon.convention.one",
} as const);

export type HorizonConventionKey = (typeof HORIZON_CONVENTION_KEYS)[keyof typeof HORIZON_CONVENTION_KEYS];

export function horizonConventionKey(
  horizon: Pick<ProjectionHorizon, "basis">,
  adults: number,
): HorizonConventionKey | null {
  if (horizon.basis !== "LIFE_EXPECTANCY" || !(adults >= 1)) return null;
  return adults === 1 ? HORIZON_CONVENTION_KEYS.one : HORIZON_CONVENTION_KEYS.household;
}
