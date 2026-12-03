/** A lot's vesting schedule — The one producer. */
import type { EngineEquityKind } from "../planning/engine-equity-lot.js";

/**
 * The frequency a lot vests at when the person has not said: ISO and NSO monthly, RSU
 * quarterly, founder stock monthly. BOUGHT and UNKNOWN have none — asked. The ONE home of
 * these numbers: the register's rows are built from this constant, never restated.
 */
export const VESTING_EVERY_MONTHS_DEFAULT: Readonly<Record<EngineEquityKind, number | null>> = Object.freeze({
  ISO: 1,
  NSO: 1,
  RSU: 3,
  FOUNDER_STOCK: 1,
  BOUGHT: null,
  UNKNOWN: null,
});

export const VESTING_SAID = {
  frequencyDefault: "vesting.said.frequency_default",
  // Slot: the vesting schedule is not complete ({missing}), so the shares that vest later are
  // not worked out yet — the moment asks for it.
  scheduleAsked: "vesting.said.schedule_asked",
} as const;

/** A schedule fact that was missing (each ASKED, never defaulted). */
export type VestingScheduleGap = "shares" | "vestingStartsOn" | "vestingMonths" | "cliffMonths" | "vestingEveryMonths";

/** The lot facts a schedule reads — the engine's lot (`EngineEquityLot`) satisfies it. */
export interface VestingScheduleLot {
  readonly kind: string;
  readonly shares: number | null;
  readonly vestingStartsOn: string | null;
  readonly vestingStartsMonthOnly: boolean;
  readonly vestingMonths: number | null;
  readonly cliffMonths: number | null;
  readonly vestingEveryMonths: number | null;
}

export interface VestTranche {
  /** Months after the start (the cliff, a step, or `vestingMonths`). */
  readonly month: number;
  /** The vest day, `"Yyyy-mm-dd"`. */
  readonly day: string;
  /** The shares this vest adds. */
  readonly shares: number;
  /** The shares vested through this vest (vested(m), the cumulative floor). */
  readonly vestedThrough: number;
}

/** A schedule that could be computed. */
export interface ComputedVestingSchedule {
  readonly computed: true;
  readonly tranches: readonly VestTranche[];
  /** The frequency read — the person's, or the kind's default. */
  readonly everyMonths: number;
  /** True when the frequency is the kind's default. */
  readonly everyMonthsDefaulted: boolean;
  /** The last tranche's day. */
  readonly lastVestDay: string;
}

export type VestingSchedule =
  | ComputedVestingSchedule
  | {
      readonly computed: false;
      readonly missing: readonly VestingScheduleGap[];
    };

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/**
 * The vest day `months` After the start — from the start (never chained), clamped to the
 * month's last day; a month-only start vests on each month's LAST day. Read in UTC.
 */
export function vestDayAfter(start: string, startMonthOnly: boolean, months: number): string {
  const m = DAY.exec(start);
  if (m == null) throw new Error(`Not an ISO day (YYYY-MM-DD): ${start}`);
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1 + months;
  const ty = y + Math.floor(mo / 12);
  const tm = ((mo % 12) + 12) % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const d = startMonthOnly ? last : Math.min(Number(m[3]), last);
  return `${pad(ty, 4)}-${pad(tm + 1)}-${pad(d)}`;
}

/** The last vest day — the start + `vestingMonths` — needing only the start and the length. */
export function lastVestDayOf(
  lot: Pick<VestingScheduleLot, "vestingStartsOn" | "vestingStartsMonthOnly" | "vestingMonths">,
): string | null {
  if (lot.vestingStartsOn == null || lot.vestingMonths == null || !(lot.vestingMonths > 0)) return null;
  return vestDayAfter(lot.vestingStartsOn, lot.vestingStartsMonthOnly, lot.vestingMonths);
}

/** The frequency a lot is read at: the person's, else its kind's default, else `null` (asked). */
export function vestingEveryMonthsOf(
  lot: Pick<VestingScheduleLot, "kind" | "vestingEveryMonths">,
): { readonly months: number; readonly defaulted: boolean } | null {
  if (lot.vestingEveryMonths != null && lot.vestingEveryMonths > 0) return { months: lot.vestingEveryMonths, defaulted: false };
  const d = (VESTING_EVERY_MONTHS_DEFAULT as Readonly<Record<string, number | null>>)[lot.kind] ?? null;
  return d == null ? null : { months: d, defaulted: true };
}

/** vested(m) = ⌊shares × m ÷ n⌋ — the cumulative floor (a hair of float noise is not a share). */
function vestedAt(shares: number, m: number, n: number): number {
  return m >= n ? shares : Math.floor((shares * m) / n + 1e-9);
}

/**
 * THE SCHEDULE. Not computed — and which facts were missing — when the start, the length, the
 * cliff, the shares or (with no default) the frequency is not given.
 */
export function vestingScheduleOf(lot: VestingScheduleLot): VestingSchedule {
  const missing: VestingScheduleGap[] = [];
  if (lot.shares == null || !(lot.shares > 0)) missing.push("shares");
  if (lot.vestingStartsOn == null) missing.push("vestingStartsOn");
  if (lot.vestingMonths == null || !(lot.vestingMonths > 0)) missing.push("vestingMonths");
  if (lot.cliffMonths == null || lot.cliffMonths < 0) missing.push("cliffMonths");
  const every = vestingEveryMonthsOf(lot);
  if (every == null) missing.push("vestingEveryMonths");
  if (missing.length > 0) return { computed: false, missing };
  const shares = lot.shares!;
  const n = lot.vestingMonths!;
  const cliff = lot.cliffMonths!;
  const step = every!.months;
  const months: number[] = [];
  if (cliff >= n) months.push(n);
  else {
    for (let m = cliff > 0 ? cliff : step; m < n; m += step) months.push(m);
    months.push(n);
  }
  const tranches: VestTranche[] = [];
  let prev = 0;
  for (const m of months) {
    const through = vestedAt(shares, m, n);
    const add = through - prev;
    prev = through;
    if (!(add > 0)) continue;
    tranches.push({
      month: m,
      day: vestDayAfter(lot.vestingStartsOn!, lot.vestingStartsMonthOnly, m),
      shares: add,
      vestedThrough: through,
    });
  }
  return {
    computed: true,
    tranches,
    everyMonths: step,
    everyMonthsDefaulted: every!.defaulted,
    lastVestDay: vestDayAfter(lot.vestingStartsOn!, lot.vestingStartsMonthOnly, n),
  };
}

/** The shares vested on or before `day` (a tranche vesting ON the day counts). */
export function sharesVestedBy(schedule: ComputedVestingSchedule, day: string): number {
  let v = 0;
  for (const t of schedule.tranches) if (t.day <= day) v = t.vestedThrough;
  return v;
}
