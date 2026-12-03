/**
 * Qualified Business Income (QBI) Deduction — IRC Section 199A
 *
 * Allows a deduction of up to 20% of qualified business income from pass-through entities and
 * sole proprietorships. Subject to W-2 wage limitation and SSTB (Specified Service Trade or
 * Business) rules above certain income thresholds.
 *
 * no framework deps, pure functions only.
 */

import type { FilingStatus } from "./tax-data.js";

// ── Constants ──

/**
 * § 199A threshold amount (`start`) and the top of its phase-in range (`end`), by year and
 * filing status.
 */
const QBI_THRESHOLDS: Record<number, Record<string, { start: number; end: number }>> = {
  2024: {
    SINGLE: { start: 191950, end: 241950 },
    MARRIED_FILING_JOINTLY: { start: 383900, end: 483900 },
    MARRIED_FILING_SEPARATELY: { start: 191950, end: 241950 },
    HEAD_OF_HOUSEHOLD: { start: 191950, end: 241950 },
    QUALIFYING_WIDOW: { start: 191950, end: 241950 },
  },
  2025: {
    SINGLE: { start: 197300, end: 247300 },
    MARRIED_FILING_JOINTLY: { start: 394600, end: 494600 },
    MARRIED_FILING_SEPARATELY: { start: 197300, end: 247300 },
    HEAD_OF_HOUSEHOLD: { start: 197300, end: 247300 },
    QUALIFYING_WIDOW: { start: 197300, end: 247300 },
  },
  2026: {
    SINGLE: { start: 201750, end: 276750 },
    MARRIED_FILING_JOINTLY: { start: 403500, end: 553500 },
    MARRIED_FILING_SEPARATELY: { start: 201775, end: 276775 },
    HEAD_OF_HOUSEHOLD: { start: 201750, end: 276750 },
    QUALIFYING_WIDOW: { start: 201750, end: 276750 },
  },
};

/** The latest year the table has — Read from the table. */
const QBI_LATEST_YEAR = Math.max(...Object.keys(QBI_THRESHOLDS).map(Number));
const DEFAULT_CPI_RATE = 0.025;

/** QBI deduction rate */
const QBI_RATE = 0.20;

export interface QBIInput {
  /** Qualified business income (from self-employment, partnerships, S-corps) */
  qualifiedBusinessIncome: number;
  /** W-2 wages paid by the qualified business (for wage limitation) */
  qualifiedBusinessW2Wages: number;
  /** Is this a Specified Service Trade or Business? (law, medicine, consulting, etc.) */
  isSSTB: boolean;
  /** Taxable income BEFORE QBI deduction (after standard/itemized deduction) */
  taxableIncomeBeforeQBI: number;
  /**
   * The return's net capital gain per §1(h), qualified dividends included — what
   * §199A(a)(1)(B) takes out of taxable income before the 20% overall limit. Required: a
   * caller that omits it would cap the deduction too high for a household whose income is
   * mostly gains.
   */
  netCapitalGain: number;
  /** Filing status */
  filingStatus: FilingStatus;

  taxYear: number;
}

export interface QBIResult {
  /** The QBI deduction amount */
  deduction: number;
  /** Whether the deduction was limited by the phase-out */
  wasLimited: boolean;
  /** The phase-out percentage applied (0 = no phase-out, 1 = fully phased out) */
  phaseOutPercentage: number;
  /** The basic 20% of QBI amount before any limitations */
  basicAmount: number;
  /** The W-2 wage limitation amount (50% of W-2 wages) */
  wageLimitAmount: number;
}

// ── Core Computation ──

/**
 * Compute the Section 199A QBI deduction.
 *
 * Simplified rules:
 * 1. Basic deduction = 20% of QBI
 * 2. The overall limit (§199A(a)(1)(B)): never more than 20% × (taxable income
 *    before the QBI deduction − net capital gain), floored at 0 —
 *    `qbiOverallLimit`. It read 100% of taxable income, with no capital
 *    gain taken out in an earlier version.
 * 3. Below threshold: no limitations
 * 4. Above threshold for non-SSTB: limited to greater of (a) 50% of W-2 wages, or (b) 25% of W-2 wages + 2.5% of UBIA (we use just 50% W-2 for simplicity)
 * 5. Above threshold for SSTB: deduction phases out completely
 * 6. In phase-out range: partial limitation applied
 */
export function computeQBIDeduction(input: QBIInput): QBIResult {
  const { qualifiedBusinessIncome, qualifiedBusinessW2Wages, isSSTB, taxableIncomeBeforeQBI, filingStatus, taxYear } = input;
  const overallLimit = qbiOverallLimit(taxableIncomeBeforeQBI, input.netCapitalGain);

  // No QBI = no deduction
  if (qualifiedBusinessIncome <= 0) {
    return { deduction: 0, wasLimited: false, phaseOutPercentage: 0, basicAmount: 0, wageLimitAmount: 0 };
  }

  const basicAmount = qualifiedBusinessIncome * QBI_RATE;
  const wageLimitAmount = qualifiedBusinessW2Wages * 0.5;

  // Get thresholds for the year
  const thresholds = getQBIThresholds(filingStatus, taxYear);
  const { start, end } = thresholds;

  // Below threshold: full deduction, no limitations
  if (taxableIncomeBeforeQBI <= start) {
    const deduction = Math.min(basicAmount, overallLimit);
    return { deduction, wasLimited: false, phaseOutPercentage: 0, basicAmount, wageLimitAmount };
  }

  // Above full phase-out threshold
  if (taxableIncomeBeforeQBI >= end) {
    if (isSSTB) {
      // SSTB: fully phased out above threshold
      return { deduction: 0, wasLimited: true, phaseOutPercentage: 1, basicAmount, wageLimitAmount };
    }
    // Non-SSTB: limited to lesser of basic amount or W-2 wage limitation
    const deduction = Math.min(basicAmount, wageLimitAmount, overallLimit);
    return { deduction, wasLimited: wageLimitAmount < basicAmount, phaseOutPercentage: 0, basicAmount, wageLimitAmount };
  }

  // In phase-out range
  const phaseOutPercentage = (taxableIncomeBeforeQBI - start) / (end - start);

  if (isSSTB) {
    // SSTB: QBI itself is reduced by phase-out percentage, then 20% applied
    const reducedQBI = qualifiedBusinessIncome * (1 - phaseOutPercentage);
    const reducedDeduction = reducedQBI * QBI_RATE;
    const deduction = Math.min(reducedDeduction, overallLimit);
    return { deduction, wasLimited: true, phaseOutPercentage, basicAmount, wageLimitAmount };
  }

  // Non-SSTB: phase in the W-2 wage limitation Deduction = basicAmount - (phaseOutPercentage *
  // (basicAmount - wageLimitAmount))
  const reduction = phaseOutPercentage * Math.max(0, basicAmount - wageLimitAmount);
  const limitedDeduction = basicAmount - reduction;
  const deduction = Math.min(Math.max(0, limitedDeduction), overallLimit);
  return { deduction, wasLimited: reduction > 0, phaseOutPercentage, basicAmount, wageLimitAmount };
}

// ── Helpers ──

/**
 * THE §199A OVERALL LIMIT: 20% × (taxable income before the QBI deduction − net capital gain),
 * floored at 0. It binds wherever QBI exceeds taxable income before the deduction less the net
 * capital gain — so EVERY household whose only income is SE income, and any household whose
 * taxable income is mostly qualified dividends or long-term gains.
 */
export function qbiOverallLimit(taxableIncomeBeforeQBI: number, netCapitalGain: number): number {
  return QBI_RATE * Math.max(0, taxableIncomeBeforeQBI - Math.max(0, netCapitalGain));
}

function getQBIThresholds(filingStatus: FilingStatus, taxYear: number): { start: number; end: number } {
  // Use known year data if available
  if (QBI_THRESHOLDS[taxYear]?.[filingStatus]) {
    return QBI_THRESHOLDS[taxYear][filingStatus];
  }

  // CPI-inflate from latest known year
  const latestData = QBI_THRESHOLDS[QBI_LATEST_YEAR][filingStatus];
  const yearsOut = taxYear - QBI_LATEST_YEAR;
  const factor = Math.pow(1 + DEFAULT_CPI_RATE, yearsOut);

  return {
    start: Math.round(latestData.start * factor),
    end: Math.round(latestData.end * factor),
  };
}
