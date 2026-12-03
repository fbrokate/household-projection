/**
 * EXAMPLE INPUT. The limits are the IRS published annual figures (Notice 2023-75, Notice 2024-80,
 * Notice 2025-67 and the HSA revenue procedures). Verify and extend the table each year.
 */

/**
 * IRS Contribution Limits & Catch-Up Eligibility — Pure functions.
 *
 * Covers 401(k), IRA, and HSA limits for 2024–2026 (known IRS values). Future years
 * extrapolate by inflation assumption with $500 rounding (IRS convention). Also the §129
 * dependent-care (Dependent Care FSA) exclusion by year — statutory and UNINDEXED, so it
 * carries forward rather than inflating (see its own section below).
 *
 * no framework deps.
 */

// ── Known IRS Limits by Year ──

interface YearLimits {
  base401k: number;
  catchUp401k: number;
  superCatchUp401k: number; // SECURE 2.0: ages 60–63
  baseIRA: number;
  catchUpIRA: number;
  hsaIndividual: number;
  hsaFamily: number;
  catchUpHSA: number;
}

const KNOWN_LIMITS: Record<number, YearLimits> = {
  2024: {
    base401k: 23000,
    catchUp401k: 7500,
    superCatchUp401k: 7500, // not yet effective
    baseIRA: 7000,
    catchUpIRA: 1000,
    hsaIndividual: 4150,
    hsaFamily: 8300,
    catchUpHSA: 1000,
  },
  2025: {
    base401k: 23500,
    catchUp401k: 7500,
    superCatchUp401k: 11250, // SECURE 2.0 effective 2025
    baseIRA: 7000,
    catchUpIRA: 1000,
    hsaIndividual: 4300,
    hsaFamily: 8550,
    catchUpHSA: 1000,
  },
  2026: {
    // IRS Notice 2025-67 / IR-2025-118 — released, not projected.
    // https://www.irs.gov/newsroom/401k-limit-increases-to-24500-for-2026-ira-limit-increases-to-7500
    base401k: 24500,
    catchUp401k: 8000,
    superCatchUp401k: 11250,
    baseIRA: 7500,
    catchUpIRA: 1100,
    hsaIndividual: 4400,
    hsaFamily: 8750,
    catchUpHSA: 1000,
  },
};

/**
 * The years in `KNOWN_LIMITS` that are still PROJECTIONS rather than published IRS figures.
 *
 * This set is the point of the fix, not the numbers.
 */
export const PROJECTED_LIMIT_YEARS: ReadonlySet<number> = new Set<number>();

/** The years in `KNOWN_LIMITS`, derived — never hand-listed. */
export const KNOWN_LIMIT_YEARS: readonly number[] = Object.keys(KNOWN_LIMITS)
  .map(Number)
  .sort((a, b) => a - b);

/** Fails when a year still marked *projected* has already begun. */
export function staleProjectedLimitYears(currentYear: number): number[] {
  return [...PROJECTED_LIMIT_YEARS].filter((y) => y <= currentYear).sort((a, b) => a - b);
}

const LATEST_KNOWN_YEAR = KNOWN_LIMIT_YEARS[KNOWN_LIMIT_YEARS.length - 1];

export interface ContributionLimits {
  base401k: number;
  catchUp401k: number;
  superCatchUp401k: number;
  baseIRA: number;
  catchUpIRA: number;
  hsaIndividual: number;
  hsaFamily: number;
  catchUpHSA: number;
}

/** Round to nearest $500 (IRS convention for inflation-indexed limits). */
function irsRound(value: number): number {
  return Math.round(value / 500) * 500;
}

/**
 * Get contribution limits for a given year. Known years (2024–2026) return exact IRS values.
 * Future years extrapolate from 2026 by inflation with IRS-style $500 rounding.
 */
export function getLimitsForYear(year: number, inflationRate = 0.025): ContributionLimits {
  if (KNOWN_LIMITS[year]) {
    return { ...KNOWN_LIMITS[year] };
  }

  // Extrapolate from latest known year
  const base = KNOWN_LIMITS[LATEST_KNOWN_YEAR];
  const yearsOut = year - LATEST_KNOWN_YEAR;
  const factor = Math.pow(1 + inflationRate, yearsOut);

  return {
    base401k: irsRound(base.base401k * factor),
    catchUp401k: irsRound(base.catchUp401k * factor),
    superCatchUp401k: irsRound(base.superCatchUp401k * factor),
    baseIRA: irsRound(base.baseIRA * factor),
    catchUpIRA: irsRound(base.catchUpIRA * factor),
    hsaIndividual: irsRound(base.hsaIndividual * factor),
    hsaFamily: irsRound(base.hsaFamily * factor),
    catchUpHSA: irsRound(base.catchUpHSA * factor),
  };
}

// ── §129 Dependent Care Assistance (Dependent Care FSA) — exclusion limit by year ──

/**
 * One year's §129(a)(2)(A) dependent-care exclusion limit — the most a Dependent Care FSA (a
 * dependent care assistance program) can exclude from income in that year.
 */
export interface DependentCareExclusionLimit {
  /** Every filing status except married filing separately. */
  readonly standard: number;
  /** Married filing separately: half the limit (§129(a)(2)(A), parenthetical). */
  readonly marriedFilingSeparately: number;
  /** Where the figure comes from — the statute line it is read off. */
  readonly source: string;
}

const SECTION_129_PRE_OBBBA =
  "IRC §129(a)(2)(A) — $5,000 ($2,500 married filing separately); statutory, not inflation-indexed";

/** ONE SOURCE. Both intelligence engines' Dependent Care FSA reads read this table by year. */
const DEPENDENT_CARE_EXCLUSION_BY_YEAR: Readonly<Record<number, DependentCareExclusionLimit>> = {
  2024: { standard: 5000, marriedFilingSeparately: 2500, source: SECTION_129_PRE_OBBBA },
  2025: { standard: 5000, marriedFilingSeparately: 2500, source: SECTION_129_PRE_OBBBA },
  2026: {
    standard: 7500,
    marriedFilingSeparately: 3750,
    source:
      "IRC §129(a)(2)(A) as amended by P.L. 119-21 (OBBBA) §70404, taxable years beginning after " +
      "31 Dec 2025 — $7,500 ($3,750 married filing separately); not inflation-indexed",
  },
};

/** The years `DEPENDENT_CARE_EXCLUSION_BY_YEAR` pins, derived — never hand-listed. */
export const DEPENDENT_CARE_EXCLUSION_YEARS: readonly number[] = Object.keys(
  DEPENDENT_CARE_EXCLUSION_BY_YEAR,
)
  .map(Number)
  .sort((a, b) => a - b);

/**
 * The §129 dependent-care exclusion limit in force for `year`.
 *
 * A pinned year returns its row. A later year returns the latest pinned row unchanged: the
 * figure is not indexed, so current law carries it forward. An earlier year returns the
 * earliest pinned row — the engines read only the current year; the statute's own history
 * before 2024 (e.g. 2021's one-year $10,500 under ARPA §9632) is not modelled here.
 */
export function getDependentCareExclusion(year: number): DependentCareExclusionLimit {
  const pinned = DEPENDENT_CARE_EXCLUSION_BY_YEAR[year];
  if (pinned) return pinned;
  const first = DEPENDENT_CARE_EXCLUSION_YEARS[0];
  const last = DEPENDENT_CARE_EXCLUSION_YEARS[DEPENDENT_CARE_EXCLUSION_YEARS.length - 1];
  return DEPENDENT_CARE_EXCLUSION_BY_YEAR[year < first ? first : last];
}

/**
 * The dollar limit for one household: half when it files married-filing-separately, the full
 * limit otherwise — including when the filing status is unknown (`null`/`undefined`).
 */
export function dependentCareExclusionLimit(
  year: number,
  filingStatus?: string | null,
): number {
  const limit = getDependentCareExclusion(year);
  return filingStatus === "MARRIED_FILING_SEPARATELY"
    ? limit.marriedFilingSeparately
    : limit.standard;
}

export interface CatchUpEligibility {
  is401kCatchUpEligible: boolean;
  isSuperCatchUpEligible: boolean;  // ages 60–63 (SECURE 2.0)
  isIRACatchUpEligible: boolean;
  isHSACatchUpEligible: boolean;
  maxAdditional401k: number;
  maxAdditionalIRA: number;
}

/** Determine catch-up eligibility for a member at a given age and year. */
export function getCatchUpEligibility(memberAge: number, year: number, inflationRate = 0.025): CatchUpEligibility {
  const limits = getLimitsForYear(year, inflationRate);

  const is401kCatchUpEligible = memberAge >= 50;
  const isSuperCatchUpEligible = memberAge >= 60 && memberAge <= 63;
  const isIRACatchUpEligible = memberAge >= 50;
  const isHSACatchUpEligible = memberAge >= 55;

  // SECURE 2.0: ages 60–63 get the super catch-up instead of regular catch-up
  const maxAdditional401k = isSuperCatchUpEligible
    ? limits.superCatchUp401k
    : is401kCatchUpEligible
      ? limits.catchUp401k
      : 0;

  const maxAdditionalIRA = isIRACatchUpEligible ? limits.catchUpIRA : 0;

  return {
    is401kCatchUpEligible,
    isSuperCatchUpEligible,
    isIRACatchUpEligible,
    isHSACatchUpEligible,
    maxAdditional401k,
    maxAdditionalIRA,
  };
}

// ── Employer Match ──

export interface EmployerMatchResult {
  annualEmployerContribution: number;
  isCapturingFullMatch: boolean;
  leftOnTable: number;
}

/**
 * Compute employer match outcome given salary, contribution, and match terms.
 *
 * @param annualSalary - Employee gross annual salary @param annualContribution - Employee
 * 401(k) contribution for the year @param matchPercent - Employer match rate (e.g. 0.50 = 50
 * cents per dollar) @param matchCapPercent - Max salary % the employer matches on (e.g. 0.06 =
 * first 6%) @param vestingFraction - 0.0–1.0 vested fraction (default 1.0)
 */
export function computeEmployerMatch(
  annualSalary: number,
  annualContribution: number,
  matchPercent: number,
  matchCapPercent: number,
  vestingFraction = 1.0,
): EmployerMatchResult {
  // Employee must contribute at least (salary × matchCapPercent) to get full match
  const maxEligibleContribution = annualSalary * matchCapPercent;
  const eligibleContribution = Math.min(annualContribution, maxEligibleContribution);
  const potentialMatch = maxEligibleContribution * matchPercent;
  const actualMatch = eligibleContribution * matchPercent;

  const annualEmployerContribution = actualMatch * vestingFraction;
  const fullMatchContribution = potentialMatch * vestingFraction;
  const isCapturingFullMatch = annualContribution >= maxEligibleContribution;
  const leftOnTable = Math.max(0, fullMatchContribution - annualEmployerContribution);

  return {
    annualEmployerContribution,
    isCapturingFullMatch,
    leftOnTable,
  };
}
