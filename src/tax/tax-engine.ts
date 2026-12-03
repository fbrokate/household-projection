/** Tax Engine — Pure-function US tax calculator. */

import {
  type FilingStatus,
  type TaxBracket,
  type StateTaxRule,
  type ExemptionCreditRule,
  NIIT_RATE,
  NIIT_THRESHOLD,
  FICA,
  SELF_EMPLOYMENT,
  SS_TAXATION_THRESHOLDS,
  STATE_TAX_RULES,
  CITY_TAX_RULES,
  CHILD_TAX_CREDIT,
  TAX_DATA_LATEST_YEAR,
  getFederalBrackets,
  getStandardDeduction,
  getChildTaxCreditPerChild,
  getRefundableChildTaxCreditCap,
  saltCap,
  getCapitalGainsBrackets,
  getAdjustedBrackets,
  memoInflated,
  getAdjustedSSWageBase,
  inflateToYear,
  DEFAULT_CPI_RATE,
  NY_RECAPTURE_AGI_FLOOR,
  NY_RECAPTURE_FORM_A_STOP,
  NY_RECAPTURE_PHASE_IN_DENOM,
  nyRecaptureFor,
  type NyRecaptureGroup,
  type StateScheduleGroup,
} from "./tax-data.js";
import { computeQBIDeduction, type QBIResult } from "./qbi-deduction.js";
import {
  computeAMT,
  exclusionItemsOnlyInput,
  minimumTaxCreditGenerated,
  minimumTaxCreditUsed,
  type AMTInput,
  type AMTResultWithCredit,
} from "./amt.js";
import { section1202StateAddBack } from "./section-1202.js";
import { stateWageAddBack } from "./pre-tax-deductions.js";
import {
  capitalLossCarryover,
  capitalLossSaid,
  capitalLossStateAddBack,
  hasCapitalLossCarry,
  netInvestmentCapitalTerm,
  netCapitalLosses,
  NO_CAPITAL_LOSS_CARRY,
  type CapitalLossCarry,
  type CapitalLossNetting,
  type CapitalLossResult,
} from "./capital-loss.js";
import {
  allocateYearIncome,
  isMoveYear,
  planYearResidency,
  RESIDENCY_COPY,
  type MoveMonthSide,
  unverifiedHigherSay,
  type MovePlan,
  type ResidencyOutcome,
  type ResidencyPlan,
  type ResidencySay,
  type TaxedPeriod,
  type YearResidency,
} from "./part-year-residency.js";
import {
  datedPayOf,
  executeSourcedPay,
  planSourcedPay,
  type SourcedPayLine,
  type SourcedPayOutcome,
} from "./equity-sourcing.js";

// ── Input / Output Types ──

export interface TaxDependents {
  childrenUnder17: number;
  childrenAge17Plus: number;
}

export interface ItemizedDeductions {
  mortgageInterest: number;
  /**
   * State and local taxes (income + property). Subject to the § 164(b)(6)–(7) cap — `saltCap`.
   */
  saltPaid: number;
  charitableGiving: number;
  /** Medical expenses — only amount exceeding 7.5% of AGI is deductible */
  medicalExpenses: number;
  otherItemized: number;
}

export interface TaxableIncome {
  w2Wages: number;
  selfEmploymentIncome: number;
  rentalIncome: number;
  /**
   * ORDINARY investment income — interest, non-qualified dividends, REIT distributions. Taxed
   * at ordinary rates. See `qualifiedDividends` for the half that is not.
   */
  investmentIncome: number;
  shortTermCapitalGains: number;
  longTermCapitalGains: number;

  /**
   * Capital losses realised this YEAR, by character (§1211, §1222), in dollars, ≥ 0 — a sale
   * below its basis, shares that became worthless (§165(g): sold on the last day of the year),
   * the basis an installment contract leaves unrecovered at its resolution. NEVER inside
   * `shortTermCapitalGains` / `longTermCapitalGains`: Step 2 nets them by character and the
   * loss reaches AGI only as the §1211(b) allowance. A negative gain field is read as a loss
   * of its character the same way. Optional and 0 by default.
   */
  shortTermCapitalLoss?: number;
  longTermCapitalLoss?: number;
  /**
   * Losses on stock the plan reads as §1244 STOCK (the person's own YES on the lot's
   * `section1244Answer`), by character, ≥ 0 — ordinary up to the year's cap (§1244(b):
   * $50,000, $100,000 joint), the rest a capital loss. Never also in `shortTermCapitalLoss` /
   * `longTermCapitalLoss`. Default absent.
   */
  section1244Loss?: { readonly shortTerm: number; readonly longTerm: number };
  /**
   * The capital-loss carryforward from earlier years (§1212(b)), by character. The projection
   * carries it across years (decision 7) off each year's `TaxResult.capitalLoss`. Default
   * absent = none.
   */
  capitalLossCarryforward?: CapitalLossCarry;
  /**
   * Qualified dividends (§1(h)(11)) — taxed on the preferential schedule, stacked on top of
   * ordinary income exactly like a long-term capital gain.
   *
   * This field did not exist, so every dividend a caller had was taxed at ordinary rates. The
   * projection engine estimates 2% of the taxable pool as investment income every year of a
   * 40-year horizon and had nowhere to put the qualified part; it over-taxed every household
   * with a taxable balance.
   *
   * It is NOT folded into `longTermCapitalGains`, because the two are not interchangeable
   * outside the federal preferential schedule: several states give capital gains a deduction
   * or a lower rate that qualified dividends do not get, and `computeStateTax` reads the gain
   * figure alone. Optional, so the dozens of existing call sites keep their meaning unchanged.
   */
  qualifiedDividends?: number;
  pensionIncome: number; // distributions from tax-deferred accounts
  socialSecurityBenefits: number;
  rothWithdrawals: number; // tax-free, but affects provisional income calc
  otherIncome: number;
  dependents?: TaxDependents;
  /** Itemized deduction amounts — when provided, engine uses max(standard, itemized) */
  itemizedDeductions?: ItemizedDeductions;
  /**
   * QBI eligible income (for Section 199A deduction) — defaults to selfEmploymentIncome if not
   * set
   */
  qualifiedBusinessIncome?: number;
  /** W-2 wages paid by qualified business (for 50% wage limitation) */
  qualifiedBusinessW2Wages?: number;
  /** Is the qualified business a Specified Service Trade or Business? */
  isSSTB?: boolean;
  /** The per-person split of `w2Wages` and `selfEmploymentIncome`. */
  earners?: readonly EarnerIncome[];
  /**
   * Pre-tax retirement contributions taken out of INCOME-TAX wages this year — elective
   * deferrals to an employer plan (§402(g)) and a deductible traditional IRA contribution
   * (§219), in dollars, ≥ 0.
   */
  electiveDeferrals?: number;
  /**
   * §125 Cafeteria-plan and §132(f) PAYROLL DEDUCTIONS — Out of AGI *AND* Out of the FICA wage
   * base, in dollars, ≥ 0.
   *
   * The second channel, and it exists because `electiveDeferrals` could not express this. A
   * 401(k) deferral leaves income-tax wages but stays Social Security and Medicare wages
   * (§3121(v)(1)(A)); an employee's §125 salary reduction — health/dental/vision premiums, an
   * FSA, an HSA contribution made *through payroll* — and a §132(f) qualified transportation
   * benefit leave both (§3121(a)(5)(G), §125(a); §132(f)(4)).
   */
  section125Deductions?: number;

  /** The ISO bargain element — An AMT preference, no regular income. */
  isoBargainElement?: number;
  /**
   * The disposition adjustment — Form 6251 line 2k, and only it. The AMT gain less the regular
   * gain on a sale, signed: an ISO share's AMT basis is its value at exercise, so a sale in a
   * later year carries a negative adjustment. Enters AMTI, and Step 7d refigures line 13 by
   * it.
   */
  amtDispositionAdjustment?: number;
  /**
   * The minimum tax credit available this YEAR, in dollars, ≥ 0 — what earlier years' deferral
   * AMT left. Used up to the regular tax less the year's other credits less the TMT; never
   * against NIIT. The projection carries it across years. Default 0.
   */
  minimumTaxCreditAvailable?: number;

  nonFicaCompensation?: number;
  /**
   * The AMT reversal of a later-YEAR disqualifying sale — AMTI ONLY, in dollars, ≤ 0. When ISO
   * shares whose bargain element entered AMTI in an earlier year are sold in a disqualifying
   * disposition, the regular tax counts that spread again as pay (`nonFicaCompensation`); the
   * AMT already did, so Form 6251 line 2k carries it back out.
   */
  isoDispositionAmtReversal?: number;
  /**
   * SECTION 1202 GAIN — THE 28%-RATE CLASS, in dollars, ≥ 0. The part of a qualified sale's
   * gain INSIDE the per-issuer cap that a 50% or 75% tier does not exclude. It is a long-term
   * gain taxed at the regular rates but never above 28% (§1(h)(1)(A)(ii), (F)): the Schedule D
   * Tax Worksheet in Step 4. In AGI and in net investment income. NOT inside
   * `longTermCapitalGains` — it is not adjusted net capital gain, and Form 6251 Part III
   * leaves it on line 17.
   */
  section1202Gain?: number;
  /**
   * THE §1202 EXCLUDED GAIN, in dollars, ≥ 0 — out of gross income, AGI and NIIT (§1202(a),
   * §1411(c)). Carried ONLY for the states: a state that does not conform (or is not verified
   * as conforming) adds it back to its base (`section1202StateAddBack`, Step 7). No AMT
   * preference for stock acquired after 27 Sep 2010 (§57(a)(7) as amended), so Step 7d never
   * reads it.
   */
  section1202ExcludedGain?: number;
  /**
   * The year's residences when they are not one state all YEAR. Read by Steps 7 and 7b only,
   * through the pure planner in `part-year-residency.ts`; the federal steps never read it.
   */
  residency?: YearResidency;
  /**
   * The year's equity pay, dated and named by its lot. Each line is PART of `w2Wages`, never
   * added to it. Read by Step 7 only: the state the work was done in taxes its share
   * (`equity-sourcing.ts`), and in a move year the line is dated into the residency planner.
   */
  sourcedPay?: readonly SourcedPayLine[];
}

/** One person's share of a household's wages and self-employment income. */
export interface EarnerIncome {
  memberId?: string;
  w2Wages: number;
  selfEmploymentIncome: number;
  /**
   * This earner's own §125/§132(f) payroll deductions — see
   * `TaxableIncome.section125Deductions`. Their FICA wage base is `w2Wages −
   * section125Deductions`, and their §1402(b) SE room grows by the same amount because the
   * wage base it is measured against is FICA wages.
   */
  section125Deductions?: number;
}

/** A non-negative, finite dollar figure; anything else is 0. */
function nonNegative(value: number | undefined): number {
  return value != null && Number.isFinite(value) && value > 0 ? value : 0;
}

export interface StateBaseFacts {
  readonly dependents: number;
  readonly share: number;
  readonly wages: { readonly electiveDeferrals: number; readonly section125Deductions: number };
}

const NO_STATE_BASE_FACTS: StateBaseFacts = {
  dependents: 0,
  share: 1,
  wages: { electiveDeferrals: 0, section125Deductions: 0 },
};

/**
 * The year's facts a state's base reads: dependents (both ages) and the pre-tax payroll
 * amounts.
 */
function stateBaseFactsOf(income: TaxableIncome): StateBaseFacts {
  const d = income.dependents;
  const dependents = d == null ? 0 : Math.floor(nonNegative(d.childrenUnder17) + nonNegative(d.childrenAge17Plus));
  return {
    dependents,
    share: 1,
    wages: { electiveDeferrals: preTaxDeferrals(income), section125Deductions: section125(income) },
  };
}

/** `TaxableIncome.electiveDeferrals`, never negative, never NaN. */
function preTaxDeferrals(income: TaxableIncome): number {
  return nonNegative(income.electiveDeferrals);
}

/** `TaxableIncome.section125Deductions`, never negative, never NaN. */
function section125(income: TaxableIncome): number {
  return nonNegative(income.section125Deductions);
}

/** One earner's FICA wage base: gross W-2 wages less their own §125 reduction. */
function ficaWagesOf(e: EarnerIncome): number {
  return Math.max(0, e.w2Wages - nonNegative(e.section125Deductions));
}

/**
 * The earners the payroll arithmetic runs over: `income.earners` plus, when those entries do
 * not account for the household totals, one more earner for the remainder. With no `earners`,
 * the household is one earner (the historical path).
 */
function payrollEarners(income: TaxableIncome): EarnerIncome[] {
  if (!income.earners || income.earners.length === 0) {
    return [
      {
        w2Wages: income.w2Wages,
        selfEmploymentIncome: income.selfEmploymentIncome,
        section125Deductions: section125(income),
      },
    ];
  }
  const list = income.earners.map((e) => ({ ...e }));
  const w2Rest = income.w2Wages - list.reduce((s, e) => s + e.w2Wages, 0);
  const seRest = income.selfEmploymentIncome - list.reduce((s, e) => s + e.selfEmploymentIncome, 0);
  // A sub-cent residue is floating-point noise from summing the same amounts twice.
  if (Math.abs(w2Rest) > 0.005 || Math.abs(seRest) > 0.005) {
    // The remainder earner carries the §125 the named entries do not account for — never zero,
    // or a household-level deduction would silently lose its FICA effect the moment the split
    // was incomplete.
    const s125Rest =
      section125(income) - list.reduce((s, e) => s + nonNegative(e.section125Deductions), 0);
    list.push({
      w2Wages: w2Rest,
      selfEmploymentIncome: seRest,
      section125Deductions: Math.max(0, s125Rest),
    });
  }
  return list;
}

export interface TaxCredits {
  /**
   * The child tax credit for children under 17, after the phase-out (which reaches this part
   * first).
   */
  childTaxCredit: number;
  /**
   * § 24(h)(4) — $500 for each dependent the year counts who is not under 17, after the
   * phase-out. Never refundable.
   */
  otherDependentCredit: number;
  /**
   * The credits available against the regular tax: the two parts above. `max(0, tax − this)`
   * is the tax limit.
   */
  totalCredits: number;
  /**
   * § 24(d) — the REFUNDABLE part (Form 8812's additional child tax credit), paid beyond the
   * tax: min(the credit the tax limit left unused; the per-child cap × children under 17; 15%
   * × (earned − $2,500)). Subtracted AFTER the tax limit, so `federalIncomeTax` may go below
   * zero by it — a refund.
   */
  refundableChildTaxCredit: number;
}

export interface TaxResult {
  federalIncomeTax: number;
  ficaTax: number; // Regular employee FICA (SS + Medicare + additional Medicare on WAGES — Form 8959 Part I)
  additionalMedicareTax: number; // Form 8959 line 18 → Schedule 2 line 11: Part I + Part II (this IS on Form 1040)
  /**
   * `additionalMedicareTax` by part (their sum): `wages` is Part I (line 7,
   * §3101(b)(2) — withheld by the employer, inside `ficaTax`); `selfEmployment` is Part II
   * (line 13, §1401(b)(2) — never withheld, never inside `ficaTax`).
   */
  additionalMedicareParts: { readonly wages: number; readonly selfEmployment: number };
  selfEmploymentTax: number;
  niit: number;
  stateTax: number;
  cityTax: number;
  credits: TaxCredits;
  qbiDeduction: QBIResult;

  amt: AMTResultWithCredit;
  totalTax: number; // All taxes including payroll FICA
  /**
   * FEDERAL ONLY. Total federal tax as it lands on Form 1040 line 24: federal income tax after
   * credits + AMT (Form 6251) + Additional Medicare (Form 8959) + self-employment tax (Sch.
   * SE) + NIIT (Form 8960).
   *
   * Excludes regular employee FICA (SS + basic Medicare) — payroll taxes are not reconciled on
   * the 1040. Excludes state and city tax — they do not appear on a federal return at all.
   */
  federalTotalTax: number;
  /**
   * FEDERAL + STATE + CITY. The household's whole income-tax burden: `federalTotalTax +
   * stateTax + cityTax`. Still excludes regular employee FICA (see `totalTax` for the
   * everything-in figure).
   *
   * This is the right answer for "what do I pay in income tax overall" — total-burden
   * displays, total effective rate, cross-jurisdiction comparisons. It is the WRONG answer for
   * anything federal-statutory.
   *
   * Renamed from `form1040Tax` : state and city tax do not appear on Form 1040, so
   * the old name asserted something false about its own contents and invited federal-only
   * consumers to bind to it.
   */
  totalIncomeTaxBurden: number;
  /** `federalTotalTax / totalGross`. */
  effectiveFederalRate: number;
  /** `(stateTax + cityTax) / totalGross`. */
  effectiveStateRate: number;
  /** `totalIncomeTaxBurden / totalGross` — the all-jurisdiction effective rate. */
  effectiveTotalRate: number;
  marginalFederalRate: number;
  /**
   * The sub-national marginal rate — state + any county/local rate the state's rule applies +
   * the stated CITY. The tax on the next dollar of ordinary income, from THIS run: `(stateTax
   * + cityTax)` re-computed at the same income plus `MARGINAL_PROBE_USD`, less the run's own,
   * per dollar.
   */
  marginalSubnationalRate: number | null;
  agi: number;
  taxableIncome: number;
  /** Which deduction method was used */
  deductionMethod: "standard" | "itemized";
  /** The deduction amount applied (standard or itemized total) */
  deductionAmount: number;
  /** If itemized data was provided, the total itemized amount (after caps/floors) */
  itemizedTotal: number | null;

  capitalLoss?: CapitalLossResult;

  residency?: ResidencyOutcome;

  equitySourcing?: SourcedPayOutcome;
}

/**
 * The probe the sub-national marginal is measured over: the tax on the next $100 of ordinary
 * income, per dollar. Wide enough that a whole-dollar rounding inside a state's own table
 * cannot swing it; narrow enough to stay inside the band the household is in (NY's recapture
 * phases over $50,000 bands).
 */
export const MARGINAL_PROBE_USD = 100;

/** What a caller asks `computeAnnualTax` to measure beyond the year's tax. */
export interface ComputeAnnualTaxOptions {
  readonly marginalSubnational?: boolean;

  readonly grossOut?: { totalGross: number };
}

const NO_TAX_OPTIONS: ComputeAnnualTaxOptions = {};

// ── Core Tax Calculation ──

export function computeAnnualTax(

  incomeAsStated: TaxableIncome,
  filingStatus: FilingStatus,
  stateCode: string | null,
  taxYear: number,
  cpiRate = DEFAULT_CPI_RATE,
  cityCode: string | null = null,
  options: ComputeAnnualTaxOptions = NO_TAX_OPTIONS,
): TaxResult {
  // ── Step 1: Self-Employment Tax (computed first because 50% is deductible) ──
  //
  // PER EARNER: each person's SE Social Security room is the wage base less THEIR OWN W-2
  // wages. See `TaxableIncome.earners`.
  const ssWageBase = getAdjustedSSWageBase(taxYear, cpiRate);
  const earners = payrollEarners(incomeAsStated);
  let selfEmploymentTax = 0;
  // Form 8959 line 8 — Σ each member's net SE earnings (Schedule SE line 6), floored per
  // member BEFORE summing: SE income is each individual's (§1402(b)), so one spouse's loss
  // never nets the other's earnings (Part II). Named, not built: §1402(b)(2)'s $400 floor —
  // the engine charges SE tax under it.
  let netSelfEmploymentEarnings = 0;
  for (const e of earners) {
    if (e.selfEmploymentIncome <= 0) continue;
    const seTaxableIncome = e.selfEmploymentIncome * SELF_EMPLOYMENT.taxablePercentage;
    netSelfEmploymentEarnings += seTaxableIncome;
    // §1402(b) — the room is the wage base less this person's own FICA WAGES, which a §125
    // reduction lowers (see `ficaWagesOf`).
    const ssRoomForSE = Math.max(0, ssWageBase - ficaWagesOf(e));
    const seSsTax = Math.min(seTaxableIncome, ssRoomForSE) * SELF_EMPLOYMENT.ssCombinedRate;
    const seMedicareTax = seTaxableIncome * SELF_EMPLOYMENT.medicareCombinedRate;
    selfEmploymentTax += seSsTax + seMedicareTax;
  }

  // 50% of SE tax is deductible
  const seDeduction = selfEmploymentTax * SELF_EMPLOYMENT.deductionPercentage;

  const capitalLossNet = capitalLossNettingOf(incomeAsStated, filingStatus);
  const income = capitalLossNet?.income ?? incomeAsStated;
  const capitalLossDeduction =
    capitalLossNet == null ? 0 : capitalLossNet.netting.allowedLoss + capitalLossNet.netting.section1244OrdinaryLoss;
  const qualifiedDividends = Math.max(0, income.qualifiedDividends ?? 0);

  const section1202Gain = section1202GainOf(income);

  const grossIncome =
    income.w2Wages +
    income.selfEmploymentIncome +
    income.rentalIncome +
    income.investmentIncome +
    qualifiedDividends +
    income.shortTermCapitalGains +
    income.longTermCapitalGains +
    section1202Gain +
    income.pensionIncome +
    income.otherIncome +

    nonFicaCompensationOf(income) +
    computeTaxableSS(income, filingStatus, capitalLossDeduction);

  const agi =
    grossIncome -
    seDeduction -
    preTaxDeferrals(income) -
    section125(income) -

    capitalLossDeduction;

  // ── Step 3: Taxable Income ──
  const standardDeduction = getStandardDeduction(filingStatus, taxYear, cpiRate);

  // Compute itemized deductions if provided
  let itemizedTotal: number | null = null;
  let deductionMethod: "standard" | "itemized" = "standard";
  let deductionAmount = standardDeduction;

  if (income.itemizedDeductions) {
    itemizedTotal = computeItemizedTotal(income.itemizedDeductions, agi, filingStatus, taxYear);
    if (itemizedTotal > standardDeduction) {
      deductionMethod = "itemized";
      deductionAmount = itemizedTotal;
    }
  }

  const taxableIncomeBeforeQBI = Math.max(0, agi - deductionAmount);

  // ── Step 3b: QBI Deduction (Section 199A) ──
  //
  // QBI from a sole proprietorship is net of the deductions attributable to the
  // business, including the deductible half of SE tax.
  const qbiEligibleIncome = income.qualifiedBusinessIncome ?? Math.max(0, income.selfEmploymentIncome - seDeduction);
  // §199A(a)(1)(B) — the net capital gain per §1(h), qualified dividends included: the netted
  // long-term gain, the qualified dividends, AND the taxable §1202 28%-rate gain — Step 4's
  // `preferentialIncome` leaves that last one out, so the cap must not read it bare.
  const netCapitalGain = income.longTermCapitalGains + qualifiedDividends + section1202Gain;
  const qbiDeduction = computeQBIDeduction({
    qualifiedBusinessIncome: qbiEligibleIncome,
    qualifiedBusinessW2Wages: income.qualifiedBusinessW2Wages ?? 0,
    isSSTB: income.isSSTB ?? false,
    taxableIncomeBeforeQBI,
    netCapitalGain,
    filingStatus,
    taxYear,
  });
  const taxableIncome = Math.max(0, taxableIncomeBeforeQBI - qbiDeduction.deduction);

  const signedTaxableIncome = agi - deductionAmount - qbiDeduction.deduction;
  const capitalLossCarryOut =
    capitalLossNet == null ? null : capitalLossCarryover(capitalLossNet.netting, signedTaxableIncome);

  // ── Step 4: Federal Income Tax ── Separate ordinary income from the PREFERENTIAL half.
  // Long-term capital gains and qualified dividends share one schedule and one stack (the
  // Qualified Dividends and Capital Gain Tax Worksheet adds them together before it fills a
  // single bracket ladder), so they are summed here rather than taxed twice through the same
  // brackets.
  const preferentialIncome = income.longTermCapitalGains + qualifiedDividends;
  const ordinaryTaxable = Math.max(0, taxableIncome - preferentialIncome);
  const ltcgTaxable = Math.min(preferentialIncome, taxableIncome);

  // Tax ordinary income at marginal rates
  const federalBrackets = getFederalBrackets(filingStatus, taxYear, cpiRate);
  const cgBrackets = getCapitalGainsBrackets(filingStatus, taxYear, cpiRate);

  const federalIncomeTax =
    section1202Gain > 0
      ? scheduleDWorksheetTax(taxableIncome, preferentialIncome, section1202Gain, federalBrackets, cgBrackets)
      : applyBrackets(ordinaryTaxable, federalBrackets) +
        // Tax long-term capital gains at preferential rates LTCG fills up from where ordinary
        // income stops
        applyCapGainsBrackets(ltcgTaxable, ordinaryTaxable, cgBrackets);

  // ── Step 5: FICA ── Social Security is capped PER EARNER; Medicare has no cap, and the
  // Additional Medicare threshold is the RETURN's (joint wages vs $250K MFJ). Every base here
  // is FICA WAGES — gross W-2 wages less §125/§132(f) salary reductions. `electiveDeferrals`
  // is deliberately NOT subtracted: a 401(k) deferral is still Social Security and Medicare
  // wages.
  const ssTax = earners.reduce(
    (s, e) => s + Math.min(ficaWagesOf(e), ssWageBase) * FICA.ssRate,
    0,
  );
  const householdFicaWages = Math.max(0, income.w2Wages - section125(income));
  const medicareTax = householdFicaWages * FICA.medicareRate;

  // Additional Medicare Tax (Form 8959).
  const additionalMedicareThreshold = FICA.additionalMedicareThreshold[filingStatus];
  // Part I (lines 1–7) — on Medicare wages above the threshold (§3101(b)(2)).
  const additionalMedicareOnWages =
    householdFicaWages > additionalMedicareThreshold
      ? (householdFicaWages - additionalMedicareThreshold) * FICA.additionalMedicareRate
      : 0;
  // Part II (lines 8–13), on SE income. The threshold is reduced by Part I's
  // Medicare wages, not below 0: line 11 = max(0, line 9 − line 10); line 12 = max(0, line 8 −
  // line 11); line 13 = line 12 × 0.9%.
  const form8959Line11 = Math.max(0, additionalMedicareThreshold - householdFicaWages);
  const form8959Line12 = Math.max(0, netSelfEmploymentEarnings - form8959Line11);
  const additionalMedicareOnSelfEmployment = form8959Line12 * FICA.additionalMedicareRate;
  // Schedule 2 line 11 — Parts I + II. Without SE income Part II is 0 and this is Part I
  // exactly.
  const additionalMedicare = additionalMedicareOnWages + additionalMedicareOnSelfEmployment;

  // Employee payroll FICA: Part I is withheld by the employer (§3102(f)); Part II is not.
  const ficaTax = ssTax + medicareTax + additionalMedicareOnWages;

  // ── Step 6: NIIT (3.8% on net investment income above threshold) ──
  const niitThreshold = NIIT_THRESHOLD[filingStatus];
  const netInvestmentIncome =
    income.investmentIncome +
    qualifiedDividends +
    income.shortTermCapitalGains +
    income.longTermCapitalGains +

    section1202Gain +
    income.rentalIncome +

    (capitalLossNet == null
      ? 0
      : netInvestmentCapitalTerm(capitalLossNet.netting) -
        (income.shortTermCapitalGains + income.longTermCapitalGains + section1202Gain));
  const niitBase = Math.min(netInvestmentIncome, Math.max(0, agi - niitThreshold));
  const niit = niitBase > 0 ? niitBase * NIIT_RATE : 0;

  const excludedGain = Math.max(0, income.section1202ExcludedGain ?? 0);
  const stateAddBack =
    income.residency == null
      ? section1202StateAddBack(stateCode, taxYear, excludedGain)
      : Math.max(
          ...[stateCode, ...income.residency.periods.map((p) => p.stateCode)].map((s) =>
            section1202StateAddBack(s, taxYear, excludedGain),
          ),
        );

  const capitalLossAddBack =
    capitalLossNet == null
      ? 0
      : Math.max(
          ...[stateCode, ...(income.residency?.periods.map((p) => p.stateCode) ?? [])].map((s) =>
            capitalLossStateAddBack(s, capitalLossNet.netting),
          ),
        );
  const stateAgi = agi + stateAddBack + capitalLossAddBack;
  /**
   * What each state's own base reads: its exemptions (NJ, NY) and its wage add-back
   * (NJ's whole §125 / §132(f) figure, TB-39(R); TB-24(R)).
   */
  const stateBaseFacts = stateBaseFactsOf(income);
  const stateTaxableBeforeQBI = taxableIncomeBeforeQBI + stateAddBack + capitalLossAddBack;
  const stateLongTermGains = income.longTermCapitalGains + section1202Gain + stateAddBack;
  /** The income the residency planner reads — its long-term gain is the state's. */
  // — the residences' dated gains are each sale's FEDERALLY TAXABLE gain; the add-back enters
  // HERE, dated to its sale's month (`DatedGain.section1202Excluded`), so the residence that
  // month takes it back.
  const addBackShare = excludedGain > 0 ? stateAddBack / excludedGain : 0;
  const stateResidency: YearResidency | undefined =
    income.residency == null || !(addBackShare > 0) || !(income.residency.datedGains ?? []).some((g) => (g.section1202Excluded ?? 0) > 0)
      ? income.residency
      : {
          ...income.residency,
          datedGains: income.residency.datedGains!.map((g) =>
            (g.section1202Excluded ?? 0) > 0 ? { ...g, longTerm: g.longTerm + g.section1202Excluded! * addBackShare } : g,
          ),
        };

  const yearPay = (income.sourcedPay ?? []).filter((l) => l.amount > 0 && Math.floor(l.eventMonthIndex / 12) === taxYear);
  const payMoveYear = stateResidency != null && yearPay.length > 0 && isMoveYear(stateResidency);
  const datedPay = payMoveYear ? yearPay.map((l) => datedPayOf(l, stateResidency!, taxYear)) : [];
  const armPay = payMoveYear ? yearPay.filter((_, i) => datedPay[i] == null) : yearPay;
  const datedPayKept = datedPay.filter((d): d is NonNullable<typeof d> => d != null);
  const payResidency: YearResidency | undefined =
    datedPayKept.length === 0 ? stateResidency : { ...stateResidency!, datedPay: datedPayKept };
  const stateIncome: TaxableIncome =
    stateLongTermGains === income.longTermCapitalGains && payResidency === income.residency
      ? income
      : { ...income, longTermCapitalGains: stateLongTermGains, residency: payResidency };

  const residencyChoice =
    income.residency == null
      ? null
      : chooseResidencyPlan(
          payResidency!,
          { stateCode, cityCode },
          {
            agi: stateAgi,
            longTermCapitalGains: stateLongTermGains,
            shortTermCapitalGains: income.shortTermCapitalGains,
          },
          (plan, extra = 0) =>
            residentSubnationalTax(plan, stateIncome, stateAgi + extra, stateTaxableBeforeQBI + extra, filingStatus, stateCode, cityCode, taxYear, cpiRate),
        );
  const residencyPlan = residencyChoice?.plan ?? null;
  const resident = residencyChoice?.resident ?? null;
  /** The year's state tax by its residences alone. */
  const residenceStateAt = (extra: number): number =>
    residencyPlan != null
      ? residentSubnationalTax(residencyPlan, stateIncome, stateAgi + extra, stateTaxableBeforeQBI + extra, filingStatus, stateCode, cityCode, taxYear, cpiRate).stateTax
      : computeStateTax(stateAgi + extra, stateTaxableBeforeQBI + extra, stateLongTermGains, filingStatus, stateCode, taxYear, cpiRate, stateBaseFacts);
  const residenceStateTax =
    resident != null
      ? resident.stateTax
      : computeStateTax(
          stateAgi,
          stateTaxableBeforeQBI,
          stateLongTermGains,
          filingStatus,
          stateCode,
          taxYear,
          cpiRate,
          stateBaseFacts,
        );

  const sourcingPlans =
    armPay.length === 0
      ? null
      : (() => {
          const periods = resident?.outcome.periods ?? [{ stateCode, fromMonth: 1 }];
          const stateAt = (monthIndex: number): string | null => {
            const month = monthIndex - taxYear * 12 + 1;
            let s: string | null = periods[0]?.stateCode ?? null;
            for (const p of periods) if (p.fromMonth <= month) s = p.stateCode;
            return s;
          };
          // A line only its residence taxes is today's figure: it adds nothing, and no key.
          const plans = armPay.map((l) => planSourcedPay(l, { stateAt })).filter((p) => p.rule !== "RESIDENT_ONLY");
          return plans.length === 0 ? null : plans;
        })();
  const sourcingAt = (extra: number, residenceTax: number): SourcedPayOutcome =>
    executeSourcedPay(sourcingPlans!, {
      agi: stateAgi + extra,
      residentTax: residenceTax,
      residentTaxWithout: (removed) => residenceStateAt(extra - removed),
      fullYearTax: (s) => computeStateTax(stateAgi + extra, stateTaxableBeforeQBI + extra, stateLongTermGains, filingStatus, s, taxYear, cpiRate, stateBaseFacts),
    });
  const equitySourcing = sourcingPlans == null ? null : sourcingAt(0, residenceStateTax);
  const stateTax = equitySourcing?.stateTax ?? residenceStateTax;

  // ── Step 7b: City Tax ──
  const homeCityTax = computeCityTax(
    stateAgi,
    stateTaxableBeforeQBI,
    stateLongTermGains,
    filingStatus,
    cityCode,
    taxYear,
    cpiRate,
    stateBaseFacts,
  );

  const cityTax = resident != null ? resident.cityTax : homeCityTax;

  // ── Step 7c: Credits ──
  const credits = computeCredits(agi, filingStatus, income.dependents, taxYear, cpiRate);

  // ── Step 7d: AMT (Alternative Minimum Tax) ──
  const federalBeforeCredits = federalIncomeTax;

  const isoBargainElement = Math.max(0, income.isoBargainElement ?? 0);
  const amtDispositionAdjustment = income.amtDispositionAdjustment ?? 0;

  const isoDispositionAmtReversal = Math.min(0, income.isoDispositionAmtReversal ?? 0);

  const amtLine13 =
    amtDispositionAdjustment === 0
      ? preferentialIncome
      : Math.max(0, preferentialIncome + amtDispositionAdjustment);
  const amtInput: AMTInput = {
    regularTaxableIncome: taxableIncome,
    regularTax: federalBeforeCredits,
    saltDeducted: deductionMethod === "itemized" && income.itemizedDeductions
      ? Math.min(income.itemizedDeductions.saltPaid, saltCap(filingStatus, taxYear, agi))
      : 0,
    stateRefundIncluded: 0,
    isoExerciseGains: isoBargainElement,
    amtDispositionAdjustment: amtDispositionAdjustment + isoDispositionAmtReversal,
    otherPreferenceItems: 0,
    deductionMethod,
    itemizedTotal,
    standardDeduction: deductionMethod === "standard" ? deductionAmount : standardDeduction,
    // Form 6251 Part III: line 13 is the worksheet's line 4 — the preferential income Step 4
    // already summed (refigured above by line 2k) — and lines 20/27 are its line 5 "as figured
    // for the regular tax", which is Step 4's `ordinaryTaxable`. Both come from the regular
    // pass, never from AMTI.
    longTermGainAndQualifiedDividends: amtLine13,
    regularOrdinaryTaxable: ordinaryTaxable,
    filingStatus,
    taxYear,
    // One inflation: the AMT constants move with the same rate as the brackets.
    cpiRate,
  };

  if (section1202Gain > 0) {
    amtInput.regularLine27 = scheduleDLine21(taxableIncome, preferentialIncome, section1202Gain, federalBrackets);
  }
  const amtCore = computeAMT(amtInput);

  const hasDeferralItem = isoBargainElement !== 0 || amtDispositionAdjustment !== 0 || isoDispositionAmtReversal !== 0;
  const creditGenerated =
    hasDeferralItem && amtCore.amtLiability > 0
      ? minimumTaxCreditGenerated(
          amtCore.amtLiability,
          computeAMT(exclusionItemsOnlyInput(amtInput, preferentialIncome)).amtLiability,
        )
      : 0;
  const creditUsed = minimumTaxCreditUsed(
    income.minimumTaxCreditAvailable ?? 0,
    Math.max(0, federalIncomeTax - credits.totalCredits),
    amtCore.tentativeMinimumTax,
  );
  const amt: AMTResultWithCredit = { ...amtCore, creditGenerated, creditUsed };

  // ── Step 8: Totals and Rates ── Apply credits against federal income tax (non-refundable
  // portion cannot reduce below 0).
  credits.refundableChildTaxCredit = additionalChildTaxCredit(
    credits,
    federalIncomeTax,
    income.w2Wages + Math.max(0, netSelfEmploymentEarnings - seDeduction),
    income.dependents?.childrenUnder17 ?? 0,
    taxYear,
    cpiRate,
  );
  const federalAfterCredits =
    Math.max(0, federalIncomeTax - credits.totalCredits) - amt.creditUsed - credits.refundableChildTaxCredit;

  // ── The two figures, derived ONCE each ──
  //
  // FEDERAL ONLY — Form 1040 line 24. Regular SS + Medicare are payroll taxes and are NOT
  // reconciled on the 1040, so they are excluded. Additional Medicare Tax (0.9% surtax, Form
  // 8959) and AMT (Form 6251) ARE on the 1040.
  const federalTotalTax =
    federalAfterCredits + amt.amtLiability + additionalMedicare + selfEmploymentTax + niit;

  // FEDERAL + STATE + CITY — the whole income-tax burden, still ex-payroll-FICA.
  const totalIncomeTaxBurden = federalTotalTax + stateTax + cityTax;

  const totalTax = totalIncomeTaxBurden + ssTax + medicareTax;

  const totalGross = grossIncome + income.socialSecurityBenefits + income.rothWithdrawals;
  if (options.grossOut != null) options.grossOut.totalGross = totalGross;

  // Effective rates — each reads its own single derivation above.
  const effectiveFederalRate = totalGross > 0 ? federalTotalTax / totalGross : 0;
  const effectiveStateRate = totalGross > 0 ? (stateTax + cityTax) / totalGross : 0;
  const effectiveTotalRate = totalGross > 0 ? totalIncomeTaxBurden / totalGross : 0;

  // Marginal federal rate: rate on the next dollar of ordinary income
  const marginalFederalRate = getMarginalRate(ordinaryTaxable, federalBrackets);

  let marginalSubnationalRate: number | null = null;
  if (options.marginalSubnational === true) {
    const probedResident =
      residencyPlan == null
        ? null
        : residentSubnationalTax(
            residencyPlan,
            stateIncome,
            stateAgi + MARGINAL_PROBE_USD,
            stateTaxableBeforeQBI + MARGINAL_PROBE_USD,
            filingStatus,
            stateCode,
            cityCode,
            taxYear,
            cpiRate,
          );
    const probedResidenceStateTax =
      probedResident != null
        ? probedResident.stateTax
        : computeStateTax(
            stateAgi + MARGINAL_PROBE_USD,
            stateTaxableBeforeQBI + MARGINAL_PROBE_USD,
            stateLongTermGains,
            filingStatus,
            stateCode,
            taxYear,
            cpiRate,
            stateBaseFacts,
          );

    const probedStateTax =
      equitySourcing == null ? probedResidenceStateTax : sourcingAt(MARGINAL_PROBE_USD, probedResidenceStateTax).stateTax;
    const probedCityTax =
      probedResident != null
        ? probedResident.cityTax
        : computeCityTax(
            stateAgi + MARGINAL_PROBE_USD,
            stateTaxableBeforeQBI + MARGINAL_PROBE_USD,
            stateLongTermGains,
            filingStatus,
            cityCode,
            taxYear,
            cpiRate,
            stateBaseFacts,
          );
    marginalSubnationalRate = Math.max(
      0,
      (probedStateTax + probedCityTax - stateTax - cityTax) / MARGINAL_PROBE_USD,
    );
  }

  const result = {
    federalIncomeTax: federalAfterCredits,
    ficaTax,
    additionalMedicareTax: additionalMedicare,
    additionalMedicareParts: { wages: additionalMedicareOnWages, selfEmployment: additionalMedicareOnSelfEmployment },
    selfEmploymentTax,
    niit,
    stateTax,
    cityTax,
    credits,
    qbiDeduction,
    amt,
  } as TaxResult;

  if (capitalLossNet != null && capitalLossCarryOut != null) {
    result.capitalLoss = {
      netting: capitalLossNet.netting,
      carryforward: capitalLossCarryOut,
      said: capitalLossSaid(capitalLossNet.netting, {
        stateCode,
        stateTaxesIncome: stateCode != null && (STATE_TAX_RULES[stateCode.toUpperCase()]?.type ?? "none") !== "none",
      }),
    } satisfies CapitalLossResult;
  }
  result.totalTax = totalTax;
  result.federalTotalTax = federalTotalTax;
  result.totalIncomeTaxBurden = totalIncomeTaxBurden;
  result.effectiveFederalRate = effectiveFederalRate;
  result.effectiveStateRate = effectiveStateRate;
  result.effectiveTotalRate = effectiveTotalRate;
  result.marginalFederalRate = marginalFederalRate;
  result.marginalSubnationalRate = marginalSubnationalRate;
  result.agi = agi;
  result.taxableIncome = taxableIncome;
  result.deductionMethod = deductionMethod;
  result.deductionAmount = deductionAmount;
  result.itemizedTotal = itemizedTotal;
  if (resident != null) result.residency = resident.outcome;
  if (equitySourcing != null) result.equitySourcing = equitySourcing;
  return result;
}

// ── Helper: a year's state and city tax across its residences ──

interface ResidentSubnational {
  readonly stateTax: number;
  readonly cityTax: number;
  readonly outcome: ResidencyOutcome;
}

/**
 * Executes a residency plan (`part-year-residency.ts` decides; this computes, through the
 * engine's own `computeStateTax` / `computeCityTax`).
 */
/**
 * The move month, to the higher state — DECIDED ONCE. A move year whose side is not given is
 * planned both ways (the month to the new residence, and to the old) and the higher state +
 * city tax is taken (a tie keeps `NEW`). A side the caller fixed is used as given, so the
 * final call and both gross-up probes agree. The marginal probe below reuses the chosen plan.
 */
/** Two sides within half a cent are a tie. */
const MOVE_MONTH_TIE_USD = 0.005;
/** The ordinary income a tie between the two sides is broken on. */
const MOVE_MONTH_TIE_BREAK_USD = 100_000;

function chooseResidencyPlan(
  residency: YearResidency,
  home: { readonly stateCode: string | null; readonly cityCode: string | null },
  totals: { readonly agi: number; readonly longTermCapitalGains: number; readonly shortTermCapitalGains: number },
  run: (plan: ResidencyPlan, extra?: number) => ResidentSubnational,
): { plan: ResidencyPlan; resident: ResidentSubnational } {
  const moveYear = isMoveYear(residency);
  const take = (side: MoveMonthSide) => {
    const plan = planYearResidency(residency, home, totals, side);
    return { plan, resident: run(plan), side };
  };
  let chosen: { plan: ResidencyPlan; resident: ResidentSubnational; side: MoveMonthSide };
  if (!moveYear || residency.moveMonth != null) {
    chosen = take(residency.moveMonth ?? "NEW");
  } else {
    const asNew = take("NEW");
    const asOld = take("OLD");
    const sub = (r: ResidentSubnational) => r.stateTax + r.cityTax;
    const diff = sub(asOld.resident) - sub(asNew.resident);
    if (Math.abs(diff) >= MOVE_MONTH_TIE_USD) {
      chosen = diff > 0 ? asOld : asNew;
    } else {
      // A TIE — no taxable income known yet (a retiree's year before its draws, which the
      // projection decides on): the month goes to the side that taxes the next
      // `MOVE_MONTH_TIE_BREAK_USD` of ordinary income more, so the draws that follow are not
      // taxed on the lower side. A true tie keeps NEW.
      const nextNew = sub(run(asNew.plan, MOVE_MONTH_TIE_BREAK_USD));
      const nextOld = sub(run(asOld.plan, MOVE_MONTH_TIE_BREAK_USD));
      chosen = nextOld - nextNew >= MOVE_MONTH_TIE_USD ? asOld : asNew;
    }
  }
  const outcome: ResidencyOutcome = moveYear
    ? {
        ...chosen.resident.outcome,
        moveMonth: chosen.side,
        says: [...chosen.resident.outcome.says, { key: RESIDENCY_COPY.moveMonthHigher, slots: { side: chosen.side } }],
      }
    : chosen.resident.outcome;
  return { plan: chosen.plan, resident: { ...chosen.resident, outcome } };
}

function residentSubnationalTax(
  plan: ResidencyPlan,
  income: TaxableIncome,
  agi: number,
  taxableIncomeBeforeQBI: number,
  filingStatus: FilingStatus,
  homeState: string | null,
  homeCity: string | null,
  taxYear: number,
  cpiRate: number,
): ResidentSubnational {
  const ltcg = income.longTermCapitalGains;
  const facts = stateBaseFactsOf(income);
  const fullState = (code: string | null) =>
    computeStateTax(agi, taxableIncomeBeforeQBI, ltcg, filingStatus, code, taxYear, cpiRate, facts);
  const fullCity = (code: string | null) =>
    computeCityTax(agi, taxableIncomeBeforeQBI, ltcg, filingStatus, code, taxYear, cpiRate, facts);

  const home = (): { stateTax: number; cityTax: number; periods: TaxedPeriod[] } => {
    const stateTax = fullState(homeState);
    return {
      stateTax,
      cityTax: fullCity(homeCity),
      periods: [{ stateCode: homeState, fromMonth: 1, months: 12, method: "FULL_YEAR", stateTax }],
    };
  };

  if (plan.kind === "HOME") {
    const h = home();
    return {
      stateTax: h.stateTax,
      cityTax: h.cityTax,
      outcome: { rule: "SAME_AS_HOME", periods: h.periods, cityCode: homeCity, moveMonth: null, says: plan.says },
    };
  }

  const move = executeMove(plan.move, income, agi, taxableIncomeBeforeQBI, filingStatus, taxYear, cpiRate, fullState, fullCity);
  const says = move.say != null ? [...plan.says, move.say] : plan.says;
  if (plan.cautious) {
    const h = home();
    if (h.stateTax + h.cityTax >= move.stateTax + move.cityTax) {
      return {
        stateTax: h.stateTax,
        cityTax: h.cityTax,
        outcome: { rule: "CAUTIOUS_NO_MOVE", periods: h.periods, cityCode: homeCity, moveMonth: null, says },
      };
    }
    return {
      stateTax: move.stateTax,
      cityTax: move.cityTax,
      outcome: { rule: "CAUTIOUS_MOVE", periods: move.periods, cityCode: move.cityCode, moveMonth: null, says },
    };
  }
  return {
    stateTax: move.stateTax,
    cityTax: move.cityTax,
    outcome: { rule: move.rule, periods: move.periods, cityCode: move.cityCode, moveMonth: null, says },
  };
}

function executeMove(
  move: MovePlan,
  income: TaxableIncome,
  agi: number,
  taxableIncomeBeforeQBI: number,
  filingStatus: FilingStatus,
  taxYear: number,
  cpiRate: number,
  fullState: (code: string | null) => number,
  fullCity: (code: string | null) => number,
): {
  stateTax: number;
  cityTax: number;
  periods: TaxedPeriod[];
  cityCode: string | null;
  rule: "FULL_YEAR_ELSEWHERE" | "PART_YEAR" | "UNVERIFIED_HIGHER";
  say: ResidencySay | null;
} {
  const cityTax = fullCity(move.cityCode);
  if (move.kind === "FULL_YEAR") {
    const stateTax = fullState(move.stateCode);
    return {
      stateTax,
      cityTax,
      cityCode: move.cityCode,
      periods: [{ stateCode: move.stateCode, fromMonth: 1, months: 12, method: "FULL_YEAR", stateTax }],
      rule: "FULL_YEAR_ELSEWHERE",
      say: null,
    };
  }
  if (move.kind === "PART_YEAR") {
    const incomes = allocateYearIncome(
      move.periods,
      income.residency?.datedGains,
      {
        agi,
        longTermCapitalGains: income.longTermCapitalGains,
        shortTermCapitalGains: income.shortTermCapitalGains,
      },

      income.residency?.datedPay,
    );
    const periods: TaxedPeriod[] = move.periods.map((p, i) => {
      const inc = incomes[i];
      let stateTax = 0;
      if (p.method === "PERIOD_INCOME") {
        // A period's exemptions and pre-tax wage amounts are the year's × its
        // months.
        stateTax = computeStateTax(
          inc.agi,
          taxableIncomeBeforeQBI * inc.share,
          inc.longTermCapitalGains,
          filingStatus,
          p.stateCode,
          taxYear,
          cpiRate,
          { ...stateBaseFactsOf(income), share: p.months / 12 },
        );
      } else if (p.method === "PRORATE") {
        stateTax = fullState(p.stateCode) * inc.share;
      }
      return { stateCode: p.stateCode, fromMonth: p.fromMonth, months: p.months, method: p.method ?? "NONE", stateTax };
    });
    return {
      stateTax: periods.reduce((sum, p) => sum + p.stateTax, 0),
      cityTax,
      cityCode: move.cityCode,
      periods,
      rule: "PART_YEAR",
      say: null,
    };
  }
  // HIGHER_OF — the year whole in the highest; an unsupported side is $0.
  let taken: string | null = null;
  let best = -Infinity;
  for (const p of move.periods) {
    const t = p.method === "NONE" ? 0 : fullState(p.stateCode);
    if (t > best) {
      best = t;
      taken = p.stateCode;
    }
  }
  return {
    stateTax: best,
    cityTax,
    cityCode: move.cityCode,
    periods: [{ stateCode: taken, fromMonth: 1, months: 12, method: "FULL_YEAR", stateTax: best }],
    rule: "UNVERIFIED_HIGHER",
    say: unverifiedHigherSay(move.periods, taken),
  };
}

// ── Helper: Compute itemized deductions total (with SALT cap and medical floor) ──

function computeItemizedTotal(
  itemized: ItemizedDeductions,
  agi: number,
  filingStatus: FilingStatus,
  taxYear: number,
): number {
  // The SALT cap — one function, shared with the AMT add-back. Modified AGI for § 164(b)(7) is
  // AGI here (no foreign-income add-backs modelled).
  const cappedSalt = Math.min(itemized.saltPaid, saltCap(filingStatus, taxYear, agi));

  // Medical expenses: only amount exceeding 7.5% of AGI
  const medicalFloor = agi * 0.075;
  const deductibleMedical = Math.max(0, itemized.medicalExpenses - medicalFloor);

  return (
    itemized.mortgageInterest +
    cappedSalt +
    itemized.charitableGiving +
    deductibleMedical +
    itemized.otherItemized
  );
}

// ── Helper: Apply marginal brackets ──

function applyBrackets(income: number, brackets: TaxBracket[]): number {
  let tax = 0;
  for (const bracket of brackets) {
    if (income <= bracket.min) break;
    const taxable = Math.min(income, bracket.max) - bracket.min;
    tax += taxable * bracket.rate;
  }
  return tax;
}

function capitalLossNettingOf(
  income: TaxableIncome,
  filingStatus: FilingStatus,
): { readonly income: TaxableIncome; readonly netting: CapitalLossNetting } | null {
  const rate28 = income.section1202Gain ?? 0;
  const shortTermLosses = nonNegative(income.shortTermCapitalLoss) + Math.max(0, -income.shortTermCapitalGains);
  const longTermLosses =
    nonNegative(income.longTermCapitalLoss) + Math.max(0, -income.longTermCapitalGains) + Math.max(0, -rate28);
  const section1244Losses = {
    shortTerm: nonNegative(income.section1244Loss?.shortTerm),
    longTerm: nonNegative(income.section1244Loss?.longTerm),
  };
  const carryIn = income.capitalLossCarryforward ?? NO_CAPITAL_LOSS_CARRY;
  if (
    shortTermLosses === 0 &&
    longTermLosses === 0 &&
    section1244Losses.shortTerm === 0 &&
    section1244Losses.longTerm === 0 &&
    !hasCapitalLossCarry(carryIn)
  ) {
    return null;
  }
  const netting = netCapitalLosses(
    {
      shortTermGains: Math.max(0, income.shortTermCapitalGains),
      longTermGains: Math.max(0, income.longTermCapitalGains),
      rate28Gains: Math.max(0, rate28),
      shortTermLosses,
      longTermLosses,
      section1244Losses,
      carryIn,
    },
    filingStatus,
  );
  const {
    shortTermCapitalLoss: _shortTermLoss,
    longTermCapitalLoss: _longTermLoss,
    section1244Loss: _section1244Loss,
    capitalLossCarryforward: _carry,
    ...rest
  } = income;
  return {
    netting,
    income: {
      ...rest,
      shortTermCapitalGains: netting.shortTermCapitalGains,
      longTermCapitalGains: netting.longTermCapitalGains,
      ...(income.section1202Gain != null ? { section1202Gain: netting.section1202Gain } : {}),
    },
  };
}

function section1202GainOf(income: TaxableIncome): number {
  return Math.max(0, income.section1202Gain ?? 0);
}

function nonFicaCompensationOf(income: TaxableIncome): number {
  return Math.max(0, income.nonFicaCompensation ?? 0);
}

/**
 * The schedule d tax worksheet with 28%-RATE GAIN. Called only when the year has §1202
 * 28%-rate gain; every other return takes the Qualified Dividends worksheet path in Step 4,
 * unchanged.
 *
 * The 28% gain is taxed at the REGULAR rates where they are below 25% (line 21 —
 * §1(h)(1)(A)(ii)) and at 28% above (line 44). The 0% band is placed against line 14 (taxable
 * income less the adjusted net capital gain — the 28% gain inside it), the 15% band against
 * lines 21 + 22 (§1(h)(1)(C)). Line 47: never more than the tax on the whole taxable income at
 * the regular rates.
 */
/**
 * The Schedule D Tax Worksheet's LINE 21 — the larger of the pure ordinary income (line 18)
 * and the ordinary income plus the 28%-rate gain held within the top of the last bracket below
 * 25% (line 20).
 */
function scheduleDLine21(
  taxableIncome: number,
  adjustedNetCapitalGain: number,
  rate28Gain: number,
  brackets: TaxBracket[],
): number {
  const line13 = Math.max(0, adjustedNetCapitalGain);
  const line14 = Math.max(0, taxableIncome - line13);
  const line18 = Math.max(0, taxableIncome - (line13 + rate28Gain));
  // "the amount of taxable income taxed at a rate below 25%" — the top of the last regular
  // bracket whose rate is under 25% (the 24% bracket today).
  const below25 = brackets.filter((b) => b.rate < 0.25).reduce((m, b) => Math.max(m, b.max), 0);
  const line19 = Math.min(taxableIncome, below25);
  const line20 = Math.min(line14, line19);
  return Math.max(line18, line20);
}

function scheduleDWorksheetTax(
  taxableIncome: number,
  adjustedNetCapitalGain: number,
  rate28Gain: number,
  brackets: TaxBracket[],
  cgBrackets: TaxBracket[],
): number {
  const line1 = taxableIncome;
  const line13 = Math.max(0, adjustedNetCapitalGain);
  const line14 = Math.max(0, line1 - line13);
  const line21 = scheduleDLine21(taxableIncome, adjustedNetCapitalGain, rate28Gain, brackets);
  const zeroMax = cgBrackets.find((b) => b.rate === 0)?.max ?? 0;
  const fifteenMax = cgBrackets.find((b) => b.rate === 0.15)?.max ?? Infinity;
  const line16 = Math.min(line1, zeroMax);
  const line17 = Math.min(line14, line16);
  const line22 = line16 - line17;
  const line23 = Math.min(line1, line13);
  const line25 = Math.max(0, line23 - line22);
  const line27 = Math.min(line1, fifteenMax);
  const line29 = Math.max(0, line27 - (line21 + line22));
  const line30 = Math.min(line25, line29); // taxed at 15%
  const line33 = Math.max(0, line23 - (line22 + line30)); // taxed at 20%
  const line43 = Math.max(0, line1 - (line21 + line22 + line30 + line33)); // taxed at 28%
  const line46 = applyBrackets(line21, brackets) + line30 * 0.15 + line33 * 0.2 + line43 * 0.28;
  return Math.min(line46, applyBrackets(line1, brackets));
}

// ── Helper: Apply capital gains brackets (stacked on top of ordinary income) ──

function applyCapGainsBrackets(
  ltcgAmount: number,
  ordinaryIncome: number,
  cgBrackets: TaxBracket[],
): number {
  if (ltcgAmount <= 0) return 0;

  // LTCG fills brackets starting where ordinary income left off
  const totalIncome = ordinaryIncome + ltcgAmount;
  let tax = 0;

  for (const bracket of cgBrackets) {
    if (ordinaryIncome >= bracket.max) continue; // Ordinary income already fills this bracket
    if (totalIncome <= bracket.min) break;

    const bracketStart = Math.max(bracket.min, ordinaryIncome);
    const bracketEnd = Math.min(bracket.max, totalIncome);
    const taxable = bracketEnd - bracketStart;

    if (taxable > 0) {
      tax += taxable * bracket.rate;
    }
  }

  return tax;
}

// ── Helper: Get marginal rate ──

function getMarginalRate(income: number, brackets: TaxBracket[]): number {
  for (let i = brackets.length - 1; i >= 0; i--) {
    if (income > brackets[i].min) return brackets[i].rate;
  }
  return brackets[0]?.rate ?? 0;
}

// ── Helper: Compute taxable portion of Social Security benefits ──

function computeTaxableSS(
  income: TaxableIncome,
  filingStatus: FilingStatus,

  capitalLossDeduction = 0,
): number {
  if (income.socialSecurityBenefits <= 0) return 0;

  const thresholds = SS_TAXATION_THRESHOLDS[filingStatus];

  // Provisional income = AGI (excluding SS) + 50% of SS benefits + tax-exempt interest
  const provisionalIncome =
    income.w2Wages +
    income.selfEmploymentIncome +
    income.rentalIncome +
    income.investmentIncome +
    // A qualified dividend is preferentially RATED, not excluded — it is in AGI and therefore
    // in provisional income like any other dividend.
    Math.max(0, income.qualifiedDividends ?? 0) +
    income.shortTermCapitalGains +
    income.longTermCapitalGains +

    section1202GainOf(income) +
    income.pensionIncome +
    income.otherIncome +

    nonFicaCompensationOf(income) -
    // A pre-tax deferral is not in AGI, so it is not in provisional income.
    preTaxDeferrals(income) -
    capitalLossDeduction +
    income.socialSecurityBenefits * 0.5;

  // MFS with spouse: always 85% taxable
  if (filingStatus === "MARRIED_FILING_SEPARATELY" && thresholds.low === 0) {
    return income.socialSecurityBenefits * 0.85;
  }

  if (provisionalIncome <= thresholds.low) {
    return 0;
  } else if (provisionalIncome <= thresholds.high) {
    return Math.min(
      (provisionalIncome - thresholds.low) * 0.5,
      income.socialSecurityBenefits * 0.5,
    );
  } else {
    const base = Math.min(
      (thresholds.high - thresholds.low) * 0.5,
      income.socialSecurityBenefits * 0.5,
    );
    const excess = Math.min(
      (provisionalIncome - thresholds.high) * 0.85,
      income.socialSecurityBenefits * 0.85 - base,
    );
    return base + excess;
  }
}

// ── Helper: State Tax Calculation ──

/** Compute a single state's income tax for a given income profile. */
export function computeStateTax(
  federalAgi: number,
  federalTaxableIncome: number,
  longTermCapitalGains: number,
  filingStatus: FilingStatus,
  stateCode: string | null,
  taxYear: number,
  cpiRate: number,
  facts: StateBaseFacts = NO_STATE_BASE_FACTS,
): number {
  if (!stateCode) return 0;

  const rules = STATE_TAX_RULES[stateCode.toUpperCase()];
  if (!rules || rules.type === "none") return 0;

  // The state's own wages: the pre-tax payroll amounts THIS state keeps in, × the
  // part of the year lived here. Every figure below that reads AGI reads this state's.
  const wageBack = stateWageAddBack(stateCode, facts.wages) * facts.share;
  const stateAgi = federalAgi + wageBack;
  const stateFederalTaxable = federalTaxableIncome + wageBack;

  const group = stateScheduleGroup(filingStatus);

  // ── Conformity base ── Determines which income figure the state derives from, and (for
  // federalTaxableIncome) whether the engine subtracts its own state std deduction. ABSENT =
  // "federalAGI".
  const conformityBase = rules.conformityBase ?? "federalAGI";

  // ownClasses (PA 8-class, NJ categories) does NOT derive from any federal base.
  if (conformityBase === "ownClasses") {
    throw new Error(
      `State ${stateCode} declares conformityBase:"ownClasses" (own income-class system, ` +
        `e.g. PA 8-class / NJ categories) but no state-specific computation path exists yet. ` +
        `States MUST NOT declare ownClasses ` +
        `until that path is built — the generic bracket walk would produce a wrong number.`,
    );
  }

  const capGains = rules.capGains;
  const { startBase, stdDed, stateTaxableIncome } = resolveStateTaxableBase(
    rules,
    stateAgi,
    stateFederalTaxable,
    longTermCapitalGains,
    group,
    taxYear,
    cpiRate,
    facts,
  );

  // ── Capital-gains treatment ── For "preferentialRate", LTCG is removed from the
  // bracket/flat path entirely and taxed at its own flat rate; the rest of state taxable
  // income runs the normal path. For "excludePct"/"flatCap"/"ordinary" we compute a single
  // state-taxable base and (for flatCap) cap the LTCG portion's rate afterward.

  let coreStateTax: number;

  if (capGains.mode === "preferentialRate") {
    // Tax ordinary income (startBase minus LTCG) via the normal bracket/flat path, with the
    // std deduction applied to the ordinary portion. Tax LTCG separately at the flat
    // preferential rate. Sum the two.
    const ordinaryBase = Math.max(0, startBase - longTermCapitalGains - stdDed);
    const ordinaryTax = computeStateBaseTax(ordinaryBase, rules, group, taxYear, cpiRate);
    const ltcgTax = Math.max(0, longTermCapitalGains) * capGains.rate;
    coreStateTax = ordinaryTax + ltcgTax;
  } else {
    let baseTax = computeStateBaseTax(stateTaxableIncome, rules, group, taxYear, cpiRate);

    if (capGains.mode === "flatCap") {
      // LTCG is taxed at the LESSER of its marginal rate under the normal path and the cap.
      // The base tax above already taxed the LTCG portion at its marginal rate(s); refund the
      // difference between that marginal cost and the capped cost for the LTCG slice.
      const cappedLtcg = Math.min(Math.max(0, longTermCapitalGains), stateTaxableIncome);
      if (cappedLtcg > 0) {
        const marginalOnLtcg = marginalCostOfTopSlice(cappedLtcg, stateTaxableIncome, rules, group, taxYear, cpiRate);
        const cappedCost = cappedLtcg * capGains.maxRate;
        if (cappedCost < marginalOnLtcg) {
          baseTax -= marginalOnLtcg - cappedCost;
        }
      }
    }

    coreStateTax = baseTax;
  }

  // ── NY tax-table-benefit RECAPTURE ── Above NY AGI $107,650 the plain rate schedule
  // under-taxes — NY law phases the lower-bracket benefit back in. NY AGI = federal AGI (NY
  // conforms; its wage add-back is 0). The recapture REPLACES the plain NY base tax (NY has no
  // local/surtax layer here); it reuses computeStateBaseTax (on the year's NY schedule for the
  // group) as its `rateScheduleTax` subroutine — no new bracket data.
  if (stateCode.toUpperCase() === "NY" && stateAgi > NY_RECAPTURE_AGI_FLOOR) {
    coreStateTax = computeNyRecaptureTax(
      stateAgi,
      stateTaxableIncome,
      filingStatus,
      rules,
      group,
      taxYear,
      cpiRate,
    );
  }

  // ── Exemption credit with its AGI phase-out (CA-TABLE; CA Form 540 lines 32–33) ──
  // Subtracted from the bracket tax, floored at 0, BEFORE the surtax is added — the credit
  // never reaches CA's line 62. Keyed off federal AGI, which on the multi-state all-income
  // path is the all-income AGI (540NR prorates the credit with the tax). ABSENT on every row
  // but CA → behavior-preserving.
  if (rules.exemptionCredit) {
    coreStateTax = Math.max(
      0,
      coreStateTax - stateExemptionCredit(rules.exemptionCredit, stateAgi, filingStatus, taxYear, cpiRate),
    );
  }

  let total = coreStateTax;

  if (rules.localTax) {
    total += stateTaxableIncome * rules.localTax.defaultRate;
  }

  // ── Millionaire flat-surtax add-on ── rate · max(0, baseAmount − threshold). baseAmount =
  // state taxable income or federalAgi per `base`. Threshold applied AS GIVEN — does NOT
  // double for MFJ (CA MHS is $1M all statuses). ABSENT on every current state →
  // behavior-preserving.
  if (rules.surtax) {
    const surtaxBase = rules.surtax.base === "agi" ? stateAgi : stateTaxableIncome;
    total += rules.surtax.rate * Math.max(0, surtaxBase - rules.surtax.threshold);
  }

  // ── State AMT — DORMANT SEAM ── CA 7% (Sched P), MN 6.75%, ME. State AMT = max(0,
  // stateAMTI·rate − regularStateTax), where stateAMTI (the ISO bargain element) comes from
  // the Track-1 ISO-AMT arc that is NOT built yet (the federal ISO preference is hardcoded to
  // 0 in computeAnnualTax today). No state AMTI is available at this call site, so the seam is
  // INERT: a state declaring `stateAMT` with no AMTI computes the same as without it.
  if (rules.stateAMT) {
  }

  return total;
}

/**
 * The exemption credit a state row declares, after its AGI phase-out — see
 * `ExemptionCreditRule` for the rule and its sources. Exported for the KAT.
 */
export function stateExemptionCredit(
  rule: ExemptionCreditRule,
  federalAgi: number,
  filingStatus: FilingStatus,
  taxYear: number,
  cpiRate: number,
): number {
  const isJoint = filingStatus === "MARRIED_FILING_JOINTLY" || filingStatus === "QUALIFYING_WIDOW";
  const count = isJoint ? 2 : 1;
  const threshold = isJoint
    ? rule.phaseOutAgi.mfj
    : filingStatus === "HEAD_OF_HOUSEHOLD"
      ? rule.phaseOutAgi.hoh
      : rule.phaseOutAgi.single;
  const step = filingStatus === "MARRIED_FILING_SEPARATELY" ? rule.stepMfs : rule.step;
  const indexed = taxYear > TAX_DATA_LATEST_YEAR;
  const perExemption = indexed ? inflateToYear(rule.perExemption, taxYear, cpiRate) : rule.perExemption;
  const agiThreshold = indexed ? inflateToYear(threshold, taxYear, cpiRate) : threshold;
  const steps = Math.ceil(Math.max(0, federalAgi - agiThreshold) / step);
  return Math.max(0, count * perExemption - count * steps * rule.reductionPerStep);
}

function resolveStateTaxableBase(
  rules: StateTaxRule,
  federalAgi: number,
  federalTaxableIncome: number,
  longTermCapitalGains: number,
  group: StateScheduleGroup,
  taxYear: number,
  cpiRate: number,
  facts: StateBaseFacts,
): { startBase: number; stdDed: number; stateTaxableIncome: number } {
  const conformityBase = rules.conformityBase ?? "federalAGI";
  // For federalTaxableIncome (ND/CO/SC) the federal std deduction is already absorbed upstream
  // → do NOT subtract a state std deduction (double-count). The base IS federal taxable
  // income. For federalAGI (default) keep the historical behavior: base = federal AGI, then
  // subtract the state std deduction.
  const startBase = conformityBase === "federalTaxableIncome" ? federalTaxableIncome : federalAgi;
  const applyStateStdDed = conformityBase !== "federalTaxableIncome";

  // Determine state standard deduction (only subtracted under federalAGI conformity). Head of
  // household reads its own figure where the row has one (NY $11,200), else single's.
  const baseStdDed =
    group === "MFJ"
      ? (rules.mfjStandardDeduction ?? (rules.standardDeduction ?? 0) * 2)
      : group === "HOH"
        ? (rules.hohStandardDeduction ?? rules.standardDeduction ?? 0)
        : (rules.standardDeduction ?? 0);
  // An unindexed state's deduction is statutory dollars.
  const rolls = rules.indexed !== false && taxYear > TAX_DATA_LATEST_YEAR;

  const ex = rules.personalExemptions;
  const exemptionTotal =
    ex == null
      ? 0
      : (ex.perFiler * (group === "MFJ" ? 2 : 1) + ex.perDependent * facts.dependents) * facts.share;
  const stdDed = !applyStateStdDed
    ? 0
    : (rolls ? inflateToYear(baseStdDed, taxYear, cpiRate) : baseStdDed) +
      (rolls ? inflateToYear(exemptionTotal, taxYear, cpiRate) : exemptionTotal);

  const capGains = rules.capGains;
  if (capGains.mode === "preferentialRate") {
    // The full state-taxable income (ordinary + LTCG slice) — the surtax/local base.
    return { startBase, stdDed, stateTaxableIncome: Math.max(0, startBase - stdDed) };
  }

  // The single state-taxable base for ordinary / excludePct / flatCap.
  let taxable = startBase;
  if (capGains.mode === "excludePct") {
    // The exclusion only reaches our portfolios when it applies to all assets. When scoped to
    // real property only (ID) or when it excludes publicly-traded securities (VT), our
    // marketable-securities portfolios fall outside it → treat as ordinary (no subtraction).
    const scope = capGains.assetScope ?? "all";
    if (scope === "all") {
      taxable -= capGains.pct * longTermCapitalGains;
    }
  }
  return { startBase, stdDed, stateTaxableIncome: Math.max(0, taxable - stdDed) };
}

function stateScheduleGroup(filingStatus: FilingStatus): StateScheduleGroup {
  switch (filingStatus) {
    case "MARRIED_FILING_JOINTLY":
    case "QUALIFYING_WIDOW":
      return "MFJ";
    case "HEAD_OF_HOUSEHOLD":
      return "HOH";
    case "SINGLE":
    case "MARRIED_FILING_SEPARATELY":
    default:
      return "SINGLE";
  }
}

/**
 * The year's schedule for a group — the one place a state's brackets are chosen and, where its
 * law indexes them, rolled.
 *
 *   1. The statute's own schedule for the year: the latest of `enactedSchedules` whose
 *      `fromYear` ≤ the year, else the row's (the law of `TAX_DATA_LATEST_YEAR`).
 *   2. The group: MFJ reads `mfjBrackets` (else single × `mfjMultiplier`), HOH reads
 *      `hohBrackets` (else single), SINGLE reads `brackets`.
 *   3. The roll: an INDEXED row (the default) rolls the row's schedule at the plan's CPI past
 *      `TAX_DATA_LATEST_YEAR`; an UNINDEXED row (`indexed: false`) never rolls —
 *      G-state-not-indexed. An indexed row may not declare `enactedSchedules` (no inflation
 *      base is defined for them) — refused loudly, never guessed.
 */
export function stateBracketsFor(
  rules: StateTaxRule,
  group: StateScheduleGroup,
  taxYear: number,
  cpiRate: number,
): TaxBracket[] | null {
  const indexed = rules.indexed !== false;
  if (indexed && rules.enactedSchedules != null && rules.enactedSchedules.length > 0) {
    throw new Error(
      `State ${rules.name} declares enactedSchedules but is indexed: no inflation base is ` +
        `defined for an enacted later-year schedule. ` +
        `Declare indexed:false, or define the base before declaring the schedules.`,
    );
  }
  let src: {
    brackets?: TaxBracket[];
    mfjBrackets?: TaxBracket[];
    hohBrackets?: TaxBracket[];
  } = rules;
  for (const e of rules.enactedSchedules ?? []) if (e.fromYear <= taxYear) src = e;
  if (!src.brackets) return null;

  let brackets: TaxBracket[];
  if (group === "MFJ" && src.mfjBrackets) {
    // Explicit MFJ schedule wins outright — do NOT apply mfjMultiplier on top of it.
    brackets = src.mfjBrackets;
  } else if (group === "HOH" && src.hohBrackets) {
    brackets = src.hohBrackets;
  } else {
    brackets = src.brackets;
    const multiplier = rules.mfjMultiplier ?? 1;
    if (group === "MFJ" && multiplier > 1) {
      const single = brackets;
      brackets = memoInflated(single, "mfj-multiplier", multiplier, () =>
        single.map((b) => ({
          min: b.min * multiplier,
          max: b.max === Infinity ? Infinity : b.max * multiplier,
          rate: b.rate,
        })),
      );
    }
  }

  // Inflate brackets for future years — an indexed state only.
  if (indexed && taxYear > TAX_DATA_LATEST_YEAR) {
    brackets = getAdjustedBrackets(brackets, taxYear, cpiRate);
  }
  return brackets;
}

/**
 * A flat state's rate for the YEAR: the latest `enactedFlatRates` entry whose `fromYear` ≤ the
 * year, else the row's `flatRate`. Never CPI-rolled — a rate is a percentage. North Carolina
 * 2024 4.5 % · 2025 4.25 % · 2026 3.99 % (N.C.G.S. §105-153.7, S.L. 2023-134).
 */
export function stateFlatRateFor(rules: StateTaxRule, taxYear: number): number {
  let rate = rules.flatRate ?? 0;
  for (const e of rules.enactedFlatRates ?? []) if (e.fromYear <= taxYear) rate = e.rate;
  return rate;
}

/**
 * Compute the flat-or-progressive state tax for a given taxable base, on the year's schedule
 * for the filing-status group (`stateBracketsFor`).
 */
function computeStateBaseTax(
  stateTaxableIncome: number,
  rules: StateTaxRule,
  group: StateScheduleGroup,
  taxYear: number,
  cpiRate: number,
): number {
  if (rules.type === "flat") {
    return stateTaxableIncome * stateFlatRateFor(rules, taxYear);
  }
  const brackets = stateBracketsFor(rules, group, taxYear, cpiRate);
  return brackets == null ? 0 : applyBrackets(stateTaxableIncome, brackets);
}

/**
 * The marginal state-tax cost of the top `sliceAmount` dollars of `stateTaxableIncome` (i.e.
 * tax on the full base minus tax on the base with the slice removed). Used by the flatCap
 * capGains mode to find the unadjusted marginal cost of the LTCG slice.
 */
function marginalCostOfTopSlice(
  sliceAmount: number,
  stateTaxableIncome: number,
  rules: StateTaxRule,
  group: StateScheduleGroup,
  taxYear: number,
  cpiRate: number,
): number {
  const full = computeStateBaseTax(stateTaxableIncome, rules, group, taxYear, cpiRate);
  const without = computeStateBaseTax(Math.max(0, stateTaxableIncome - sliceAmount), rules, group, taxYear, cpiRate);
  return full - without;
}

/** Map a filing status to its NY recapture constant-set group — the schedule group. */
function nyRecaptureGroup(filingStatus: FilingStatus): NyRecaptureGroup {
  return stateScheduleGroup(filingStatus);
}

/**
 * NY tax-table-benefit recapture.
 *
 * NY's plain rate schedule only matches published NY tax when NY AGI ≤ $107,650; above
 * that, NY phases the lower-bracket benefit back in. Two inputs are load-bearing: NY AGI
 * (line 33) drives the phase-in fraction + worksheet selection, and NY taxable income
 * (line 38) drives the base lookup. Caller gates on `state === "NY" && nyAGI > 107,650`.
 */
function computeNyRecaptureTax(
  nyAGI: number,
  stateTaxableIncome: number,
  filingStatus: FilingStatus,
  rules: StateTaxRule,
  group: StateScheduleGroup,
  taxYear: number,
  cpiRate: number,
): number {
  const law = nyRecaptureFor(taxYear);
  const c = law.groups[nyRecaptureGroup(filingStatus)];
  const rateScheduleTax = (x: number) =>
    computeStateBaseTax(x, rules, group, taxYear, cpiRate);

  // Form C — top: whole base flat 10.9% (2023–2032; §601(d-7) has none from 2033).
  if (law.formC != null && nyAGI > law.formC.agiOver) {
    return stateTaxableIncome * law.formC.rate;
  }

  // Form A — first band (taxable income ≤ the first applicable bracket cap).
  if (stateTaxableIncome <= c.firstBandCap) {
    const line3 = stateTaxableIncome * c.firstRate;
    if (nyAGI >= NY_RECAPTURE_FORM_A_STOP) {
      return line3; // HARD STOP — whole base at the flat rate
    }
    const line4 = rateScheduleTax(stateTaxableIncome);
    const line5 = line3 - line4;
    const line7 =
      Math.round(((nyAGI - NY_RECAPTURE_AGI_FLOOR) / NY_RECAPTURE_PHASE_IN_DENOM) * 1e4) / 1e4;
    return line4 + line5 * line7;
  }

  // Form B — incremental bands. Select the highest band whose floor the taxable income exceeds
  // (bands are ascending by floor and floors mirror the taxable-income breaks).
  let band = c.bands[0];
  for (const b of c.bands) {
    if (stateTaxableIncome > b.bandFloor) band = b;
  }
  const line3 = rateScheduleTax(stateTaxableIncome);
  const line8 =
    Math.round(
      (Math.min(nyAGI - band.bandFloor, NY_RECAPTURE_PHASE_IN_DENOM) /
        NY_RECAPTURE_PHASE_IN_DENOM) *
        1e4,
    ) / 1e4;
  return line3 + band.recaptureBase + band.incrementalBenefit * line8;
}

// ── Helper: City Tax Calculation ──

/** Resident city income tax (NYC) — before city credits. */
function computeCityTax(
  federalAgi: number,
  federalTaxableIncome: number,
  longTermCapitalGains: number,
  filingStatus: FilingStatus,
  cityCode: string | null,
  taxYear: number,
  cpiRate: number,
  facts: StateBaseFacts = NO_STATE_BASE_FACTS,
): number {
  if (!cityCode) return 0;

  const rules = CITY_TAX_RULES[cityCode.toUpperCase()];
  if (!rules) return 0;
  const baseState = STATE_TAX_RULES[rules.baseStateCode];
  if (!baseState) return 0;

  // The city's base is its parent state's: that state's wage add-back (NYC → NY's
  // 0).
  const wageBack = stateWageAddBack(rules.baseStateCode, facts.wages) * facts.share;
  const group = stateScheduleGroup(filingStatus);
  const { stateTaxableIncome } = resolveStateTaxableBase(
    baseState,
    federalAgi + wageBack,
    federalTaxableIncome + wageBack,
    longTermCapitalGains,
    group,
    taxYear,
    cpiRate,
    facts,
  );

  let brackets = rules.bracketsByGroup[group];
  if (rules.indexed && taxYear > TAX_DATA_LATEST_YEAR) {
    brackets = getAdjustedBrackets(brackets, taxYear, cpiRate);
  }

  return applyBrackets(stateTaxableIncome, brackets);
}

// ── Helper: Tax Credits ──

function computeCredits(
  agi: number,
  filingStatus: FilingStatus,
  dependents: TaxDependents | undefined,
  taxYear: number,
  cpiRate: number = DEFAULT_CPI_RATE,
): TaxCredits {
  const noCredits: TaxCredits = { childTaxCredit: 0, otherDependentCredit: 0, totalCredits: 0, refundableChildTaxCredit: 0 };
  const under17 = Math.max(0, dependents?.childrenUnder17 ?? 0);
  const others = Math.max(0, dependents?.childrenAge17Plus ?? 0);
  if (under17 === 0 && others === 0) return noCredits;

  // NOT INFLATED. The $200,000 / $400,000 phase-out thresholds are fixed in § 24(h)(3), made
  // permanent by OBBBA §70104 with no indexing provision — the NIIT lesson again.
  const threshold = CHILD_TAX_CREDIT.phaseOutThreshold[filingStatus];

  // $2,200 for 2025 and 2026, INDEXED after.
  const childPart = under17 * getChildTaxCreditPerChild(taxYear, cpiRate);
  const otherPart = others * CHILD_TAX_CREDIT.otherDependentCredit;

  // ONE phase-out on the SUM (§ 24(b)): $50 per $1,000 (or part) of AGI over the
  // threshold. It reaches the child part first — a presentational split; the total is the
  // statute's.
  const phaseOutReduction = agi > threshold ? Math.ceil((agi - threshold) / 1000) * CHILD_TAX_CREDIT.phaseOutRate : 0;
  const totalCredits = Math.max(0, childPart + otherPart - phaseOutReduction);
  const childTaxCredit = Math.max(0, childPart - phaseOutReduction);

  return {
    childTaxCredit,
    otherDependentCredit: totalCredits - childTaxCredit,
    totalCredits,
    refundableChildTaxCredit: 0,
  };
}

/**
 * § 24(d) — the refundable part: the least of the credit the tax limit left unused, the
 * per-child cap × children under 17 (the other-dependent part never refunds), and 15% of
 * earned income over $2,500. The three-or-more-children alternative is not modelled: it can
 * only raise the figure, so leaving it out is the cautious side (a stated limitation).
 */
function additionalChildTaxCredit(
  credits: TaxCredits,
  regularTax: number,
  earnedIncome: number,
  childrenUnder17: number,
  taxYear: number,
  cpiRate: number,
): number {
  if (childrenUnder17 <= 0 || credits.totalCredits <= 0) return 0;
  const unusedByTheTaxLimit = credits.totalCredits - Math.min(credits.totalCredits, Math.max(0, regularTax));
  const cap = childrenUnder17 * getRefundableChildTaxCreditCap(taxYear, cpiRate);
  const earnedPart =
    CHILD_TAX_CREDIT.refundableEarnedIncomeRate * Math.max(0, earnedIncome - CHILD_TAX_CREDIT.refundableEarnedIncomeFloor);
  return Math.max(0, Math.min(unusedByTheTaxLimit, cap, earnedPart));
}

// ── Convenience: Create empty income breakdown ──

export function emptyTaxableIncome(): TaxableIncome {
  return {
    w2Wages: 0,
    selfEmploymentIncome: 0,
    rentalIncome: 0,
    investmentIncome: 0,
    qualifiedDividends: 0,
    shortTermCapitalGains: 0,
    longTermCapitalGains: 0,
    pensionIncome: 0,
    socialSecurityBenefits: 0,
    rothWithdrawals: 0,
    otherIncome: 0,
    qualifiedBusinessIncome: undefined,
    qualifiedBusinessW2Wages: undefined,
    isSSTB: undefined,
  };
}
