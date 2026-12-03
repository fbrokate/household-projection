/**
 * What an employer withholds from supplemental pay — FEDERAL ONLY.
 *
 * Pay at the deal — RSUs that vest and settle, the spread of an NSO exercise, options the
 * buyer cashes out, a signing bonus — is supplemental wages. Two rates govern its federal
 * income-tax withholding.
 *
 *   · the optional flat rate — the third-lowest bracket rate, 22% — which an
 *     employer MAY use instead of the W-4 (aggregate) method;
 *   · the mandatory rate — the highest bracket rate, 37% — on every dollar
 *     of supplemental wages above $1,000,000 from one employer in one calendar
 *     year, whatever method the employer otherwise uses.
 *
 * Both are tied to the bracket rates of IRC §1(j), which P.L. 119-21 (§70101) made permanent,
 * so both continue past 2025.
 */
import { FICA, getAdjustedSSWageBase } from "./tax-data.js";

/** One dated row of the federal supplemental-withholding rules. */
export interface SupplementalWithholdingRow {
  /** The first calendar year the row governs; it holds until a later row. */
  readonly fromYear: number;
  /** The optional flat rate — the 3rd-lowest bracket rate. */
  readonly flatRate: number;
  /** The mandatory rate above the threshold — the top bracket rate. */
  readonly mandatoryRate: number;
  /**
   * Supplemental wages from ONE employer in ONE calendar year above which the mandatory rate
   * applies. Not indexed.
   */
  readonly mandatoryThresholdUsd: number;
  /**
   * The wages an employer pays an employee in the year above which it withholds the 0.9%
   * Additional Medicare tax, whatever the filing status (§3102(f)(1)) — not the return's
   * threshold (§3101(b)(2): $200k / $250k / $125k). Not indexed.
   */
  readonly additionalMedicareWithholdingThresholdUsd: number;
  readonly authority: string;
  /** The day the row was re-read against its authority (ISO date). */
  readonly verifiedOn: string;
}

/**
 * The dated table. 2018 is TCJA's first year (22% / 37%; before it 25% / 39.6%, which no
 * projection year reaches). P.L. 119-21 made the §1(j) rates permanent, so the 2018 row holds
 * for every later year until a new law adds a row here.
 */
export const SUPPLEMENTAL_WITHHOLDING_BY_YEAR: readonly SupplementalWithholdingRow[] = [
  {
    fromYear: 2018,
    flatRate: 0.22,
    mandatoryRate: 0.37,
    mandatoryThresholdUsd: 1_000_000,
    additionalMedicareWithholdingThresholdUsd: 200_000,
    authority:
      "Treas. Reg. §31.3402(g)-1(a)(2) and (a)(7)(iii)(F); IRC §1(j)(2) rates, made permanent by P.L. 119-21 §70101; IRC §3102(a), (f)(1)",
    verifiedOn: "2026-10-09",
  },
];

/**
 * The row that governs `year`, or `null` before the table's first year (no projection year
 * reaches one — a caller that gets `null` withholds the figure).
 */
export function supplementalWithholdingRules(year: number): SupplementalWithholdingRow | null {
  let found: SupplementalWithholdingRow | null = null;
  for (const row of SUPPLEMENTAL_WITHHOLDING_BY_YEAR) {
    if (row.fromYear <= year && (found == null || row.fromYear > found.fromYear)) found = row;
  }
  return found;
}

/** What one supplemental payment has withheld from it, by rate. */
export interface SupplementalWithholding {
  /** The part at the optional flat rate — taken only where the employer uses it. */
  readonly flatPart: number;
  /** The part at the mandatory rate (above the threshold) — taken whatever the method. */
  readonly mandatoryPart: number;
  /** `flatPart + mandatoryPart` — the whole withholding under the flat-rate method. */
  readonly total: number;
}

/**
 * The one function — the federal withholding on `amount` of supplemental pay, when
 * `paidBefore` of supplemental pay from the SAME employer has already been paid in the same
 * calendar year. The mandatory rate takes every dollar past the threshold; the flat rate takes
 * the rest.
 */
export function supplementalWithholding(
  amount: number,
  year: number,
  paidBefore = 0,
): SupplementalWithholding {
  const rules = supplementalWithholdingRules(year);
  if (rules == null || !(amount > 0)) return { flatPart: 0, mandatoryPart: 0, total: 0 };
  const before = Math.max(0, paidBefore);
  const roomUnderThreshold = Math.max(0, rules.mandatoryThresholdUsd - before);
  const atFlat = Math.min(amount, roomUnderThreshold);
  const atMandatory = amount - atFlat;
  const flatPart = atFlat * rules.flatRate;
  const mandatoryPart = atMandatory * rules.mandatoryRate;
  return { flatPart, mandatoryPart, total: flatPart + mandatoryPart };
}

/** The flat rate itself, for a reader that states a rate rather than a figure. */
export function supplementalFlatRate(year: number): number | null {
  return supplementalWithholdingRules(year)?.flatRate ?? null;
}

/** ── Several payments in one year ─────────────────────────────────────── */

/** One supplemental payment in a calendar year. */
export interface SupplementalPayment {
  /** The caller's key for the payment — returned as given. */
  readonly id: string;
  /**
   * WHO pays it. The $1,000,000 counts per employer: payments with the same key share it. A
   * payment whose employer is not known carries a key of its own — counting it apart takes
   * less withholding, the cautious side.
   */
  readonly employerKey: string;
  /**
   * Month index (`year × 12 + month − 1`) — payments count toward the threshold in this order.
   */
  readonly monthIndex: number;
  readonly amount: number;
}

/**
 * Each payment's withholding when several are paid in `year`: per employer, in month order
 * (ties in the order given), each counting what that employer paid before it.
 */
export function withholdingByPayment(
  payments: readonly SupplementalPayment[],
  year: number,
): Map<string, SupplementalWithholding> {
  const order = payments.map((p, i) => ({ p, i })).sort((a, b) => a.p.monthIndex - b.p.monthIndex || a.i - b.i);
  const paidByEmployer = new Map<string, number>();
  const out = new Map<string, SupplementalWithholding>();
  for (const { p } of order) {
    const before = paidByEmployer.get(p.employerKey) ?? 0;
    out.set(p.id, supplementalWithholding(p.amount, year, before));
    paidByEmployer.set(p.employerKey, before + Math.max(0, p.amount));
  }
  return out;
}

/** ── Payroll withholding on the pay ────────── */

/** The employee FICA and Additional Medicare an employer withholds on one payment. */
export interface PayrollWithholding {
  readonly socialSecurity: number;
  readonly medicare: number;

  readonly additionalMedicare: number;
}

/**
 * The employee FICA (§3101(a), (b)(1)) and the Additional Medicare tax (§3102(f)(1)) withheld
 * from `amount` of wages paid to an earner who has already been paid `wagesBefore` this year.
 * The rates and the Social Security wage base are `tax-data.ts`'s — the ones
 * `computeAnnualTax` taxes with — read, never restated. ΔW = 0.9% × [max(0, M + P − 200k) −
 * max(0, M − 200k)].
 */
export function payrollWithholding(amount: number, year: number, wagesBefore = 0): PayrollWithholding {
  const rules = supplementalWithholdingRules(year);
  if (rules == null || !(amount > 0)) return { socialSecurity: 0, medicare: 0, additionalMedicare: 0 };
  const before = Math.max(0, wagesBefore);
  const after = before + amount;
  const base = getAdjustedSSWageBase(year);
  const t = rules.additionalMedicareWithholdingThresholdUsd;
  return {
    socialSecurity: FICA.ssRate * Math.max(0, Math.min(base, after) - Math.min(base, before)),
    medicare: FICA.medicareRate * amount,
    additionalMedicare: FICA.additionalMedicareRate * (Math.max(0, after - t) - Math.max(0, before - t)),
  };
}

/** One pay line in a year, as the year's withholding reads it. */
export interface PayLineForWithholding extends SupplementalPayment {
  /** WHOSE wages they are — the payroll withholding counts per earner. */
  readonly earnerKey: string;
}

/** The withholding on one pay line: income tax by method, and payroll. */
export interface PayLineWithholding {
  readonly incomeTax: SupplementalWithholding;
  readonly payroll: PayrollWithholding;
}

export function withholdingOnPayLines(
  lines: readonly PayLineForWithholding[],
  year: number,
  wagesBeforeOf: (earnerKey: string) => number,
): Map<string, PayLineWithholding> {
  const incomeTax = withholdingByPayment(lines, year);
  const order = lines.map((p, i) => ({ p, i })).sort((a, b) => a.p.monthIndex - b.p.monthIndex || a.i - b.i);
  const wages = new Map<string, number>();
  const out = new Map<string, PayLineWithholding>();
  for (const { p } of order) {
    const before = wages.get(p.earnerKey) ?? wagesBeforeOf(p.earnerKey);
    out.set(p.id, { incomeTax: incomeTax.get(p.id)!, payroll: payrollWithholding(p.amount, year, before) });
    wages.set(p.earnerKey, before + Math.max(0, p.amount));
  }
  return out;
}

/**
 * A year's withholding on pay, summed — what `ProjectionYear.federalReturn.withheldOnPay`
 * publishes.
 */
export interface PayWithholdingTotals {
  /** The income tax at the flat 22% (taken under the flat-rate method only). */
  readonly flatPart: number;
  /** The income tax at the mandatory 37% (taken whatever the method). */
  readonly mandatoryPart: number;
  readonly socialSecurity: number;
  readonly medicare: number;
  readonly additionalMedicare: number;
}

export const NO_PAY_WITHHOLDING: PayWithholdingTotals = {
  flatPart: 0,
  mandatoryPart: 0,
  socialSecurity: 0,
  medicare: 0,
  additionalMedicare: 0,
};

export function sumPayWithholding(all: Iterable<PayLineWithholding>): PayWithholdingTotals {
  let flatPart = 0;
  let mandatoryPart = 0;
  let socialSecurity = 0;
  let medicare = 0;
  let additionalMedicare = 0;
  for (const w of all) {
    flatPart += w.incomeTax.flatPart;
    mandatoryPart += w.incomeTax.mandatoryPart;
    socialSecurity += w.payroll.socialSecurity;
    medicare += w.payroll.medicare;
    additionalMedicare += w.payroll.additionalMedicare;
  }
  return { flatPart, mandatoryPart, socialSecurity, medicare, additionalMedicare };
}

/** ── The answer and the band ───────────────────────────────────── */

export type FlatRateStatedAnswer = "YES" | "NO" | "NOT_SURE";

/** The answer as the rules read it: *not sure* is no answer. */
export type FlatRateAnswer = "YES" | "NO" | "UNANSWERED";

export function flatRateAnswerOf(stated: FlatRateStatedAnswer | null | undefined): FlatRateAnswer {
  return stated === "YES" ? "YES" : stated === "NO" ? "NO" : "UNANSWERED";
}

/** The withholding the engine CREDITS as tax paid for pay delivered as shares. */
export function creditedWithholding(w: PayLineWithholding, answer: FlatRateAnswer): number {
  const incomeTax = answer === "NO" ? w.incomeTax.mandatoryPart : w.incomeTax.total;
  return incomeTax + w.payroll.socialSecurity + w.payroll.medicare + w.payroll.additionalMedicare;
}

/** How a pay's withholding was read. */
export type WithholdingBasis = "flat_rate_stated" | "flat_rate_assumed" | "w4_method";

/** The withholding gap on one year's pay — every figure federal. */
export interface PayWithholdingGap {
  readonly answer: FlatRateAnswer;
  readonly basis: WithholdingBasis;
  /** Δ Form 1040 line 24 between the run with the pay and without it. */
  readonly taxOnPay: number;
  /** The income tax the flat-rate method takes; `null` under the W-4 method (not ours). */
  readonly withheld: number | null;
  /** The part at the mandatory 37% — known whatever the method. */
  readonly mandatoryWithheld: number;
  /**
   * The employer's 0.9% Additional Medicare withholding on the pay — known whatever the
   * method.
   */
  readonly additionalMedicareWithheld: number;
  /** Δline 24 − the income tax withheld − ΔW, floored at 0; `null` under the W-4 method. */
  readonly dueFromPay: number | null;
  /** Withholding above the tax on the pay — stated ONLY when the person said *yes*. */
  readonly excessWithheld: number | null;
  /**
   * The withholding this pay counts as PAID toward the year's tax (the safe
   * harbor's payments): *yes* → all of it; unanswered → no more than the tax on
   * the pay (an excess on a guessed fact is never counted, decision 5); *no* →
   * `null`.
   */
  readonly countsAsPaid: number | null;
}

export function payWithholdingGap(
  taxOnPay: number,
  withholding: Pick<SupplementalWithholding, "flatPart" | "mandatoryPart">,
  answer: FlatRateAnswer,
  additionalMedicareWithheld = 0,
): PayWithholdingGap {
  if (answer === "NO") {
    return {
      answer,
      basis: "w4_method",
      taxOnPay,
      withheld: null,
      mandatoryWithheld: withholding.mandatoryPart,
      additionalMedicareWithheld,
      dueFromPay: null,
      excessWithheld: null,
      countsAsPaid: null,
    };
  }
  const withheld = withholding.flatPart + withholding.mandatoryPart;
  const covered = withheld + additionalMedicareWithheld;
  const short = taxOnPay - covered;
  return {
    answer,
    basis: answer === "YES" ? "flat_rate_stated" : "flat_rate_assumed",
    taxOnPay,
    withheld,
    mandatoryWithheld: withholding.mandatoryPart,
    additionalMedicareWithheld,
    dueFromPay: Math.max(0, short),
    excessWithheld: answer === "YES" && short < 0 ? -short : null,
    countsAsPaid: answer === "YES" ? covered : Math.min(covered, Math.max(0, taxOnPay)),
  };
}

/**
 * The placeholder keys for what the moment SAYS rather than computes. Each key names its slot.
 */
export const PAY_WITHHOLDING_SAID = {
  /** The state's own supplemental withholding is not computed. */
  stateSupplemental: "pay_at_deal.withholding.state_not_computed",
  /**
   * No*: the employer's W-4-method withholding is not ours; only the mandatory 37% part is
   * known.
   */
  w4Method: "pay_at_deal.withholding.w4_method_not_computed",
  /**
   * Unanswered: the flat rate is assumed (the common case, and the larger gap above the band).
   */
  flatRateAssumed: "pay_at_deal.withholding.flat_rate_assumed",
  /** Other supplemental pay from the same employer this year is not counted. */
  otherSupplementalPay: "pay_at_deal.withholding.other_supplemental_pay_not_counted",
  /** The safe harbor's basis: the year's tax without this pay is taken as already paid. */
  safeHarborBasis: "pay_at_deal.safe_harbor.basis_tax_without_pay_paid",
  /** `exposed` is a projection on that basis, never the proof. */
  safeHarborExposedIsProjection: "pay_at_deal.safe_harbor.exposed_is_a_projection",
  /** No return for the year before the deal: the rule is stated without a number. */
  safeHarborNoPriorReturn: "pay_at_deal.safe_harbor.no_prior_year_return",
  /** The installment date of the deal's quarter. */
  installmentDue: "pay_at_deal.due.installment_date",
  /** Extra W-4 withholding before 31 December counts as paid evenly through the year. */
  w4BeforeYearEnd: "pay_at_deal.due.extra_withholding_before_year_end",
  /**
   * The employer withholds 0.9% Additional Medicare above $200,000 of its wages (§3102(f));
   * counted as withheld.
   */
  additionalMedicare: "pay_at_deal.withholding.additional_medicare_withheld",
  /** The earner's other wages are taken as paid by the same employer. */
  otherWagesSameEmployer: "pay_at_deal.withholding.other_wages_same_employer",
  /** The year's balance is due 15 April of the next year (§6151), beside the installment date. */
  balanceDue: "pay_at_deal.due.balance_due_15_april",
} as const;

/** What kind of supplemental pay a state's rate is read for. */
export type StateSupplementalPayKind = "OPTION" | "BONUS" | "RSU" | "OTHER";

/** One dated row of a state's supplemental withholding. */
export interface StateSupplementalRow {
  readonly stateCode: string;
  readonly rate: number;
  readonly appliesTo: readonly StateSupplementalPayKind[];
  /** The first calendar year the row governs. */
  readonly fromYear: number;
  /**
   * The last calendar year it governs; `null` = until a later row. A rate published for one
   * year holds that year only.
   */
  readonly toYear: number | null;
  /** The citation token alone. */
  readonly source: string;
  readonly verifiedOn: string;
}

/**
 * The state table. A CA RSU vest is not named in DE 44, so it reads the LOWER rate (6.6%),
 * which shows the larger gap, said (`STATE_WITHHOLDING_SAID`.caRsuLowerRate). NY's rate is the
 * 2026 table's: 2027 on is said, not computed, until its row is read.
 */
export const STATE_SUPPLEMENTAL_WITHHOLDING: readonly StateSupplementalRow[] = [
  // EDD DE 44: 10.23% on bonuses and stock options.
  { stateCode: "CA", rate: 0.1023, appliesTo: ["OPTION", "BONUS"], fromYear: 2026, toYear: 2026, source: "EDD DE 44 Rev 52 (4-26)", verifiedOn: "2026-10-10" },
  // EDD DE 44: 6.6% on other supplemental wages — and an RSU, which DE 44 does not name.
  { stateCode: "CA", rate: 0.066, appliesTo: ["RSU", "OTHER"], fromYear: 2026, toYear: 2026, source: "EDD DE 44 Rev 52 (4-26)", verifiedOn: "2026-10-10" },
  // NYS-50-T-NYS: 11.70% on supplemental wages paid separately, 1 Jan – 31 Dec 2026.
  { stateCode: "NY", rate: 0.117, appliesTo: ["OPTION", "BONUS", "RSU", "OTHER"], fromYear: 2026, toYear: 2026, source: "NYS-50-T-NYS (2026)", verifiedOn: "2026-10-10" },
];

/** The keys the state's line says. */
export const STATE_WITHHOLDING_SAID = {
  /**
   * slots: { rate, optionRate } — read through `caRsuLowerRateSlots`, never stored on the said
   * entry — a CA RSU is not named in DE 44, so the lower 6.6% is read: the larger gap.
   */
  caRsuLowerRate: "pay_at_deal.withholding.state_ca_rsu_lower_rate",
} as const;

/**
 * The CA RSU line's two rates, from the one source — `{rate}` the RSU row's, `{optionRate}`
 * the option row's, both for the pay's own year, as fractions (the renderer passes them
 * through the one percent formatter). `null` when either row is missing for the year: the line
 * does not speak.
 */
export function caRsuLowerRateSlots(year: number): { readonly rate: number; readonly optionRate: number } | null {
  const rsu = stateSupplementalRate("CA", "RSU", year);
  const option = stateSupplementalRate("CA", "OPTION", year);
  return rsu == null || option == null ? null : { rate: rsu.rate, optionRate: option.rate };
}

/** The state's rate for one kind of pay in one year, or `null` (said, not computed). */
export function stateSupplementalRate(
  stateCode: string | null,
  kind: StateSupplementalPayKind,
  year: number,
): StateSupplementalRow | null {
  const s = stateCode?.trim().toUpperCase();
  if (!s) return null;
  return (
    STATE_SUPPLEMENTAL_WITHHOLDING.find(
      (r) => r.stateCode === s && r.appliesTo.includes(kind) && r.fromYear <= year && (r.toYear == null || year <= r.toYear),
    ) ?? null
  );
}

/** The state's withholding gap on one year's pay. */
export interface StatePayWithholdingGap {
  readonly answer: FlatRateAnswer;
  /** Δ the state's tax between the run with the pay and without it. */
  readonly taxOnPay: number;
  /** The state's flat withholding; `null` under the W-4 method (not ours). */
  readonly withheld: number | null;
  /** max(0, tax on the pay − withheld); `null` under the W-4 method. */
  readonly dueFromPay: number | null;
  /** Withholding above the tax on the pay — stated ONLY on *yes*. */
  readonly excessWithheld: number | null;
}

export function stateWithholdingGap(taxOnPay: number, withheld: number, answer: FlatRateAnswer): StatePayWithholdingGap {
  if (answer === "NO") return { answer, taxOnPay, withheld: null, dueFromPay: null, excessWithheld: null };
  const short = taxOnPay - withheld;
  return {
    answer,
    taxOnPay,
    withheld,
    dueFromPay: Math.max(0, short),
    excessWithheld: answer === "YES" && short < 0 ? -short : null,
  };
}
