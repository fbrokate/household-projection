/**
 * Age at which the IRC §72(t) 10% additional tax on early distributions from a qualified
 * retirement plan or IRA stops applying.
 *
 * THE canonical definition.
 */
export const EARLY_WITHDRAWAL_PENALTY_AGE = 59.5;

/** Whole-year part of `EARLY_WITHDRAWAL_PENALTY_AGE`. */
const PENALTY_AGE_YEARS = Math.floor(EARLY_WITHDRAWAL_PENALTY_AGE);

/** Month part of `EARLY_WITHDRAWAL_PENALTY_AGE` (0.5 y → 6 calendar months). */
const PENALTY_AGE_MONTHS = Math.round(
  (EARLY_WITHDRAWAL_PENALTY_AGE - PENALTY_AGE_YEARS) * 12,
);

/** Days in a (UTC) calendar month. Day 0 of month m+1 is the last day of m. */
function daysInUtcMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/** A calendar date as integers, ordered for comparison. Never a timestamp. */
interface CalendarYmd {
  year: number;
  /** 0-based, matching `Date#getUTCMonth`. */
  month: number;
  day: number;
}

/**
 * Sortable integer key for a calendar date. `month` ≤ 11 and `day` ≤ 31 keep the two low
 * fields inside their 4-digit window, so ordering is exact.
 */
function ymdKey(d: CalendarYmd): number {
  return d.year * 10_000 + d.month * 100 + d.day;
}

/** Reduce an instant to its UTC calendar date. Never consults the process TZ. */
function toUtcYmd(d: Date): CalendarYmd {
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() };
}

/**
 * The calendar date on which a person born on `dateOfBirth` attains age 59½.
 *
 * Definition: the 59th anniversary of birth, plus six calendar months — the "six calendar
 * months after the 59th birthday" reading the IRS uses in its Pub. 590-B worked examples
 * (someone born 1954-06-30 reaches 59½ on 2013-12-30).
 */
export function earlyWithdrawalPenaltyAgeDate(dateOfBirth: Date): Date | null {
  if (!(dateOfBirth instanceof Date) || Number.isNaN(dateOfBirth.getTime())) {
    return null;
  }
  const born = toUtcYmd(dateOfBirth);

  // Absolute month index, so the year rollover is division rather than a branch.
  const targetMonthIndex =
    born.year * 12 + born.month + PENALTY_AGE_YEARS * 12 + PENALTY_AGE_MONTHS;
  const year = Math.floor(targetMonthIndex / 12);
  const month = targetMonthIndex - year * 12;
  const day = Math.min(born.day, daysInUtcMonth(year, month));

  return new Date(Date.UTC(year, month, day));
}

/**
 * Has a person born on `dateOfBirth` reached age 59½ as of the instant `asOf`?
 *
 * On the attainment date itself the answer is `true` — a distribution taken on the day you
 * turn 59½ is not an early distribution.
 */
export function hasReachedEarlyWithdrawalPenaltyAge(
  dateOfBirth: Date,
  asOf: Date,
): boolean {
  const attained = earlyWithdrawalPenaltyAgeDate(dateOfBirth);
  if (attained === null) return false;
  if (!(asOf instanceof Date) || Number.isNaN(asOf.getTime())) return false;
  return ymdKey(toUtcYmd(asOf)) >= ymdKey(toUtcYmd(attained));
}
