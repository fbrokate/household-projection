/**
 * EXERCISING ISOs — The year's bargain element, from the lot.
 *
 * An exercise is a cost line in the `EXERCISE_COST` role: a `ONE_OFF_COST` that pays the
 * strike and names its lot. The cash is the line's own (the ordinary cost path, nominal —
 * `cost-lines.ts`); the TAX fact is the lot's, read here and nowhere else.
 */
import type { EngineEquityLot } from "../planning/engine-equity-lot.js";
import { monthOnlyDate } from "./holding-period.js";

export const ISO_EXERCISE_SAID = {
  // Slot: a credit carried in from earlier years counts only when the return for the year
  // before the plan gives it (Form 8801, Form 6251); otherwise it is $0, which can overstate
  // the tax, never understate it.
  creditCarriedInNotGiven: "isoAmt.said.credit_carried_in_not_given",
  // Slot: only an older return {taxYear} shows a credit; a year the plan does not run may have
  // used it, so it is not counted.
  creditOnOlderReturn: "isoAmt.said.credit_on_older_return",

  returnReadBeforeKeys: "isoAmt.said.return_read_before_keys",
  // Slot: no 409A value is on file for the company, so the AMT of this exercise is not
  // computed yet — the moment asks for it (Form 3921 box 4 after an exercise).
  valueAtExerciseMissing: "isoAmt.said.value_at_exercise_missing",
  // Slot: no share count is on file for these options, so the AMT is not computed.
  sharesMissing: "isoAmt.said.shares_missing",
  // Slot: the 409A value on file is dated {fmv409aOn}, more than 12 months before the
  // exercise, so the AMT of this exercise is not computed yet — the moment asks for a current
  // one.
  valueAtExerciseStale: "isoAmt.said.value_at_exercise_stale",

  kindNotAnExercisableOption: "isoAmt.said.kind_not_an_exercisable_option",
  // Slot: the AMT of this exercise is NOT COMPUTED (never "no AMT") — rides with every figure
  // the engine holds at $0 for want of a fact.
  amtNotComputed: "isoAmt.said.amt_not_computed",

  orphanExerciseStillPaid: "isoAmt.said.orphan_exercise_still_paid",
  // Slot: a state's own AMT on the bargain element (California, Minnesota…) is not computed.
  stateAmtNotComputed: "isoAmt.said.state_amt_not_computed",

  vestValueNotCurrent: "isoAmt.said.vest_value_not_current",
} as const;

export type IsoExerciseSaid = (typeof ISO_EXERCISE_SAID)[keyof typeof ISO_EXERCISE_SAID];

/** A 409A older than this before the exercise reads as no value. */
export const FMV_409A_MAX_AGE_MONTHS = 12;

/** An exercise line, as the engine places it: the lot it names and the month it lands. */
export interface IsoExerciseEvent {
  readonly lotId: string;
  /** `year × 12 + month − 1` — the month the strike is paid. */
  readonly monthIndex: number;
}

/** A sale line of a lot, as the carve-out reads it. */
export interface LotSaleEvent {
  readonly lotId: string;
  readonly monthIndex: number;
  /** `null` = the line states no count: the whole lot is sold. */
  readonly sharesSold: number | null;
}

/** One exercise's figure for its year. */
export interface IsoExerciseFigure {
  readonly lotId: string;
  /** False when the lot carries no preference, or a fact the preference needs is missing. */
  readonly computed: boolean;
  readonly sharesExercised: number | null;
  /** Shares still held on 31 December of the exercise year. */
  readonly sharesHeld: number;
  readonly strikePerShare: number;
  readonly valuePerShare: number | null;
  /** The AMT preference this exercise adds to the year, ≥ 0. */
  readonly bargainElement: number;
  readonly said: readonly IsoExerciseSaid[];
}

/** The year's ISO preference and each exercise behind it. */
export interface IsoBargainElementYear {
  /** `TaxableIncome.isoBargainElement` for the year. */
  readonly total: number;
  readonly exercises: readonly IsoExerciseFigure[];
}

const yearOf = (monthIndex: number) => Math.floor(monthIndex / 12);

/**
 * The year's bargain element. Each exercise landing in `year` of an ISO lot contributes `held
 * × max(0, value − strike)`, where `held` is the lot's shares less those its sales in the same
 * calendar year sell — shares not held at 31 December never enter the preference.
 */
export function isoBargainElementForYear(
  exercises: readonly IsoExerciseEvent[],
  sales: readonly LotSaleEvent[],
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,
  year: number,

  vestPlans?: ReadonlyMap<string, IsoVestPlan>,
): IsoBargainElementYear {
  const out: IsoExerciseFigure[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const ex of exercises) {
    if (yearOf(ex.monthIndex) !== year || seen.has(ex.lotId)) continue;
    const lot = lots?.[ex.lotId];
    if (lot == null) continue;
    seen.add(ex.lotId);
    const figure = exerciseFigure(lot, sales, year, ex.monthIndex, vestPlans?.get(ex.lotId));
    total += figure.bargainElement;
    out.push(figure);
  }
  return { total, exercises: out };
}

/**
 * Whether the 409A on file may stand for the value at an exercise in month `monthIndex`: it
 * has a date, and that date is no more than `FMV_409A_MAX_AGE_MONTHS` months before the
 * exercise day — the LAST day of the exercise month (the cautious side). Day strings are
 * `YYYY-MM-DD`, UTC.
 */
export function fmv409aIsCurrent(fmv409aOn: string | null, monthIndex: number): boolean {
  if (fmv409aOn == null) return false;
  const year = Math.floor(monthIndex / 12);
  const month = monthIndex % 12;
  // LANDING PASS — the exercise day is read by the ONE month-only reader: the LAST day of the
  // exercise month.
  const exerciseDay = monthOnlyDate(`${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}-01`, true, "last");
  const lastDay = Number(exerciseDay.slice(8, 10));
  // The earliest 409A day that is not stale: the exercise day less 12 months (the last day of
  // the month a year back, by the same rule).
  const back = month - FMV_409A_MAX_AGE_MONTHS;
  const floorYear = year + Math.floor(back / 12);
  const floorMonth = ((back % 12) + 12) % 12;
  const floorDay = Math.min(lastDay, new Date(Date.UTC(floorYear, floorMonth + 1, 0)).getUTCDate());
  const floor = `${floorYear}-${String(floorMonth + 1).padStart(2, "0")}-${String(floorDay).padStart(2, "0")}`;
  return fmv409aOn >= floor;
}

function exerciseFigure(
  lot: EngineEquityLot,
  sales: readonly LotSaleEvent[],
  year: number,
  monthIndex: number,

  vestPlan?: IsoVestPlan,
): IsoExerciseFigure {
  const strikePerShare = lot.pricePaidPerShare ?? 0;
  const shares = lot.shares;
  const notComputed = (why: IsoExerciseSaid | null): IsoExerciseFigure => ({
    lotId: lot.id,
    computed: false,
    sharesExercised: shares,
    sharesHeld: 0,
    strikePerShare,
    valuePerShare: null,
    bargainElement: 0,
    // The $0 is an engine input; the AMT is said NOT COMPUTED, never "no AMT".
    said: why == null ? [] : [why, ISO_EXERCISE_SAID.amtNotComputed],
  });

  if (lot.kind === "NSO") return notComputed(null);

  if (lot.kind === "RSU" || lot.kind === "FOUNDER_STOCK" || lot.kind === "BOUGHT") {
    return { ...notComputed(null), said: [ISO_EXERCISE_SAID.kindNotAnExercisableOption] };
  }
  if (lot.kind !== "ISO") return notComputed(ISO_EXERCISE_SAID.kindNotAnExercisableOption);
  if (shares == null || !(shares > 0)) return notComputed(ISO_EXERCISE_SAID.sharesMissing);
  const valuePerShare = lot.fmv409aPerShare;
  if (valuePerShare == null) return notComputed(ISO_EXERCISE_SAID.valueAtExerciseMissing);
  if (!fmv409aIsCurrent(lot.fmv409aOn, monthIndex)) return notComputed(ISO_EXERCISE_SAID.valueAtExerciseStale);

  const said: IsoExerciseSaid[] = [];
  let sold = 0;
  for (const s of sales) {
    if (s.lotId !== lot.id || yearOf(s.monthIndex) !== year) continue;
    sold += s.sharesSold ?? shares;
  }

  const counted = vestPlan == null ? shares : vestPlan.vestedByExercise;
  const sharesHeld = Math.max(0, counted - sold);

  return {
    lotId: lot.id,
    computed: true,
    sharesExercised: shares,
    sharesHeld,
    strikePerShare,
    valuePerShare,
    bargainElement: sharesHeld * Math.max(0, valuePerShare - strikePerShare),
    said,
  };
}

/** An ISO lot exercised in the plan BEFORE it vested, with no §83(b) election projected. */
export interface IsoVestPlan {
  readonly lotId: string;
  /** The month the strike is paid — the transfer. */
  readonly exerciseMonthIndex: number;
  /** The shares vested on or before the exercise: the only ones the exercise year carries. */
  readonly vestedByExercise: number;
  /** Every later vest, in order; `position` = the lot's shares ahead of it in FIFO order. */
  readonly vests: readonly {
    readonly day: string;
    readonly monthIndex: number;
    readonly shares: number;
    readonly position: number;
  }[];
}

/** A selling line of a lot, in FIFO order, as the vest carve-out reads it. */
export interface LotSaleOrdered {
  readonly monthIndex: number;
  readonly shares: number;
}

/** One vest's preference. */
export interface IsoVestFigure {
  readonly lotId: string;
  readonly day: string;
  readonly shares: number;
  /** The vest's shares still held at 31 December of the vest year. */
  readonly sharesHeld: number;
  /** False when the 409A on file is missing or not current for the vest. */
  readonly computed: boolean;
  readonly valuePerShare: number | null;
  /** The AMT preference this vest adds to its year, ≥ 0. */
  readonly preference: number;
  readonly said: readonly IsoExerciseSaid[];
}

/**
 * The year's preference from later vests. Each vest after the exercise adds its shares ×
 * max(0, 409A − strike) in its vest year, when `fmv409aIsCurrent(lot.fmv409aOn, vest month)`
 * holds; otherwise the vest is NOT COMPUTED, said — never $0 as an answer.
 */
export function isoVestPreferenceForYear(
  plans: ReadonlyMap<string, IsoVestPlan>,
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,
  salesOf: (lotId: string) => readonly LotSaleOrdered[],
  year: number,
): { readonly total: number; readonly vests: readonly IsoVestFigure[] } {
  const out: IsoVestFigure[] = [];
  let total = 0;
  for (const plan of plans.values()) {
    const lot = lots?.[plan.lotId];
    if (lot == null || lot.kind !== "ISO") continue;
    const inYear = plan.vests.filter((v) => yearOf(v.monthIndex) === year);
    if (inYear.length === 0) continue;
    // The lot's FIFO positions sold in this calendar year: [before, before + during).
    let before = 0;
    let during = 0;
    for (const s of salesOf(plan.lotId)) {
      const y = yearOf(s.monthIndex);
      if (y < year) before += s.shares;
      else if (y === year) during += s.shares;
    }
    const strike = lot.pricePaidPerShare ?? 0;
    const value = lot.fmv409aPerShare;
    for (const v of inYear) {
      const overlap = Math.max(0, Math.min(v.position + v.shares, before + during) - Math.max(v.position, before));
      const sharesHeld = Math.max(0, v.shares - overlap);
      if (value == null || !fmv409aIsCurrent(lot.fmv409aOn, v.monthIndex)) {
        out.push({
          lotId: plan.lotId,
          day: v.day,
          shares: v.shares,
          sharesHeld,
          computed: false,
          valuePerShare: null,
          preference: 0,
          said: [ISO_EXERCISE_SAID.vestValueNotCurrent, ISO_EXERCISE_SAID.amtNotComputed],
        });
        continue;
      }
      const preference = sharesHeld * Math.max(0, value - strike);
      total += preference;
      out.push({
        lotId: plan.lotId,
        day: v.day,
        shares: v.shares,
        sharesHeld,
        computed: true,
        valuePerShare: value,
        preference,

        said: [],
      });
    }
  }
  return { total, vests: out };
}

/** The lot facts `exerciseLineLotError` reads. */
export type ExerciseLotFacts = Pick<EngineEquityLot, "shares" | "pricePaidPerShare">;

/** A cent, and the float noise a product of two decimals carries. */
const CENT_TOLERANCE = 0.005 + 1e-9;

/**
 * One source per fact — The strike line agrees with its lot. An `EXERCISE_COST` line's amount
 * is the strike paid, and the lot states the shares and the strike; the two must agree to the
 * cent, or the row is a contract error (400, no words) at the writer and the preview — never a
 * silent pick of one. A lot without shares or a strike cannot be exercised by a line. The
 * lot's KIND is the role row's (`LOT_LINE_ROLES` EXERCISE_COST `lotKinds`, judged by
 * `lotRoleFactsError` beside this). `null` when the line may be written.
 */
export function exerciseLineLotError(
  line: { readonly amount?: number | null },
  lot: ExerciseLotFacts,
): string | null {
  if (lot.shares == null || lot.pricePaidPerShare == null) {
    return "An exercise line names a lot with its shares and strike on file (EXERCISE_COST)";
  }
  const strike = lot.shares * lot.pricePaidPerShare;
  if (line.amount == null || Math.abs(line.amount - strike) > CENT_TOLERANCE) {
    return "An exercise line's amount is the lot's shares × strike (EXERCISE_COST)";
  }
  return null;
}
