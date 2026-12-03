/** Early exercise and the §83(b) ELECTION. */
import type { EngineEquityLot } from "../planning/engine-equity-lot.js";
import {
  sharesVestedBy,
  vestingScheduleOf,
  type ComputedVestingSchedule,
  type VestingSchedule,
  type VestingScheduleGap,
} from "../equity/vesting-schedule.js";
import { monthOnlyDate } from "./holding-period.js";
import { lotAcquiredOnCautious, lotBasisForShares, type LotBasisGap } from "./lot-basis.js";
import { fmv409aIsCurrent, type IsoVestPlan } from "./iso-exercise.js";
import {
  ISO_DISPOSITION_SAID,
  isoDisposition,
  type IsoDisposition,
  type IsoDispositionLot,
  type IsoDispositionSaid,
  type IsoExerciseOnFile,
  type IsoSale,
} from "./iso-dispositions.js";

export const ELECTION_83B_SAID = {
  // Slot: the last day to file the 83(b) election is {day} — 30 days after the transfer on
  // {transferDay}.
  lastDay: "equity83b.said.last_day",

  weekendNotRolled: "equity83b.said.weekend_not_rolled",

  windowClosed: "equity83b.said.window_closed",

  notSureProjectsWithout: "equity83b.said.not_sure_projects_without",
  // Slot: the vesting schedule of these shares is not complete, so the later vests are not
  // worked out and a sale is read as short term — the moment asks.
  scheduleNotGiven: "equity83b.said.schedule_not_given",
  // Slot: no pay is on file for the vest on {day}; its income is NOT COMPUTED and its shares
  // carry only the price paid as basis.
  vestPayMissing: "equity83b.said.vest_pay_missing",
  // Slot: a pay line on these shares falls in a month with no vest; it is still counted as
  // pay, and adds nothing to the shares' basis.
  lineNotAVest: "equity83b.said.line_not_a_vest",

  withColumnValueMissing: "equity83b.said.with_column_value_missing",
  // Slot: the election's income on these shares at the transfer in {year} is NOT COMPUTED
  // (founder stock and bought shares are not paid through a pay line).
  inPlanSpreadNotComputed: "equity83b.said.in_plan_spread_not_computed",
  // Slot: the income at each vest of bought shares cannot be entered yet, so it is NOT
  // COMPUTED; each vest still starts its own holding period.
  boughtVestPayNotComputed: "equity83b.said.bought_vest_pay_not_computed",
} as const;

export type Election83bSaid = (typeof ELECTION_83B_SAID)[keyof typeof ELECTION_83B_SAID];

/** The kinds a §83(b) election can apply to: never RSU, never UNKNOWN. */
export const EARLY_TRANSFER_KINDS: ReadonlySet<string> = new Set(["FOUNDER_STOCK", "BOUGHT", "ISO", "NSO"]);

/** The lot facts this module reads — the engine's lot satisfies it. */
export type EquityIncomeLot = Pick<
  EngineEquityLot,
  | "id"
  | "kind"
  | "shares"
  | "acquiredOn"
  | "acquiredMonthOnly"
  | "pricePaidPerShare"
  | "valueAtAcquisitionPerShare"
  | "costBasisTotal"
  | "vestingStartsOn"
  | "vestingStartsMonthOnly"
  | "vestingMonths"
  | "cliffMonths"
  | "vestingEveryMonths"
>;

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** `"Yyyy-mm-dd"` → `year × 12 + month − 1`. */
export function monthIndexOfDay(day: string): number {
  return Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
}

/** A month index → the first day of its month. */
function firstDayOfMonthIndex(monthIndex: number): string {
  return `${pad(Math.floor(monthIndex / 12), 4)}-${pad((monthIndex % 12) + 1)}-01`;
}

/**
 * The election's last day: the transfer + 30 calendar days, by UTC fields. A month-only
 * transfer reads its FIRST day. Never rolled past a weekend or a holiday.
 */
export function electionLastDay(transferDay: string, monthOnly: boolean): string {
  const day = monthOnlyDate(transferDay, monthOnly, "first");
  const t = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + 30);
  return new Date(t).toISOString().slice(0, 10);
}

/** Whether a day falls on a Saturday or Sunday (read in UTC) — the §7503 sentence's trigger. */
export function isWeekendDay(day: string): boolean {
  const dow = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))).getUTCDay();
  return dow === 0 || dow === 6;
}

/** When the shares became the person's. */
export interface LotTransfer {
  /** The day a waiting period runs from. */
  readonly day: string;
  /** The month the transfer falls in. */
  readonly monthIndex: number;
  /** The stored date and its month-only flag, for a deadline (first day) and the §1202 regime. */
  readonly raw: string;
  readonly rawMonthOnly: boolean;
  /** True when the transfer is the plan's own `EXERCISE_COST` line. */
  readonly inPlanExercise: boolean;
}

/**
 * The transfer: the plan's `EXERCISE_COST` line of the lot, else the lot's `acquiredOn`.
 * `null` when neither is on file.
 */
export function lotTransferOf(
  lot: Pick<EquityIncomeLot, "acquiredOn" | "acquiredMonthOnly">,
  exerciseMonthIndex: number | null,
): LotTransfer | null {
  if (exerciseMonthIndex != null) {
    const raw = firstDayOfMonthIndex(exerciseMonthIndex);
    return { day: monthOnlyDate(raw, true, "last"), monthIndex: exerciseMonthIndex, raw, rawMonthOnly: true, inPlanExercise: true };
  }
  const day = lotAcquiredOnCautious(lot);
  if (day == null || lot.acquiredOn == null) return null;
  return { day, monthIndex: monthIndexOfDay(day), raw: lot.acquiredOn, rawMonthOnly: lot.acquiredMonthOnly, inPlanExercise: false };
}

/**
 * The scope predicate. True only when ALL hold: the kind can carry an election (FOUNDER_STOCK,
 * BOUGHT, ISO, NSO); the lot vests (`vestingMonths` > 0); its schedule is computed; and the
 * transfer day precedes the last vest.
 */
export function isEarlyTransferLot(
  lot: Pick<EquityIncomeLot, "kind" | "vestingMonths">,
  schedule: VestingSchedule,
  transferDay: string | null,
): boolean {
  return mayBeEarlyTransferLot(lot) && schedule.computed && transferDay != null && transferDay < schedule.lastVestDay;
}

/**
 * The predicate's lot-only half — the kind can carry an election, and the lot vests. ONE
 * statement, read by `isEarlyTransferLot`, `earlyTransferOf` and the ELECTION_83B question
 * (`answer-variants.ts`).
 */
export function mayBeEarlyTransferLot(lot: Pick<EquityIncomeLot, "kind" | "vestingMonths">): boolean {
  return EARLY_TRANSFER_KINDS.has(lot.kind) && lot.vestingMonths != null && lot.vestingMonths > 0;
}

export type EarlyTransfer =

  | { readonly status: "NOT_EARLY" }

  | { readonly status: "SCHEDULE_NOT_GIVEN"; readonly transfer: LotTransfer; readonly missing: readonly VestingScheduleGap[] }
  | { readonly status: "EARLY"; readonly transfer: LotTransfer; readonly schedule: ComputedVestingSchedule };

export function earlyTransferOf(lot: EquityIncomeLot, exerciseMonthIndex: number | null): EarlyTransfer {
  if (!mayBeEarlyTransferLot(lot)) return { status: "NOT_EARLY" };
  const transfer = lotTransferOf(lot, exerciseMonthIndex);
  if (transfer == null) return { status: "NOT_EARLY" };
  const schedule = vestingScheduleOf(lot);
  if (schedule.computed) {
    if (isEarlyTransferLot(lot, schedule, transfer.day)) return { status: "EARLY", transfer, schedule };
    return { status: "NOT_EARLY" }; // transferred on or after the last vest
  }
  return { status: "SCHEDULE_NOT_GIVEN", transfer, missing: schedule.missing };
}

export type ElectionArm = "WITH" | "WITHOUT";

/**
 * THE COLUMN. `projectedYes` is the plan's pick for the lot's `election83b`
 * (`projectedAnswer("ELECTION_83B", …)` — YES only on the person's own yes, or in the
 * both-ways run that sets it).
 */
export function electionArmOf(
  lot: Pick<EquityIncomeLot, "valueAtAcquisitionPerShare">,
  projectedYes: boolean,
): { readonly arm: ElectionArm; readonly said: readonly Election83bSaid[] } {
  if (!projectedYes) return { arm: "WITHOUT", said: [] };
  if (lot.valueAtAcquisitionPerShare == null) return { arm: "WITHOUT", said: [ELECTION_83B_SAID.withColumnValueMissing] };
  return { arm: "WITH", said: [] };
}

/** The spread at the transfer: shares × max(0, value − price). `null` when a fact is missing. */
export function transferSpreadOf(
  lot: Pick<EquityIncomeLot, "shares" | "valueAtAcquisitionPerShare" | "pricePaidPerShare">,
): number | null {
  if (lot.shares == null || lot.valueAtAcquisitionPerShare == null) return null;
  return lot.shares * Math.max(0, lot.valueAtAcquisitionPerShare - (lot.pricePaidPerShare ?? 0));
}

/** A pay line naming the lot, as the vest match reads it (its month and its stated dollars). */
export interface LotPayLine {
  readonly monthIndex: number;
  readonly amount: number;
}

/**
 * One group of shares that became the person's on one day: the shares vested on or before the
 * transfer, then one group per later vest.
 */
export interface VestGroup {
  /** The day the group's holding period runs from. */
  readonly acquiredOn: string;
  readonly shares: number;
  /** The month whose pay lines are this group's income. */
  readonly incomeMonthIndex: number;
  /** True for a vest after the transfer (the expansion); false for the at-transfer group. */
  readonly vest: boolean;
}

/** The groups of an EARLY lot, in FIFO order. Groups of zero shares are dropped. */
export function vestGroupsOf(early: Extract<EarlyTransfer, { status: "EARLY" }>): VestGroup[] {
  const out: VestGroup[] = [];
  const atTransfer = sharesVestedBy(early.schedule, early.transfer.day);
  if (atTransfer > 0) {
    out.push({ acquiredOn: early.transfer.day, shares: atTransfer, incomeMonthIndex: early.transfer.monthIndex, vest: false });
  }
  for (const t of early.schedule.tranches) {
    if (t.day <= early.transfer.day) continue;
    out.push({ acquiredOn: t.day, shares: t.shares, incomeMonthIndex: monthIndexOfDay(t.day), vest: true });
  }
  return out;
}

/**
 * Which pay line is which vest: a line belongs to the group whose income month equals its
 * month; two lines in one month are summed; a line in no group's month is still wages, adds no
 * basis, and is said (`lineNotAVest`). A group with no line is `vestPayMissing`.
 */
export function vestIncomeOf(
  groups: readonly VestGroup[],
  payLines: readonly LotPayLine[],
): { readonly incomeByGroup: readonly (number | null)[]; readonly linesNotAVest: number } {
  const incomeByGroup: (number | null)[] = groups.map(() => null);
  let linesNotAVest = 0;
  for (const l of payLines) {
    const g = groups.findIndex((x) => x.incomeMonthIndex === l.monthIndex);
    if (g < 0) linesNotAVest += 1;
    else incomeByGroup[g] = (incomeByGroup[g] ?? 0) + l.amount;
  }
  return { incomeByGroup, linesNotAVest };
}

/** One slice of a sale — its own holding period and basis (one `SaleGain` each). */
export interface LotSlice {
  /**
   * The shares this slice sells; `null` = the whole lot (a non-candidate's line with no
   * count).
   */
  readonly shares: number | null;
  /** The day the holding period runs from; `null` = not known (short term, decision 5). */
  readonly acquiredOn: string | null;
  /** The regular-tax basis of the slice, ≥ 0. */
  readonly basis: number;
  readonly basisMissing: readonly LotBasisGap[];
  /** The §1202 regime/tier reads this date and flag (`section1202Standing`). */
  readonly standingFrom: { readonly acquiredOn: string | null; readonly monthOnly: boolean };
  readonly said: readonly Election83bSaid[];

  readonly vestedOn?: string;

  readonly unvestedAtSale?: true;
}

/** What `lotSlicesSold` needs beyond the lot. */
export interface SliceContext {
  readonly early: EarlyTransfer;
  readonly arm: ElectionArm;
  /** `null` = the line states no count (the whole lot). */
  readonly sharesSold: number | null;
  /** The lot's shares sold by EARLIER selling lines. */
  readonly soldBefore: number;
  /** The sale day. */
  readonly soldOn: string;
  /** Every pay line naming the lot. */
  readonly payLines: readonly LotPayLine[];
}

/** The with-election basis: the price paid plus the transfer's spread. */
function basisWithElection(lot: EquityIncomeLot, shares: number | null): { basis: number; missing: readonly LotBasisGap[] } {
  const b = lotBasisForShares(lot, shares);
  if ((lot.kind !== "FOUNDER_STOCK" && lot.kind !== "BOUGHT") || b.from === "STATED_TOTAL" || lot.valueAtAcquisitionPerShare == null) {
    return { basis: b.basis, missing: b.missing };
  }
  const count = shares ?? lot.shares;
  if (count == null) return { basis: b.basis, missing: b.missing };
  const spread = Math.max(0, lot.valueAtAcquisitionPerShare - (lot.pricePaidPerShare ?? 0));
  return { basis: b.basis + spread * Math.max(0, count), missing: b.missing };
}

/**
 * The slices a sale sells — A lot's day and basis per share sold. The ONE function every
 * sale-arm reader reads a lot through.
 *
 * - Not a candidate → ONE slice: today's `lotAcquiredOnCautious` +
 *   `lotBasisForShares`.
 * - With the election → ONE slice from the transfer day; the basis is the
 *   price paid plus the spread.
 * - Schedule not given, without the election → ONE slice with NO acquisition
 *   day, said.
 * - Without the election → FIFO by vest from `soldBefore`: each slice its
 *   group's day (never later than the sale day — a share sold before its vest
 *   vests at the sale), and the basis = the price paid for its shares plus its
 *   share of the income its vest line taxed. A stated total is shared out by
 *   shares, the dates per slice.
 */
export function lotSlicesSold(lot: EquityIncomeLot, ctx: SliceContext): LotSlice[] {
  const { early } = ctx;

  const arm = lot.kind === "ISO" ? "WITHOUT" : ctx.arm;
  const isoUnderYes = lot.kind === "ISO" && ctx.arm === "WITH";
  const today = (): LotSlice[] => {
    const b = lotBasisForShares(lot, ctx.sharesSold);
    return [
      {
        shares: ctx.sharesSold,
        acquiredOn: lotAcquiredOnCautious(lot),
        basis: b.basis,
        basisMissing: b.missing,
        standingFrom: { acquiredOn: lot.acquiredOn, monthOnly: lot.acquiredMonthOnly },
        said: [],
      },
    ];
  };
  if (early.status === "NOT_EARLY") return today();
  if (arm === "WITH") {
    const b = basisWithElection(lot, ctx.sharesSold);
    return [
      {
        shares: ctx.sharesSold,
        acquiredOn: early.transfer.day,
        basis: b.basis,
        basisMissing: b.missing,
        standingFrom: { acquiredOn: early.transfer.raw, monthOnly: early.transfer.rawMonthOnly },
        said: [],
      },
    ];
  }
  if (early.status === "SCHEDULE_NOT_GIVEN") {
    const b = lotBasisForShares(lot, ctx.sharesSold);
    return [
      {
        shares: ctx.sharesSold,
        acquiredOn: null,
        basis: b.basis,
        basisMissing: b.missing,
        standingFrom: { acquiredOn: null, monthOnly: false },
        said: [ELECTION_83B_SAID.scheduleNotGiven],
      },
    ];
  }
  // ── EARLY, without the election: FIFO by vest ──
  const groups = vestGroupsOf(early);
  const { incomeByGroup, linesNotAVest } = vestIncomeOf(groups, ctx.payLines);
  const total = early.schedule.tranches.reduce((s, t) => s + t.shares, 0);
  const start = Math.max(0, ctx.soldBefore);
  const end = Math.min(total, start + Math.max(0, ctx.sharesSold ?? total));
  const out: LotSlice[] = [];
  let pos = 0;
  for (const [i, g] of groups.entries()) {
    const gs = pos;
    const ge = pos + g.shares;
    pos = ge;
    const take = Math.min(ge, end) - Math.max(gs, start);
    if (!(take > 0)) continue;
    const said: Election83bSaid[] = [];
    let basis: number;
    let basisMissing: readonly LotBasisGap[];
    if (lot.costBasisTotal != null && Number.isFinite(lot.costBasisTotal)) {
      const b = lotBasisForShares(lot, take);
      basis = b.basis;
      basisMissing = b.missing;
    } else {
      const price = lot.pricePaidPerShare;
      const income = incomeByGroup[i];
      // An ISO vest is not wages (§3121(a)(22)): no line, no "missing". Bought shares cannot
      // carry a vest pay line yet.
      if (g.vest && income == null) {
        if (lot.kind === "BOUGHT") said.push(ELECTION_83B_SAID.boughtVestPayNotComputed);
        else if (lot.kind !== "ISO") said.push(ELECTION_83B_SAID.vestPayMissing);
      }
      basis = Math.max(0, (price ?? 0) * take + (income ?? 0) * (take / g.shares));
      basisMissing = price == null ? ["pricePaidPerShare"] : [];
    }
    const acquiredOn = g.acquiredOn <= ctx.soldOn ? g.acquiredOn : ctx.soldOn;
    out.push({
      shares: take,
      acquiredOn,
      basis,
      basisMissing,

      standingFrom: isoUnderYes ? { acquiredOn: early.transfer.raw, monthOnly: early.transfer.rawMonthOnly } : { acquiredOn, monthOnly: false },
      said,

      ...(g.vest ? { vestedOn: acquiredOn } : {}),
      ...(g.acquiredOn > ctx.soldOn ? { unvestedAtSale: true as const } : {}),
    });
  }
  if (out.length === 0) return today();
  if (linesNotAVest > 0) out[0] = { ...out[0]!, said: [...out[0]!.said, ELECTION_83B_SAID.lineNotAVest] };
  return out;
}

/** A lot's §83(b) facts, for the moment that shows them (each a placeholder key). */
export interface Election83bFacts {
  readonly status: EarlyTransfer["status"];
  readonly arm: ElectionArm;
  /** The election's last day; `null` with no transfer on file. */
  readonly lastDay: string | null;
  /** True when the last day is before `asOfDay`. */
  readonly windowClosed: boolean;
  readonly said: readonly Election83bSaid[];

  readonly lastDayArm?: "full_day" | "month_only";

  readonly notSureArm?: "higher_is_with";
}

export function election83bFactsOf(
  lot: EquityIncomeLot & Pick<EngineEquityLot, "election83b">,
  early: EarlyTransfer,
  projectedYes: boolean,
  payLines: readonly LotPayLine[],
  asOfDay: string,
  planStartMonthIndex: number,
): Election83bFacts {
  const { arm, said: armSaid } = electionArmOf(lot, projectedYes);
  if (early.status === "NOT_EARLY") return { status: early.status, arm, lastDay: null, windowClosed: false, said: [] };
  const said: Election83bSaid[] = [...armSaid];
  const lastDay = electionLastDay(early.transfer.raw, early.transfer.rawMonthOnly);
  said.push(ELECTION_83B_SAID.lastDay);
  if (isWeekendDay(lastDay)) said.push(ELECTION_83B_SAID.weekendNotRolled);
  const windowClosed = lastDay < asOfDay;
  if (windowClosed && lot.election83b !== "YES") said.push(ELECTION_83B_SAID.windowClosed);
  else if (lot.election83b !== "YES" && lot.election83b !== "NO") said.push(ELECTION_83B_SAID.notSureProjectsWithout);
  const notSureArm = said.includes(ELECTION_83B_SAID.notSureProjectsWithout) && arm === "WITH" ? ("higher_is_with" as const) : null;
  if (early.status === "SCHEDULE_NOT_GIVEN") said.push(ELECTION_83B_SAID.scheduleNotGiven);
  if (
    arm === "WITH" &&
    (lot.kind === "FOUNDER_STOCK" || lot.kind === "BOUGHT") &&
    early.transfer.monthIndex >= planStartMonthIndex &&
    (transferSpreadOf(lot) ?? 0) > 0
  ) {
    said.push(ELECTION_83B_SAID.inPlanSpreadNotComputed);
  }
  if (early.status === "EARLY" && arm === "WITHOUT") {
    const groups = vestGroupsOf(early);
    const { incomeByGroup, linesNotAVest } = vestIncomeOf(groups, payLines);
    if (groups.some((g, i) => g.vest && incomeByGroup[i] == null)) {
      if (lot.kind === "BOUGHT") said.push(ELECTION_83B_SAID.boughtVestPayNotComputed);
      else if (lot.kind !== "ISO") said.push(ELECTION_83B_SAID.vestPayMissing);
    }
    if (linesNotAVest > 0) said.push(ELECTION_83B_SAID.lineNotAVest);
  }
  return {
    status: early.status,
    arm,
    lastDay,
    windowClosed,
    said,
    lastDayArm: early.transfer.rawMonthOnly ? "month_only" : "full_day",
    ...(notSureArm != null ? { notSureArm } : {}),
  };
}

export function isoVestPlanOf(lotId: string, lot: Pick<EquityIncomeLot, "kind">, early: EarlyTransfer, arm: ElectionArm): IsoVestPlan | null {
  if (lot.kind !== "ISO" || arm !== "WITHOUT" || early.status !== "EARLY" || !early.transfer.inPlanExercise) return null;
  const vests = early.schedule.tranches
    .filter((t) => t.day > early.transfer.day)
    .map((t) => ({ day: t.day, monthIndex: monthIndexOfDay(t.day), shares: t.shares, position: t.vestedThrough - t.shares }));
  return {
    lotId,
    exerciseMonthIndex: early.transfer.monthIndex,
    vestedByExercise: sharesVestedBy(early.schedule, early.transfer.day),
    vests,
  };
}

function amtFromExercise(
  lot: IsoDispositionLot,
  exercise: IsoExerciseOnFile,
  sale: IsoSale,
  regular: Pick<IsoDisposition, "pay" | "basis" | "gain">,
): { readonly adjustment: number; readonly reversal: number; readonly loss: number } {
  const lotShares = lot.shares != null && Number.isFinite(lot.shares) && lot.shares > 0 ? lot.shares : null;
  const shares = sale.sharesSold ?? lotShares;
  const strike = lot.pricePaidPerShare != null && Number.isFinite(lot.pricePaidPerShare) ? Math.max(0, lot.pricePaidPerShare) : 0;
  const value = exercise.valuePerShare;
  const exerciseYear = exercise.exercisedOn == null ? null : Number(exercise.exercisedOn.slice(0, 4));
  if (value == null || !Number.isFinite(value) || shares == null || exerciseYear == null) return { adjustment: 0, reversal: 0, loss: 0 };
  if (!(exerciseYear < Number(sale.soldOn.slice(0, 4)))) return { adjustment: 0, reversal: 0, loss: 0 };
  const spread = Math.max(0, value - strike) * Math.max(0, shares);
  const amtBasis = regular.basis - regular.pay + spread;
  const amtGain = Math.max(0, Math.max(0, sale.proceeds) - amtBasis);
  return { adjustment: amtGain - regular.gain || 0, reversal: regular.pay > 0 ? -regular.pay : 0, loss: Math.max(0, amtBasis - Math.max(0, sale.proceeds)) };
}

/**
 * The pay-related keys a disposition says, re-read at the vest by `isoDispositionOfVestSlice`.
 */
const PAY_KEYS: ReadonlySet<IsoDispositionSaid> = new Set([
  ISO_DISPOSITION_SAID.disqualifyingPay,
  ISO_DISPOSITION_SAID.lesserOfAssumesLossRecognised,
  ISO_DISPOSITION_SAID.valueAtExerciseAsked,
  ISO_DISPOSITION_SAID.statedBasisReadWithPay,
]);

/**
 * Selling an ISO share that was still vesting at the exercise. One slice of an early-exercised
 * ISO whose shares vested after the exercise (`lotSlicesSold`'s `vestedOn`).
 */
export function isoDispositionOfVestSlice(
  lot: IsoDispositionLot & Pick<EngineEquityLot, "fmv409aPerShare" | "fmv409aOn">,
  exercise: IsoExerciseOnFile,
  sale: IsoSale,
  /** `amtAtVest` — the plan took this vest's preference AT the vest. */
  vest: { readonly vestedOn: string; readonly amtAtVest: boolean; readonly amtAtExercise?: boolean },
): IsoDisposition {
  const d = isoDisposition(lot, exercise, sale);
  const current = lot.fmv409aPerShare != null && fmv409aIsCurrent(lot.fmv409aOn, monthIndexOfDay(vest.vestedOn));

  if (d.qualifying || exercise.exercisedOn == null) {
    return vest.amtAtVest && vest.amtAtExercise !== true && !current ? { ...d, amtDispositionAdjustment: 0, isoDispositionAmtReversal: 0 } : d;
  }
  const valueAtVest = current ? lot.fmv409aPerShare : null;
  const atVest = isoDisposition(lot, { ...exercise, exercisedOn: vest.vestedOn, valuePerShare: valueAtVest }, sale);
  const said: IsoDispositionSaid[] = [
    ...d.said.filter((k) => !PAY_KEYS.has(k)),
    ...atVest.said.filter((k) => PAY_KEYS.has(k) && k !== ISO_DISPOSITION_SAID.valueAtExerciseAsked),
    ISO_DISPOSITION_SAID.payFromVest,
  ];

  const amt = vest.amtAtExercise === true ? amtFromExercise(lot, exercise, sale, atVest) : null;
  return {
    ...atVest,
    qualifying: false,
    exercise: d.exercise,
    grantTestFrom: d.grantTestFrom,
    exerciseTestFrom: d.exerciseTestFrom,
    amtDispositionAdjustment: amt != null ? amt.adjustment : vest.amtAtVest ? atVest.amtDispositionAdjustment : 0,
    isoDispositionAmtReversal: amt != null ? amt.reversal : vest.amtAtVest ? atVest.isoDispositionAmtReversal : 0,
    amtLoss: (amt != null ? amt.loss : vest.amtAtVest ? (atVest.amtLoss ?? 0) : 0) || undefined,
    said,
    heldFrom: vest.vestedOn,

    longTermFrom:
      d.grantTestFrom != null && d.exerciseTestFrom != null
        ? [d.grantTestFrom, d.exerciseTestFrom, vest.vestedOn].reduce((a, b) => (b > a ? b : a))
        : atVest.longTermFrom,
    payFromVest: { arm: valueAtVest != null ? "vest_value" : "vest_value_missing", vestOn: vest.vestedOn },
  };
}
