/**
 * The one holding-period function, and the one reader of a month-only date.
 *
 * ── LONG TERM (§1222) ────────────────────────────────────────────────────── Long term means
 * held more than one year, and the holding period starts the day AFTER acquisition. So a share
 * is long term when it is sold on or after the day after the first anniversary of the day it
 * was acquired: bought 1 Jun 2025, sold 1 Jun 2026 is SHORT term (365 days, exactly one year),
 * sold 2 Jun 2026 is long term; bought 1 Mar 2023, sold 29 Feb 2024 (365 days across a leap
 * day) is short term. A day count (`daysHeld >= 365`, the defect this replaces in
 * `capital-gains-tracker.ts`) is wrong on both edges.
 *
 * An anniversary that does not exist (acquired 29 Feb, a later year has none) is 28 Feb:
 * bought 29 Feb 2024, the holding period starts 1 Mar 2024, one year runs through 28 Feb 2025,
 * so a sale on 1 Mar 2025 is held MORE than a year — long term (§1222; Pub. 550's day-after
 * rule). Rolling to 1 Mar would read that sale short.
 */

/** Which day of its month a month-only date reads as — see the header. */
export type MonthOnlySide = "first" | "last";

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function parts(day: string): [number, number, number] {
  const m = DAY.exec(day);
  if (m == null) throw new Error(`Not an ISO day (YYYY-MM-DD): ${day}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** A UTC `Date` → its day, `"Yyyy-mm-dd"`. */
export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function fromUtc(y: number, monthIndex: number, d: number): string {
  return isoDay(new Date(Date.UTC(y, monthIndex, d)));
}

/**
 * The month-only reader. `date` is the stored day (the first of its month when `monthOnly`,
 * `engine-equity-lot.ts`). A full date is returned as it is; a month-only one becomes the
 * first or the LAST day of its month by `side`.
 */
export function monthOnlyDate(date: string, monthOnly: boolean, side: MonthOnlySide): string {
  if (side !== "first" && side !== "last") {
    throw new Error("monthOnlyDate: `side` is required — the date's purpose decides it");
  }
  const [y, m, d] = parts(date);
  if (!monthOnly) return fromUtc(y, m - 1, d);
  return side === "first" ? fromUtc(y, m - 1, 1) : fromUtc(y, m, 0);
}

/**
 * The Nth anniversary of `day` — the same month and day N years on; a 29 Feb with no
 * counterpart is 28 Feb (FIX 3, see the header). The ONE anniversary function: `isLongTerm`
 * and the §1202 tier clock both read it.
 */
export function anniversary(day: string, years: number): string {
  const [y, m, d] = parts(day);
  const last = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return fromUtc(y + years, m - 1, Math.min(d, last));
}

/** The day after `day`. */
export function dayAfter(day: string): string {
  const [y, m, d] = parts(day);
  return fromUtc(y, m - 1, d + 1);
}

/**
 * The first day a share acquired on `acquiredOn` has been held for MORE than `years` years:
 * the day after the Nth anniversary (the holding period starts the day after acquisition).
 */
export function heldYearsFrom(acquiredOn: string, years: number): string {
  return dayAfter(anniversary(acquiredOn, years));
}

/** The first day a sale of a share acquired on `acquiredOn` is long term (§1222). */
export function longTermFrom(acquiredOn: string): string {
  return heldYearsFrom(acquiredOn, 1);
}

/**
 * Long term, or not (decision 4, §1222). `acquiredOn` and `soldOn` are full days (a month-only
 * date is resolved by `monthOnlyDate` first).
 */
export function isLongTerm(acquiredOn: string | null, soldOn: string): boolean {
  if (acquiredOn == null) return false;
  return soldOn >= longTermFrom(acquiredOn);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const [y1, m1, d1] = parts(from);
  const [y2, m2, d2] = parts(to);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}
