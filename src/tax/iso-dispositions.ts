/**
 * Selling ISO shares — The disqualifying disposition, from the lot.
 *
 * A sale of ISO shares is QUALIFYING only when it falls on or after BOTH the day after the 2nd
 * anniversary of the grant AND the day after the 1st anniversary of the exercise. Otherwise it
 * is a disqualifying disposition.
 *
 * - The pay (§421(b), §422(c)(2)) is the LESSER of (value at exercise −
 *   strike) × shares and (sale price − strike) × shares, floored at 0. Ordinary
 *   income, NOT FICA wages (§3121(a)(22)), not net investment income, no
 *   withholding (Notice 2002-47) → `TaxableIncome.nonFicaCompensation`.
 * - The gain is the rest: proceeds − (the regular basis + the pay), short or
 *   long term by the EXERCISE day (§1222).
 * - The AMT, in a later year than the exercise (the bargain element entered
 *   AMTI the year it was exercised and held past 31 December): the pay is reversed
 *   out of AMTI. The dual basis's gain difference goes to
 *   `TaxableIncome.amtDispositionAdjustment`.
 */
import { heldYearsFrom, isLongTerm, longTermFrom, monthOnlyDate } from "./holding-period.js";
import { lotAcquiredOnCautious, lotBasisForShares, type LotBasisLot } from "./lot-basis.js";

export const ISO_DISPOSITION_SAID = {
  // Slot: these ISO shares qualify for the lower tax from {grantTestFrom} (two years after the
  // grant) and {exerciseTestFrom} (one year after the exercise) — both dates shown.
  qualifiesFrom: "isoSale.said.qualifies_from",
  // Slot: sold before both dates, so {pay} of the sale is taxed as pay (no Social Security or
  // Medicare, nothing withheld) and the rest as a gain.
  disqualifyingPay: "isoSale.said.disqualifying_pay",
  // Slot: the value of the shares on the day they were exercised is not on file, so the split
  // is not computed — counted the higher way; the moment asks for it (Form 3921 box 4).
  valueAtExerciseAsked: "isoSale.said.value_at_exercise_asked",

  shareCountMissing: "equity.said.share_count_missing",
  // Slot: no grant date is on file, so the sale is counted as early (the higher tax).
  grantDateMissing: "isoSale.said.grant_date_missing",
  // Slot: no exercise date is on file, so the sale is counted as early and short term.
  exerciseDayMissing: "isoSale.said.exercise_day_missing",
  // Slot: the plan exercises these options in {month}, but the shares are on file as acquired
  // {acquiredOn}; the plan's exercise is used.
  exerciseDayDisagrees: "isoSale.said.exercise_day_disagrees",
  // Slot: the cost basis on file is read as already holding part of the pay, so the pay is not
  // added on top of it.
  statedBasisReadWithPay: "isoSale.said.stated_basis_read_with_pay",
  // Slot: the pay is the smaller figure because the sale price is below the value at exercise;
  // that assumes the loss would be recognised (not a wash sale or a sale to a related party) —
  // not checked.
  lesserOfAssumesLossRecognised: "isoSale.said.lesser_of_assumes_loss_recognised",
  // Slot: an AMT credit is counted for the household as one; after a change of filing status
  // each spouse keeps their own, which is not computed.
  creditAcrossFilingChangeNotComputed: "isoAmt.said.credit_across_filing_change_not_computed",

  payFromVest: "isoSale.said.pay_from_vest",
} as const;

export type IsoDispositionSaid = (typeof ISO_DISPOSITION_SAID)[keyof typeof ISO_DISPOSITION_SAID];

/** The lot facts the disposition reads (the engine's lot satisfies it). */
export interface IsoDispositionLot extends LotBasisLot {
  readonly id: string;
  readonly grantedOn: string | null;
  readonly grantedMonthOnly: boolean;
  readonly acquiredOn: string | null;
  readonly acquiredMonthOnly: boolean;
}

export interface InPlanExerciseFigure {
  readonly computed: boolean;
  readonly valuePerShare: number | null;
}

/** The exercise behind a sale: its day, its value, and where they came from. */
export interface IsoExerciseOnFile {
  readonly from: "PLAN_LINE" | "LOT";
  /** A full day, `"Yyyy-mm-dd"`; `null` = not given. */
  readonly exercisedOn: string | null;
  /** The value per share at exercise; `null` = not on file. */
  readonly valuePerShare: number | null;
  /** The plan's line and the lot's `acquiredOn` name different months (the line wins, said). */
  readonly lotDayDisagrees: boolean;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** The one reader of an ISO lot's exercise. */
export function isoExerciseOnFile(
  lot: Pick<IsoDispositionLot, "acquiredOn" | "acquiredMonthOnly" | "valueAtAcquisitionPerShare">,
  inPlan: { readonly monthIndex: number; readonly figure: InPlanExerciseFigure | null } | null,
): IsoExerciseOnFile {
  if (inPlan != null) {
    const month = `${pad(Math.floor(inPlan.monthIndex / 12), 4)}-${pad((inPlan.monthIndex % 12) + 1)}`;
    return {
      from: "PLAN_LINE",

      exercisedOn: monthOnlyDate(`${month}-01`, true, "last"),

      valuePerShare: inPlan.figure?.computed === true ? inPlan.figure.valuePerShare : null,
      lotDayDisagrees: lot.acquiredOn != null && lot.acquiredOn.slice(0, 7) !== month,
    };
  }
  return {
    from: "LOT",
    exercisedOn: lotAcquiredOnCautious(lot),
    valuePerShare: lot.valueAtAcquisitionPerShare ?? null,
    lotDayDisagrees: false,
  };
}

/** One ISO sale, split by character. */
export interface IsoDisposition {
  readonly lotId: string;
  readonly qualifying: boolean;
  readonly exercise: IsoExerciseOnFile;
  /**
   * The day after the 2nd anniversary of the grant (a month-only grant on its LAST day);
   * `null` = no grant date.
   */
  readonly grantTestFrom: string | null;
  /** The day after the 1st anniversary of the exercise; `null` = no exercise day. */
  readonly exerciseTestFrom: string | null;
  /** `TaxableIncome.nonFicaCompensation` from this sale, ≥ 0. */
  readonly pay: number;
  /** The regular basis of the shares sold, the pay included. */
  readonly basis: number;
  /** Proceeds − basis, ≥ 0. */
  readonly gain: number;
  readonly longTerm: boolean;
  /** The first long-term day of the gain — `null` with no exercise day. */
  readonly longTermFrom: string | null;
  /**
   * `TaxableIncome.amtDispositionAdjustment` — the AMT gain less the regular gain (line 2k;
   * refigures line 13).
   */
  readonly amtDispositionAdjustment: number;
  /** `TaxableIncome.isoDispositionAmtReversal` — the pay reversed out of AMTI, ≤ 0. */
  readonly isoDispositionAmtReversal: number;

  readonly amtLoss?: number;
  readonly said: readonly IsoDispositionSaid[];

  readonly heldFrom?: string | null;

  readonly payFromVest?: { readonly arm: "vest_value" | "vest_value_missing"; readonly vestOn: string };
}

/** One sale of an ISO lot, as the disposition reads it. */
export interface IsoSale {
  /** The sale day, `"Yyyy-mm-dd"`. */
  readonly soldOn: string;
  readonly proceeds: number;
  /** `null` = the whole lot. */
  readonly sharesSold: number | null;
}

const known = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);

/**
 * THE SPLIT. Pure: the lot, the exercise behind the sale (`isoExerciseOnFile`) and the sale →
 * its pay, gain, character and AMT.
 */
export function isoDisposition(lot: IsoDispositionLot, exercise: IsoExerciseOnFile, sale: IsoSale): IsoDisposition {
  const said: IsoDispositionSaid[] = [];
  const proceeds = Math.max(0, sale.proceeds);
  const lotShares = known(lot.shares) && lot.shares > 0 ? lot.shares : null;
  const shares = sale.sharesSold ?? lotShares;

  const strike = known(lot.pricePaidPerShare) ? Math.max(0, lot.pricePaidPerShare) : 0;
  const strikeBasis = shares == null ? 0 : strike * Math.max(0, shares);

  // §422(a)(1) — the two waiting periods, each on its cautious day.
  const grantTestFrom =
    lot.grantedOn == null ? null : heldYearsFrom(monthOnlyDate(lot.grantedOn, lot.grantedMonthOnly, "last"), 2);
  const exerciseTestFrom = exercise.exercisedOn == null ? null : heldYearsFrom(exercise.exercisedOn, 1);
  const qualifying =
    grantTestFrom != null && exerciseTestFrom != null && sale.soldOn >= grantTestFrom && sale.soldOn >= exerciseTestFrom;
  const longTerm = isLongTerm(exercise.exercisedOn, sale.soldOn);
  if (grantTestFrom != null && exerciseTestFrom != null) said.push(ISO_DISPOSITION_SAID.qualifiesFrom);
  if (lot.grantedOn == null) said.push(ISO_DISPOSITION_SAID.grantDateMissing);
  if (exercise.exercisedOn == null) said.push(ISO_DISPOSITION_SAID.exerciseDayMissing);
  if (exercise.lotDayDisagrees) said.push(ISO_DISPOSITION_SAID.exerciseDayDisagrees);

  // The bargain element of the shares sold — known only with a value and a share count.
  const value = exercise.valuePerShare;
  const spread = known(value) && shares != null ? Math.max(0, value - strike) * Math.max(0, shares) : null;

  // ── The pay ──
  let pay = 0;
  if (!qualifying) {
    const priceSpread = Math.max(0, proceeds - strikeBasis);
    if (spread != null) {
      pay = Math.min(spread, priceSpread);
      if (priceSpread < spread) said.push(ISO_DISPOSITION_SAID.lesserOfAssumesLossRecognised);
    } else {
      pay = longTerm ? priceSpread : 0;
      said.push(known(value) ? ISO_DISPOSITION_SAID.shareCountMissing : ISO_DISPOSITION_SAID.valueAtExerciseAsked);
    }
    if (pay > 0) said.push(ISO_DISPOSITION_SAID.disqualifyingPay);
  }

  // ── The regular basis ──
  const stated = known(lot.costBasisTotal) ? lotBasisForShares(lot, sale.sharesSold).basis : null;
  let basis: number;
  if (stated == null) basis = strikeBasis + pay;
  else if (pay === 0) basis = stated;
  else if (stated < strikeBasis) basis = stated + pay;
  else {
    basis = Math.max(stated, strikeBasis + pay);
    if (stated > strikeBasis && stated < strikeBasis + pay) said.push(ISO_DISPOSITION_SAID.statedBasisReadWithPay);
  }
  const gain = Math.max(0, proceeds - basis);

  // ── The AMT — only a preference that entered AMTI in an EARLIER year than the sale is
  // reversed or carried as AMT basis.
  const exerciseYear = exercise.exercisedOn == null ? null : Number(exercise.exercisedOn.slice(0, 4));
  const saleYear = Number(sale.soldOn.slice(0, 4));
  let amtDispositionAdjustment = 0;
  let isoDispositionAmtReversal = 0;
  let amtLoss = 0;
  if (spread != null && exerciseYear != null && exerciseYear < saleYear) {
    if (pay > 0) isoDispositionAmtReversal = -pay;
    // The AMT basis: the regular basis less the pay, plus the bargain element counted.
    const amtBasis = basis - pay + spread;

    const amtGain = Math.max(0, proceeds - amtBasis);
    amtDispositionAdjustment = amtGain - gain || 0; // `|| 0`: never −0
    amtLoss = Math.max(0, amtBasis - proceeds);
  }

  return {
    lotId: lot.id,
    qualifying,
    exercise,
    grantTestFrom,
    exerciseTestFrom,
    pay,
    basis,
    gain,
    longTerm,
    longTermFrom: exercise.exercisedOn == null ? null : longTermFrom(exercise.exercisedOn),
    amtDispositionAdjustment,
    isoDispositionAmtReversal,
    ...(amtLoss > 0 ? { amtLoss } : {}),
    said,
  };
}
