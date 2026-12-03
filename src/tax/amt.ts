/**
 * Alternative Minimum Tax (AMT) — IRC Section 55
 *
 * The AMT is a parallel tax system that disallows certain deductions (SALT, certain itemized
 * deductions) and adds back preference items (ISO exercise gains, certain depreciation).
 * Taxpayers pay the greater of regular tax or AMT.
 *
 * no framework deps, pure functions only.
 */

import {
  DEFAULT_CPI_RATE,
  getCapitalGainsBrackets,
  inflateFromYear,
  type FilingStatus,
  type TaxBracket,
} from "./tax-data.js";

// ── Constants ──

/** AMT exemption amounts by year and filing status (§55(d)(1)) */
const AMT_EXEMPTIONS: Record<number, Record<string, number>> = {
  2024: {
    SINGLE: 85700,
    MARRIED_FILING_JOINTLY: 133300,
    MARRIED_FILING_SEPARATELY: 66650,
    HEAD_OF_HOUSEHOLD: 85700,
    QUALIFYING_WIDOW: 133300,
  },
  2025: {
    SINGLE: 88100,
    MARRIED_FILING_JOINTLY: 137000,
    MARRIED_FILING_SEPARATELY: 68500,
    HEAD_OF_HOUSEHOLD: 88100,
    QUALIFYING_WIDOW: 137000,
  },

  2026: {
    SINGLE: 90100,
    MARRIED_FILING_JOINTLY: 140200,
    MARRIED_FILING_SEPARATELY: 70100,
    HEAD_OF_HOUSEHOLD: 90100,
    QUALIFYING_WIDOW: 140200,
  },
};

/** AMT exemption phase-out thresholds (§55(d)(2)); the rate per dollar is `amtPhaseOutRate` */
const AMT_PHASE_OUT_THRESHOLDS: Record<number, Record<string, number>> = {
  2024: {
    SINGLE: 609350,
    MARRIED_FILING_JOINTLY: 1218700,
    MARRIED_FILING_SEPARATELY: 609350,
    HEAD_OF_HOUSEHOLD: 609350,
    QUALIFYING_WIDOW: 1218700,
  },
  2025: {
    SINGLE: 626350,
    MARRIED_FILING_JOINTLY: 1252700,
    MARRIED_FILING_SEPARATELY: 626350,
    HEAD_OF_HOUSEHOLD: 626350,
    QUALIFYING_WIDOW: 1252700,
  },

  2026: {
    SINGLE: 500000,
    MARRIED_FILING_JOINTLY: 1000000,
    MARRIED_FILING_SEPARATELY: 500000,
    HEAD_OF_HOUSEHOLD: 500000,
    QUALIFYING_WIDOW: 1000000,
  },
};

/**
 * AMT rate breakpoint (26% below, 28% above), §55(b)(1)(A) — see the correction note above for
 * 2024/2025
 */
const AMT_RATE_BREAKPOINTS: Record<number, Record<string, number>> = {
  2024: {
    SINGLE: 232600,
    MARRIED_FILING_JOINTLY: 232600,
    MARRIED_FILING_SEPARATELY: 116300,
    HEAD_OF_HOUSEHOLD: 232600,
    QUALIFYING_WIDOW: 232600,
  },

  2025: {
    SINGLE: 239100,
    MARRIED_FILING_JOINTLY: 239100,
    MARRIED_FILING_SEPARATELY: 119550,
    HEAD_OF_HOUSEHOLD: 239100,
    QUALIFYING_WIDOW: 239100,
  },

  2026: {
    SINGLE: 244500,
    MARRIED_FILING_JOINTLY: 244500,
    MARRIED_FILING_SEPARATELY: 122250,
    HEAD_OF_HOUSEHOLD: 244500,
    QUALIFYING_WIDOW: 244500,
  },
};

/**
 * The first and last years the three tables above publish. Read from the tables, never
 * restated.
 */
const AMT_FIRST_YEAR = Math.min(...Object.keys(AMT_EXEMPTIONS).map(Number));
const AMT_LATEST_YEAR = Math.max(...Object.keys(AMT_EXEMPTIONS).map(Number));

const PRE_TABLE_BASE_YEAR = 2025;
const PRE_TABLE_DEFLATOR = 0.025;

/** AMT tax rates */
const AMT_LOW_RATE = 0.26;
const AMT_HIGH_RATE = 0.28;

/**
 * Phase-out rate (§55(d)(3)): the exemption falls by this much per dollar of AMTI over the
 * threshold. 25 cents through 2025; 50 cents from 2026, by P.L. 119-21 §70107
 * (§55(d)(4)(A)(iii)). Permanent — no year after 2026 returns to 25%.
 */
const P_L_119_21_FIRST_YEAR = 2026;
export function amtPhaseOutRate(taxYear: number): number {
  return taxYear >= P_L_119_21_FIRST_YEAR ? 0.5 : 0.25;
}

export interface AMTInput {
  /** Regular taxable income (after standard/itemized deduction) */
  regularTaxableIncome: number;
  /** Regular federal income tax (before credits) */
  regularTax: number;
  /** SALT deduction claimed (added back for AMT if itemizing) */
  saltDeducted: number;
  /** State/local tax refund from prior year (if any) */
  stateRefundIncluded: number;

  isoExerciseGains: number;

  amtDispositionAdjustment?: number;
  /**
   * Other AMT preference items (certain depreciation, tax-exempt interest from private
   * activity bonds, etc.)
   */
  otherPreferenceItems: number;
  /** Deduction method used */
  deductionMethod: "standard" | "itemized";
  /** Itemized deductions total (needed to compute add-backs) */
  itemizedTotal: number | null;
  /** Standard deduction amount (added back if used, since AMT doesn't allow it) */
  standardDeduction: number;
  /**
   * Long-term capital gain and qualified dividends that take the 0/15/20% schedule — Form 6251
   * line 13, the Qualified Dividends and Capital Gain Tax Worksheet's line 4. Part III
   * (§55(b)(3)) keeps them on those rates inside AMT. A 28%-rate gain (§1202, collectibles) is
   * NOT part of this amount: Part III leaves it in the AMT ordinary part (line 16 takes only
   * the adjusted net capital gain). Default 0 — no Part III, the flat computation.
   */
  longTermGainAndQualifiedDividends?: number;
  /**
   * REGULAR ordinary taxable income — the worksheet's line 5 "as figured for the regular tax",
   * i.e. regular taxable income less the net capital gain.
   */
  regularOrdinaryTaxable?: number;

  regularLine27?: number;
  /** Filing status */
  filingStatus: FilingStatus;

  taxYear: number;
  /**
   * The inflation rate for a year after the last published row — THE SAME rate the caller
   * inflates the regular brackets with (`computeAnnualTax` passes its own).
   */
  cpiRate?: number;
}

export interface AMTResult {
  /** AMT liability (amount by which AMT exceeds regular tax, or 0) */
  amtLiability: number;
  /** AMT exemption amount (before phase-out) */
  amtExemption: number;
  /** AMT exemption after phase-out */
  amtExemptionAfterPhaseOut: number;
  /** Alternative Minimum Taxable Income (AMTI) */
  amti: number;
  /** Tentative minimum tax */
  tentativeMinimumTax: number;
  /** Whether AMT was triggered */
  isAMTTriggered: boolean;
  /** The year's phase-out threshold (§55(d)(2)) the exemption was reduced from */
  phaseOutThreshold: number;
  /** The year's phase-out rate per dollar over the threshold (§55(d)(3)) */
  phaseOutRate: number;
  /** The year's 28% breakpoint on the AMT base (§55(b)(1)(A)) */
  rateBreakpoint: number;
}

/** The year's three published AMT amounts and its phase-out rate. */
export interface AMTYearConstants {
  exemption: number;
  phaseOutThreshold: number;
  phaseOutRate: number;
  rateBreakpoint: number;
}

/**
 * The AMT constants for a filing status and year: the published row when the year has one;
 * otherwise the LAST published row inflated at the caller's `cpiRate` (the same
 * `inflateFromYear` the regular brackets use).
 */
export function getAMTYearConstants(
  filingStatus: FilingStatus,
  taxYear: number,
  cpiRate: number = DEFAULT_CPI_RATE,
): AMTYearConstants {
  return {
    exemption: amtAmount(AMT_EXEMPTIONS, filingStatus, taxYear, cpiRate),
    phaseOutThreshold: amtAmount(AMT_PHASE_OUT_THRESHOLDS, filingStatus, taxYear, cpiRate),
    phaseOutRate: amtPhaseOutRate(taxYear),
    rateBreakpoint: amtAmount(AMT_RATE_BREAKPOINTS, filingStatus, taxYear, cpiRate),
  };
}

// ── Core Computation ──

/**
 * Compute the Alternative Minimum Tax.
 *
 * Steps:
 * 1. Start with regular taxable income
 * 2. Add back AMT adjustments (SALT, standard deduction, etc.)
 * 3. Add preference items (ISO gains, etc.)
 * 4. = AMTI (Alternative Minimum Taxable Income)
 * 5. Subtract AMT exemption (with the year's phase-out rate)
 * 6. Tentative Minimum Tax = the lower of the flat 26%/28% computation on the
 *    whole AMT base (Form 6251 line 39) and Part III (lines 12–38), which keeps
 *    long-term gain and qualified dividends on their 0/15/20% rates (§55(b)(3))
 * 7. AMT liability = max(0, tentativeMinTax - regularTax)
 */
export function computeAMT(input: AMTInput): AMTResult {
  const {
    regularTaxableIncome,
    regularTax,
    saltDeducted,
    stateRefundIncluded,
    isoExerciseGains,
    otherPreferenceItems,
    deductionMethod,
    standardDeduction,
    filingStatus,
    taxYear,
  } = input;
  const cpiRate = input.cpiRate ?? DEFAULT_CPI_RATE;
  const preferential = Math.max(0, input.longTermGainAndQualifiedDividends ?? 0);
  const regularOrdinaryTaxable = Math.max(
    0,
    input.regularOrdinaryTaxable ?? regularTaxableIncome - preferential,
  );

  // ── Step 1-3: Compute AMTI ──
  let amti = regularTaxableIncome;

  // Add back standard deduction (AMT doesn't allow it) OR add back SALT if itemizing (SALT is
  // not deductible under AMT)
  if (deductionMethod === "standard") {
    // Standard deduction is not allowed under AMT — add it back
    amti += standardDeduction;
  } else {
    // Itemized: add back SALT deduction (not allowed under AMT) Subtract any state refund
    // already included in income (avoid double-counting)
    amti += Math.max(0, saltDeducted - stateRefundIncluded);
  }

  // Add preference items
  amti += isoExerciseGains;
  amti += otherPreferenceItems;

  amti += input.amtDispositionAdjustment ?? 0;

  // ── Step 4-5: AMT Exemption with phase-out ──
  const constants = getAMTYearConstants(filingStatus, taxYear, cpiRate);
  const baseExemption = constants.exemption;
  const { phaseOutThreshold, phaseOutRate, rateBreakpoint } = constants;

  let exemption = baseExemption;
  if (amti > phaseOutThreshold) {
    const reduction = (amti - phaseOutThreshold) * phaseOutRate;
    exemption = Math.max(0, baseExemption - reduction);
  }

  const amtBase = Math.max(0, amti - exemption);

  // ── Step 6: Tentative minimum tax — the lower of flat and Part III ──
  const flatTentativeMinimumTax = flatAMTRates(amtBase, rateBreakpoint);
  const partIIITentativeMinimumTax =
    preferential > 0
      ? partIIITax({
          amtBase,
          preferential,
          regularOrdinaryTaxable,
          line27: input.regularLine27 ?? regularOrdinaryTaxable,
          rateBreakpoint,
          cgBrackets: getCapitalGainsBrackets(filingStatus, taxYear, cpiRate),
        })
      : null;
  // Form 6251 line 40: the smaller of line 38 (Part III) and line 39 (flat).
  const tentativeMinimumTax =
    partIIITentativeMinimumTax === null
      ? flatTentativeMinimumTax
      : Math.min(partIIITentativeMinimumTax, flatTentativeMinimumTax);

  // ── Step 7: AMT = max(0, tentative - regular) ──
  const amtLiability = Math.max(0, tentativeMinimumTax - regularTax);

  return {
    amtLiability,
    amtExemption: baseExemption,
    amtExemptionAfterPhaseOut: exemption,
    amti,
    tentativeMinimumTax,
    isAMTTriggered: amtLiability > 0,
    phaseOutThreshold,
    phaseOutRate,
    rateBreakpoint,
  };
}

/**
 * The exclusion-items-only form of an AMT input (§53(d)(1)(B)(ii)): the deferral items
 * removed, and line 13 back to the REGULAR preferential income (with no dual-basis adjustment
 * there is nothing to refigure). `regularPreferential` is the caller's — the input itself
 * carries line 13 already refigured.
 */
export function exclusionItemsOnlyInput(input: AMTInput, regularPreferential: number): AMTInput {
  // Cloned, then assigned: the three keys already exist on the clone, so the result's keys and
  // their order are the spread form's exactly.
  const exclusionOnly = { ...input };
  exclusionOnly.isoExerciseGains = 0;
  exclusionOnly.amtDispositionAdjustment = 0;
  exclusionOnly.longTermGainAndQualifiedDividends = regularPreferential;
  return exclusionOnly;
}

export function minimumTaxCreditGenerated(amtLiability: number, exclusionItemsOnlyAmt: number): number {
  return Math.max(0, amtLiability - Math.max(0, exclusionItemsOnlyAmt));
}

export function minimumTaxCreditUsed(
  available: number,
  regularTaxAfterCredits: number,
  tentativeMinimumTax: number,
): number {
  if (!(available > 0)) return 0;
  return Math.min(available, Math.max(0, regularTaxAfterCredits - tentativeMinimumTax));
}

/** The year's credit, as the year's final tax result states it. */
export interface MinimumTaxCreditYear {
  /** Credit this year's AMT created (carried to the next year). */
  readonly creditGenerated: number;
  /** Credit used against this year's regular tax. */
  readonly creditUsed: number;
}

export function carryMinimumTaxCredit(before: number, year: MinimumTaxCreditYear): number {
  return Math.max(0, before - year.creditUsed + year.creditGenerated);
}

/** The AMT result with the year's minimum tax credit — `TaxResult.amt`. */
export interface AMTResultWithCredit extends AMTResult, MinimumTaxCreditYear {}

/**
 * Where the opening credit is read on a filed return (`TaxReturnLineItem`, federal): Form
 * 8801's carryforward to the next year (line 26) under CREDIT, and the year's AMT (Form 6251
 * line 11; Schedule 2 line 2) under TAX. ONE statement of both keys — the parser's prompt
 * registers them from here.
 */
export const MINIMUM_TAX_RETURN_KEYS = {
  carryforward: { section: "CREDIT", canonicalKey: "minimum_tax_credit_carryforward" },
  amt: { section: "TAX", canonicalKey: "alternative_minimum_tax" },
} as const;

/** One federal line of a filed return, as `openingMinimumTaxCredit` reads it. */
export interface ReturnLineForCredit {
  readonly section: string;
  readonly jurisdiction: string;
  readonly canonicalKey: string;
  readonly amount: number;
}

/** Why an opening credit is what it is — each a placeholder sentence the moment reads. */
export type OpeningCreditBasis =
  /** The return for the plan's prior year gives a carryforward, an AMT, or both. */
  | "PRIOR_YEAR_RETURN"
  /** No return at or before the prior year, or one that shows neither line: $0, said. */
  | "NOT_GIVEN"
  /**
   * Only an OLDER return shows a credit or an AMT: $0, said — a year the plan does not run may
   * have used it.
   */
  | "RETURN_NOT_PRIOR_YEAR";

export interface OpeningMinimumTaxCredit {
  readonly amount: number;
  readonly basis: OpeningCreditBasis;
  /** Form 8801 line 26 on the prior-year return (0 when absent). */
  readonly carryforward: number;
  /** Form 6251 line 11 on the prior-year return (0 when absent) — counted whole as credit. */
  readonly priorYearAmt: number;
}

/**
 * The credit carried in — $0 Unless the return gives it. Into the plan's first year S comes
 * the credit Form 8801 for year S−1 carried forward (line 26) PLUS the AMT that return paid
 * (Form 6251 line 11: S−1's own AMT becomes credit in S, on S's Form 8801). Read from the
 * return for S−1 ONLY: an older return's figures may have been used in a year the plan does
 * not run, so they read $0 and are said. `latest` is the household's most recent federal
 * return for a year ≤ S−1. A missing fact is never filled with a favourable guess (decision
 * 5).
 */
export function openingMinimumTaxCredit(
  latest: { readonly taxYear: number; readonly lineItems: readonly ReturnLineForCredit[] } | null,
  planFirstYear: number,
): OpeningMinimumTaxCredit {
  const none = (basis: OpeningCreditBasis): OpeningMinimumTaxCredit => ({
    amount: 0,
    basis,
    carryforward: 0,
    priorYearAmt: 0,
  });
  if (latest == null) return none("NOT_GIVEN");
  const amountOf = (k: { section: string; canonicalKey: string }) => {
    const l = latest.lineItems.find(
      (x) => x.jurisdiction === "FEDERAL" && x.section === k.section && x.canonicalKey === k.canonicalKey,
    );
    return l != null && l.amount > 0 ? l.amount : 0;
  };
  const carryforward = amountOf(MINIMUM_TAX_RETURN_KEYS.carryforward);
  const priorYearAmt = amountOf(MINIMUM_TAX_RETURN_KEYS.amt);
  if (carryforward + priorYearAmt <= 0) return none("NOT_GIVEN");
  if (latest.taxYear !== planFirstYear - 1) return none("RETURN_NOT_PRIOR_YEAR");
  return { amount: carryforward + priorYearAmt, basis: "PRIOR_YEAR_RETURN", carryforward, priorYearAmt };
}

/** `amtHeadroom`'s answer, in the shape of `bracket-headroom.ts`'s `ThresholdProximity`. */
export interface AMTHeadroom {
  /**
   * Dollars of further ISO bargain element this year before AMT starts; 0 when AMT is already
   * due.
   */
  readonly headroom: number;
  /** The regular tax the TMT is measured against. */
  readonly regularTax: number;
  /** The TMT at the input as given (no further bargain element). */
  readonly tentativeMinimumTaxNow: number;
}

/** THE HEADROOM — How much bargain element this YEAR before AMT starts. */
export function amtHeadroom(input: AMTInput): AMTHeadroom {
  const tmtAt = (x: number) =>
    computeAMT({ ...input, isoExerciseGains: input.isoExerciseGains + x }).tentativeMinimumTax;
  const regularTax = input.regularTax;
  const tentativeMinimumTaxNow = tmtAt(0);
  if (tentativeMinimumTaxNow >= regularTax) return { headroom: 0, regularTax, tentativeMinimumTaxNow };
  let lo = 0;
  let hi = Math.max(1, regularTax / AMT_LOW_RATE);
  while (tmtAt(hi) < regularTax) hi *= 2;
  for (let i = 0; i < 200 && hi - lo > 1e-9; i++) {
    const mid = (lo + hi) / 2;
    if (tmtAt(mid) <= regularTax) lo = mid;
    else hi = mid;
  }
  return { headroom: lo, regularTax, tentativeMinimumTaxNow };
}

// ── Helpers ──

/** §55(b)(1)(A): 26% of the base up to the breakpoint, 28% above (Form 6251 lines 18 and 39). */
function flatAMTRates(base: number, rateBreakpoint: number): number {
  if (base <= rateBreakpoint) return base * AMT_LOW_RATE;
  return rateBreakpoint * AMT_LOW_RATE + (base - rateBreakpoint) * AMT_HIGH_RATE;
}

/**
 * Form 6251 Part III, lines 12–38 (§55(b)(3)) — the tax on the AMT base with the adjusted net
 * capital gain kept on its 0/15/20% schedule.
 *
 * The bands are placed against regular ordinary taxable income (lines 20 and 27: "the amount
 * from line 5 of the Qualified Dividends and Capital Gain Tax Worksheet … as figured for the
 * regular tax"), NOT against the AMT ordinary part on line 17. So when the gain fits inside
 * the AMT base it is taxed exactly as it is for regular tax, and the AMT is 26%/28% on the AMT
 * ordinary part less the regular tax on ordinary income.
 *
 * Lines 14/15/35–37 (unrecaptured §1250 gain at 25%) are not carried: the engine has no §1250
 * input, so line 15 = line 13 and line 22 = line 16.
 */
function partIIITax(p: {
  amtBase: number;
  preferential: number;
  regularOrdinaryTaxable: number;
  /** Form 6251 line 27 — defaults to line 20 at the call. */
  line27: number;
  rateBreakpoint: number;
  cgBrackets: readonly TaxBracket[];
}): number {
  const zeroRateMax = p.cgBrackets.find((b) => b.rate === 0)?.max ?? 0;
  const fifteenRateMax = p.cgBrackets.find((b) => b.rate === 0.15)?.max ?? Infinity;

  const line16 = Math.min(p.amtBase, p.preferential); // gain inside the AMT base
  const line17 = p.amtBase - line16; // the AMT ordinary part
  const line18 = flatAMTRates(line17, p.rateBreakpoint);

  const line20 = p.regularOrdinaryTaxable;
  const line21 = Math.max(0, zeroRateMax - line20);
  const line22 = line16;
  const line23 = Math.min(line21, line22);
  const line24 = line22 - line23;
  const line28 = line21 + p.line27; // line 26 (= line 21) + line 27
  const line29 = Math.max(0, fifteenRateMax - line28);
  const line30 = Math.min(line24, line29);
  const line31 = line30 * 0.15;
  const line33 = line22 - (line23 + line30);
  const line34 = line33 * 0.2;

  return line18 + line31 + line34;
}

/**
 * One AMT amount for a filing status and year. A published row is returned as printed; a later
 * year inflates the LAST published row at the caller's `cpiRate` with the regular brackets'
 * own `inflateFromYear`.
 */
function amtAmount(
  table: Record<number, Record<string, number>>,
  filingStatus: FilingStatus,
  taxYear: number,
  cpiRate: number,
): number {
  const published = table[taxYear]?.[filingStatus];
  if (published) return published;
  if (taxYear < AMT_FIRST_YEAR) {
    const base = table[PRE_TABLE_BASE_YEAR][filingStatus];
    return Math.round(base * Math.pow(1 + PRE_TABLE_DEFLATOR, taxYear - PRE_TABLE_BASE_YEAR));
  }
  return inflateFromYear(table[AMT_LATEST_YEAR][filingStatus], AMT_LATEST_YEAR, taxYear, cpiRate);
}
