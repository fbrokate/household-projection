/**
 * Estimated Tax Payments — IRC §6654 safe harbor + quarterly payment schedule.
 *
 * Pure functions. No framework/DB deps.
 */

export type QuarterStatus = "paid" | "due_soon" | "overdue" | "upcoming" | "not_due";

export interface QuarterlyPayment {
  quarter: 1 | 2 | 3 | 4;
  dueDate: string; // ISO date (month-day only for display)
  dueDateFull: string; // Full ISO date
  amount: number;
  status: QuarterStatus;
  paidAmount?: number;
}

export interface EstimatedPaymentPlan {
  totalRequired: number;
  quarterlyAmount: number;
  payments: QuarterlyPayment[];
  safeHarborMethod: "100_percent" | "110_percent";
  safeHarborAmount: number;
  remainingObligation: number;
  nextPayment: QuarterlyPayment | null;
  penaltyRisk: boolean;
}

/**
 * Every figure here is federal only. The IRC §6654 safe harbors and the $1,000 de minimis are
 * federal statutory constructs; the 50 states set their own, different rules. Feeding a
 * combined federal+state+city figure into this input produces a safe-harbor number that is
 * wrong in both directions.
 *
 * Use `YearEndProjection.projectedFederalTax` / `projectedFederalWithholding` — NOT
 * `projectedTotalTaxBurden` / `projectedTotalWithholding`.
 */
export interface EstimatedPaymentInput {
  /** *FEDERAL ONLY — `YearEndProjection.projectedFederalTax` (Form 1040 line 24). */
  projectedFederalTax: number;
  /** *FEDERAL ONLY — prior-year `TaxReturn.totalFederalTax`. */
  priorYearTax: number;
  priorYearAGI: number;
  /**
   * Prior-year `TaxReturn.filingStatus`. Only `MARRIED_FILING_SEPARATELY` changes anything —
   * it halves the §6654(d)(1)(C) AGI edge to $75,000. Omit and the $150,000 edge applies.
   */
  priorYearFilingStatus?: string | null;
  /** *FEDERAL ONLY — `YearEndProjection.projectedFederalWithholding`. */
  federalW2Withholding: number;
  /** Payments already made per quarter (1-indexed) */
  paidByQuarter?: Record<number, number>;
  taxYear: number;
  currentDate?: Date;
}

// ── IRC §6654 constants ──
//
// Every value below is Tier 1 (statute, reproduced — not calibrated).

/** IRC §6654(e)(1) — no penalty when the federal balance due is under $1,000. */
export const SECTION_6654_DE_MINIMIS_USD = 1000;

/** IRC §6654(d)(1)(B)(i) — 90% of current-year federal tax. */
export const SECTION_6654_CURRENT_YEAR_PCT = 0.9;

/** IRC §6654(d)(1)(B)(ii) — 100% of prior-year federal tax. */
export const SECTION_6654_PRIOR_YEAR_PCT = 1.0;

/** IRC §6654(d)(1)(C)(i) — 110% when prior-year AGI exceeds the edge below. */
export const SECTION_6654_PRIOR_YEAR_HIGH_AGI_PCT = 1.1;

/** IRC §6654(d)(1)(C)(i) — the prior-year AGI edge that triggers 110%. */
export const SECTION_6654_HIGH_AGI_EDGE_USD = 150000;

/** IRC §6654(d)(1)(C)(i) — the edge is halved for married-filing-separately. */
export const SECTION_6654_HIGH_AGI_EDGE_MFS_USD = 75000;

export const SHOCK_ONLY_FLOOR_USD = 3000;

export const SHOCK_ONLY_RATIO = 0.1;

// ── Constants ──

/** Due dates for quarterly estimated payments (month 1-indexed, day) */
const QUARTER_DATES: Array<{ quarter: 1 | 2 | 3 | 4; month: number; day: number; label: string }> = [
  { quarter: 1, month: 4, day: 15, label: "Apr 15" },
  { quarter: 2, month: 6, day: 15, label: "Jun 15" },
  { quarter: 3, month: 9, day: 15, label: "Sep 15" },
  { quarter: 4, month: 1, day: 15, label: "Jan 15" },
];

// ── IRC §6654 safe-harbor evaluation ──

/**
 * The prior-year harbor, resolved. `method` is `null` when prior-year AGI is unknown — see
 * `computeSafeHarborAmount` for what is assumed in that case.
 */
export interface SafeHarborAmount {
  amount: number;
  method: "100_percent" | "110_percent" | null;
  /** False when prior-year AGI was unavailable and the multiplier was assumed. */
  agiKnown: boolean;
}

/**
 * IRC §6654(d)(1)(B)(ii)/(C) — the prior-year safe-harbor amount.
 *
 * 100% of prior-year federal tax, or 110% when prior-year AGI exceeded $150,000 ($75,000
 * married-filing-separately).
 *
 * When prior-year AGI is unavailable the multiplier cannot be resolved, so this returns the
 * *lower* (100%) figure. That is deliberate and directional: the only sound use of an
 * unresolved harbor is to prove failure — payments below the 100% floor are below the 110%
 * floor too, so failure is certain, while clearing the 100% floor proves nothing.
 */
export function computeSafeHarborAmount(input: {
  /** *FEDERAL ONLY — prior-year `TaxReturn.totalFederalTax`. */
  priorYearTax: number;
  /** Prior-year AGI. `null`/`undefined` when unavailable. */
  priorYearAGI: number | null | undefined;
  /** Prior-year filing status — only `MARRIED_FILING_SEPARATELY` changes the edge. */
  priorYearFilingStatus?: string | null;
}): SafeHarborAmount {
  const { priorYearTax, priorYearAGI, priorYearFilingStatus } = input;

  if (priorYearAGI === null || priorYearAGI === undefined) {
    return {
      amount: Math.round(priorYearTax * SECTION_6654_PRIOR_YEAR_PCT),
      method: null,
      agiKnown: false,
    };
  }

  const edge =
    priorYearFilingStatus === "MARRIED_FILING_SEPARATELY"
      ? SECTION_6654_HIGH_AGI_EDGE_MFS_USD
      : SECTION_6654_HIGH_AGI_EDGE_USD;

  const isHighAGI = priorYearAGI > edge;

  return {
    amount: Math.round(
      priorYearTax *
        (isHighAGI ? SECTION_6654_PRIOR_YEAR_HIGH_AGI_PCT : SECTION_6654_PRIOR_YEAR_PCT),
    ),
    method: isHighAGI ? "110_percent" : "100_percent",
    agiKnown: true,
  };
}

export type SafeHarborVerdict = "protected" | "exposed" | "indeterminate";

export interface SafeHarborLeg {
  passes: boolean;

  requiredPayments: number;
}

export interface SafeHarborPriorYearLeg {
  /** False when no usable prior-year federal tax was supplied. */
  evaluable: boolean;
  passes: boolean;
  requiredPayments: number | null;
  method: SafeHarborAmount["method"];
  agiKnown: boolean;
}

/**
 * Every figure here is federal only. IRC §6654 and its $1,000 de minimis are federal statutory
 * constructs; the 50 states set their own, different rules. Feed
 * `YearEndProjection.projectedFederalTax` / `projectedFederalPayments` — NEVER
 * `projectedTotalTaxBurden` / `projectedTotalWithholding`. A combined figure makes a state-tax
 * household look worse than the law judges it.
 */
export interface SafeHarborInput {
  /** *FEDERAL ONLY — projected current-year federal tax (Form 1040 line 24). */
  projectedFederalTax: number;
  /** *FEDERAL ONLY — projected federal wage withholding + federal estimated payments. */
  projectedFederalPayments: number;
  /** *FEDERAL ONLY — prior-year `TaxReturn.totalFederalTax`. `null` when absent. */
  priorYearFederalTax: number | null;
  /** Prior-year AGI. `null` when absent. */
  priorYearAGI: number | null;
  /** Prior-year `TaxReturn.filingStatus` — only MFS changes the AGI edge. */
  priorYearFilingStatus?: string | null;
}

export interface SafeHarborEvaluation {
  verdict: SafeHarborVerdict;
  projectedFederalTax: number;
  projectedFederalPayments: number;
  /** FEDERAL ONLY. `tax − payments`. Positive = owes at filing, negative = refund. */
  federalBalanceDue: number;
  /** IRC §6654(e)(1). Tests the BALANCE DUE. */
  deMinimis: { passes: boolean; thresholdUsd: number };
  /** IRC §6654(d)(1)(B)(i). Tests PAYMENTS against 90% of CURRENT-year tax. */
  currentYearLeg: SafeHarborLeg;
  /** IRC §6654(d)(1)(B)(ii)/(C). Tests PAYMENTS against 100%/110% of PRIOR-year tax. */
  priorYearLeg: SafeHarborPriorYearLeg;
  /**
   * Smallest payments figure that would make this position provably protected: the lower of
   * the two harbor floors when both are evaluable, otherwise the 90% floor alone. (IRS Topic
   * 306: the taxpayer may use whichever harbor is smaller.)
   *
   * Note this is the *statutory* floor.
   */
  minimumPaymentsToProtect: number;
}

/** Evaluate IRC §6654 underpayment exposure on the projected federal position. */
export function evaluateSafeHarbor(input: SafeHarborInput): SafeHarborEvaluation {
  const {
    projectedFederalTax,
    projectedFederalPayments,
    priorYearFederalTax,
    priorYearAGI,
    priorYearFilingStatus,
  } = input;

  const federalBalanceDue = projectedFederalTax - projectedFederalPayments;

  const deMinimisPasses = federalBalanceDue < SECTION_6654_DE_MINIMIS_USD;

  const currentYearRequired = Math.round(projectedFederalTax * SECTION_6654_CURRENT_YEAR_PCT);
  const currentYearPasses = projectedFederalPayments >= currentYearRequired;

  const priorEvaluable = priorYearFederalTax !== null && priorYearFederalTax > 0;
  const priorHarbor = priorEvaluable
    ? computeSafeHarborAmount({
        priorYearTax: priorYearFederalTax,
        priorYearAGI,
        priorYearFilingStatus,
      })
    : null;
  const priorYearPasses =
    priorHarbor !== null && projectedFederalPayments >= priorHarbor.amount;

  let verdict: SafeHarborVerdict;
  if (deMinimisPasses || currentYearPasses || priorYearPasses) {
    verdict = "protected";
  } else if (!priorEvaluable) {
    verdict = "indeterminate";
  } else {
    verdict = "exposed";
  }

  return {
    verdict,
    projectedFederalTax,
    projectedFederalPayments,
    federalBalanceDue,
    deMinimis: { passes: deMinimisPasses, thresholdUsd: SECTION_6654_DE_MINIMIS_USD },
    currentYearLeg: { passes: currentYearPasses, requiredPayments: currentYearRequired },
    priorYearLeg: {
      evaluable: priorEvaluable,
      passes: priorYearPasses,
      requiredPayments: priorHarbor?.amount ?? null,
      method: priorHarbor?.method ?? null,
      agiKnown: priorHarbor?.agiKnown ?? false,
    },
    minimumPaymentsToProtect:
      priorHarbor !== null
        ? Math.min(currentYearRequired, priorHarbor.amount)
        : currentYearRequired,
  };
}

export function isShockOnlyShortfall(evaluation: SafeHarborEvaluation): boolean {
  return (
    evaluation.federalBalanceDue >= SHOCK_ONLY_FLOOR_USD &&
    evaluation.federalBalanceDue >= SHOCK_ONLY_RATIO * evaluation.projectedFederalTax
  );
}

// ── Computation ──

/**
 * Compute quarterly estimated payment plan. Uses safe harbor (100% or 110% of prior year) to
 * determine required amount.
 */
export function computeEstimatedPayments(input: EstimatedPaymentInput): EstimatedPaymentPlan {
  const {
    projectedFederalTax,
    priorYearTax,
    priorYearAGI,
    priorYearFilingStatus,
    federalW2Withholding,
    paidByQuarter = {},
    taxYear,
    currentDate = new Date(),
  } = input;

  // Safe harbor: 100% of prior year, or 110% above the §6654(d)(1)(C) AGI edge. Single source
  // — see `computeSafeHarborAmount` above.
  const harbor = computeSafeHarborAmount({
    priorYearTax,
    priorYearAGI,
    priorYearFilingStatus,
  });
  const safeHarborAmount = harbor.amount;
  // `method` is only null when AGI is unknown, which this input type does not permit; the 100%
  // branch is the same figure that case resolves to.
  const safeHarborMethod = harbor.method ?? ("100_percent" as const);

  // Required estimated payments = max(projected federal tax, safe harbor) − federal W-2
  // withholding. All three terms are federal only (§6654).
  const totalRequired = Math.max(
    0,
    Math.max(projectedFederalTax, safeHarborAmount) - federalW2Withholding,
  );
  const quarterlyAmount = Math.ceil(totalRequired / 4);

  // Build payment schedule
  const payments: QuarterlyPayment[] = QUARTER_DATES.map(({ quarter, month, day, label }) => {
    const year = quarter === 4 ? taxYear + 1 : taxYear;
    const dueDate = new Date(year, month - 1, day);
    const paid = paidByQuarter[quarter] ?? 0;
    const status = getQuarterStatus(dueDate, currentDate, paid, quarterlyAmount);

    return {
      quarter,
      dueDate: label,
      dueDateFull: dueDate.toISOString().split("T")[0],
      amount: quarterlyAmount,
      status,
      paidAmount: paid > 0 ? paid : undefined,
    };
  });

  // Remaining obligation
  const totalPaid = Object.values(paidByQuarter).reduce((sum, v) => sum + v, 0);
  const remainingObligation = Math.max(0, totalRequired - totalPaid);

  // Next upcoming payment
  const nextPayment = payments.find(p => p.status === "due_soon" || p.status === "upcoming") ?? null;

  // Penalty risk: missed or unpaid quarters before current date
  const penaltyRisk = payments.some(p => p.status === "overdue");

  return {
    totalRequired,
    quarterlyAmount,
    payments,
    safeHarborMethod,
    safeHarborAmount,
    remainingObligation,
    nextPayment,
    penaltyRisk,
  };
}

// ── Helpers ──

function getQuarterStatus(
  dueDate: Date,
  currentDate: Date,
  paidAmount: number,
  requiredAmount: number,
): QuarterStatus {
  if (paidAmount >= requiredAmount * 0.9) return "paid"; // 90% threshold
  const daysUntilDue = (dueDate.getTime() - currentDate.getTime()) / (1000 * 60 * 60 * 24);
  if (daysUntilDue < 0) return "overdue";
  if (daysUntilDue <= 30) return "due_soon";
  if (daysUntilDue <= 90) return "upcoming";
  return "not_due";
}
