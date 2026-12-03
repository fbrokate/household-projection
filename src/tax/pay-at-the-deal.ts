/**
 * Pay at the deal — The tax, what is withheld, the gap, the safe harbor and THE DATE.
 *
 * The moment's withholding block, assembled from figures the PROJECTION produced, never from a
 * side tax calculation. Everything here is FEDERAL.
 */
import { evaluateSafeHarbor, type SafeHarborEvaluation } from "./estimated-payments.js";
import {
  PAY_WITHHOLDING_SAID,
  STATE_WITHHOLDING_SAID,
  payWithholdingGap,
  stateWithholdingGap,
  type FlatRateAnswer,
  type PayWithholdingGap,
  type PayWithholdingTotals,
  type StatePayWithholdingGap,
} from "./supplemental-withholding.js";

export interface DealPayState {
  readonly taxOnPay: number;
  readonly withheld: number | null;
  /** A CA RSU line read the lower 6.6%. */
  readonly caRsuLowerRate: boolean;

  readonly residenceStates?: readonly (string | null)[];
}

/** One pay line landing in a year, as the moment reads it. */
export interface DealPayment {
  readonly id: string;
  /** Month index (`year × 12 + month − 1`). */
  readonly monthIndex: number;
  readonly amount: number;
  /** The person's answer to *"was tax taken out at a flat rate?"* for this line. */
  readonly answer: FlatRateAnswer;
}

/** One year's federal figures from one run of the projection (`ProjectionYear.federalReturn`). */
export interface RunYearFederal {
  /** Form 1040 line 24. */
  readonly totalTax: number;
  /** The Additional Medicare tax inside it. */
  readonly additionalMedicareTax: number;
  /** The year's withholding on pay lines, as the engine computed it. */
  readonly withheldOnPay: PayWithholdingTotals;
}

/**
 * The return for the year BEFORE the deal — `null` when none is on file for exactly that year.
 */
export interface PriorYearReturn {
  readonly taxYear: number;
  readonly totalFederalTax: number | null;
  readonly agi: number | null;
  readonly filingStatus: string | null;
}

/** The moment's withholding block for one calendar year of pay. */
export interface DealPayYear {
  readonly year: number;
  /** Σ the year's pay lines — supplemental wages. */
  readonly pay: number;
  readonly gap: PayWithholdingGap;

  readonly stateGap: StatePayWithholdingGap | null;

  readonly payroll: { readonly socialSecurity: number; readonly medicare: number; readonly additionalMedicare: number };
  /** The installment date of the earliest pay's quarter (ISO `YYYY-MM-DD`). */
  readonly dueOn: string;

  readonly payStates: readonly (string | null)[] | null;
  /** `null` under the W-4 method — the payments cannot be formed. */
  readonly safeHarbor: SafeHarborEvaluation | null;
  /** Whether a return for `year − 1` was on file. */
  readonly priorYearReturnOnFile: boolean;

  readonly said: readonly string[];
}

/**
 * The year's answer when its lines answer differently: one *no* makes the year the W-4
 * method's (nothing but the 37% and ΔW is known); *yes* only when every line said so;
 * otherwise unanswered.
 */
export function yearAnswerOf(answers: readonly FlatRateAnswer[]): FlatRateAnswer {
  if (answers.includes("NO")) return "NO";
  return answers.length > 0 && answers.every((a) => a === "YES") ? "YES" : "UNANSWERED";
}

/** The tax on the pay: Δ Form 1040 line 24 between the two runs. */
export function taxOnPayOf(withPay: RunYearFederal, withoutPay: RunYearFederal): number {
  return withPay.totalTax - withoutPay.totalTax;
}

/**
 * One YEAR of the block. `payments` are the year's pay lines on the row (every one landing in
 * `year`); `withPay` / `withoutPay` the projection's federal figures for that year in the two
 * runs; `prior` the return for `year − 1` exactly, or `null`.
 */
export function dealPayYear(
  year: number,
  payments: readonly DealPayment[],
  withPay: RunYearFederal,
  withoutPay: RunYearFederal,
  prior: PriorYearReturn | null,

  state?: DealPayState,
): DealPayYear {
  const a = withPay.withheldOnPay;
  const b = withoutPay.withheldOnPay;
  const answer = yearAnswerOf(payments.map((p) => p.answer));
  const gap = payWithholdingGap(
    taxOnPayOf(withPay, withoutPay),
    { flatPart: a.flatPart - b.flatPart, mandatoryPart: a.mandatoryPart - b.mandatoryPart },
    answer,
    a.additionalMedicare - b.additionalMedicare,
  );
  const priorOnFile = prior != null && prior.taxYear === year - 1;
  const safeHarbor =
    gap.countsAsPaid == null
      ? null
      : evaluateSafeHarbor({
          projectedFederalTax: withPay.totalTax,
          projectedFederalPayments: withoutPay.totalTax + gap.countsAsPaid,
          priorYearFederalTax: priorOnFile ? prior.totalFederalTax : null,
          priorYearAGI: priorOnFile ? prior.agi : null,
          priorYearFilingStatus: priorOnFile ? prior.filingStatus : null,
        });
  const earliest = Math.min(...payments.map((p) => p.monthIndex));

  const stateGap = state != null && state.withheld != null ? stateWithholdingGap(state.taxOnPay, state.withheld, answer) : null;
  const said: string[] = [
    ...(stateGap == null ? [PAY_WITHHOLDING_SAID.stateSupplemental] : []),
    ...(stateGap != null && state!.caRsuLowerRate ? [STATE_WITHHOLDING_SAID.caRsuLowerRate] : []),
    PAY_WITHHOLDING_SAID.otherSupplementalPay,
    PAY_WITHHOLDING_SAID.otherWagesSameEmployer,
    PAY_WITHHOLDING_SAID.additionalMedicare,
    PAY_WITHHOLDING_SAID.installmentDue,
    PAY_WITHHOLDING_SAID.balanceDue,
    PAY_WITHHOLDING_SAID.w4BeforeYearEnd,
  ];
  if (answer === "UNANSWERED") said.push(PAY_WITHHOLDING_SAID.flatRateAssumed);
  if (answer === "NO") said.push(PAY_WITHHOLDING_SAID.w4Method);
  if (safeHarbor != null) said.push(PAY_WITHHOLDING_SAID.safeHarborBasis);
  if (safeHarbor?.verdict === "exposed") said.push(PAY_WITHHOLDING_SAID.safeHarborExposedIsProjection);
  if (!priorOnFile) said.push(PAY_WITHHOLDING_SAID.safeHarborNoPriorReturn);
  return {
    year,
    pay: payments.reduce((s, p) => s + p.amount, 0),
    gap,
    stateGap,
    payroll: {
      socialSecurity: a.socialSecurity - b.socialSecurity,
      medicare: a.medicare - b.medicare,
      additionalMedicare: a.additionalMedicare - b.additionalMedicare,
    },
    dueOn: installmentDueDate(year, Number.isFinite(earliest) ? earliest - year * 12 + 1 : 12),
    payStates: state?.residenceStates ?? null,
    safeHarbor,
    priorYearReturnOnFile: priorOnFile,
    said,
  };
}

/** ── The date ────────────────────────────────────── */

/**
 * The §6654(c)(2) required-installment date for income that lands in `month`
 * (1–12) of `year`: Jan–Mar → 15 Apr · Apr–May → 15 Jun · Jun–Aug → 15 Sep ·
 * Sep–Dec → 15 Jan of the next year; rolled to the next business day past a
 * Saturday, Sunday or legal holiday (§7503). ISO `YYYY-MM-DD`.
 */
export function installmentDueDate(year: number, month: number): string {
  const [y, m] =
    month <= 3 ? [year, 4] : month <= 5 ? [year, 6] : month <= 8 ? [year, 9] : [year + 1, 1];
  let d = new Date(Date.UTC(y, m - 1, 15));
  while (!isBusinessDay(d)) d = new Date(d.getTime() + 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** §7503 — not a Saturday, Sunday or a legal holiday that can touch a 15th. */
function isBusinessDay(d: Date): boolean {
  const dow = d.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  // DC Emancipation Day (16 April): on a Saturday it is observed Friday 15th; on a Sunday,
  // Monday 17th.
  if (m === 4) {
    const em = new Date(Date.UTC(d.getUTCFullYear(), 3, 16)).getUTCDay();
    const observed = em === 6 ? 15 : em === 0 ? 17 : 16;
    if (day === observed) return false;
  }
  // Martin Luther King Jr. Day — the third Monday of January (15th–21st).
  if (m === 1 && dow === 1 && day >= 15 && day <= 21) return false;
  return true;
}
