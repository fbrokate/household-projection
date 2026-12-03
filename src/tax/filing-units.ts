/** A household's tax over its returns — the one path from a tax basis to a household's tax. */
import type { FilingUnit, TaxBasis, TaxBasisFilingStatus } from "../types/tax-basis.js";
import {
  computeAnnualTax,
  type ComputeAnnualTaxOptions,
  type EarnerIncome,
  type TaxableIncome,
  type TaxResult,
} from "./tax-engine.js";
import type { FilingStatus } from "./tax-data.js";

/** One return's share of the household's income, and the status it files. */
export interface ReturnIncome {
  readonly status: TaxBasisFilingStatus;
  readonly filers: readonly string[];
  readonly income: TaxableIncome;
  /** Whether this return claims the household's dependents. */
  readonly claimsDependents: boolean;
}

/** The parts of a basis the seam reads. */
export type HouseholdTaxBasis = Pick<TaxBasis, "filingStatus" | "filingUnit">;

/**
 * Sum the dollar fields of income lines that a return takes a SHARE of. Numbers scale; a
 * nested object of numbers scales field by field.
 */
function scaled<T extends object>(value: T, share: number): T {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(value)) out[k] = (v as number) * share;
  return out as T;
}

/**
 * Split a household's income onto its returns (see the module header for the rule per line).
 * Every dollar of the household's income lands on exactly one return or is shared across them
 * so the shares sum to it — never dropped, never counted twice.
 */
export function splitTaxableIncome(income: TaxableIncome, unit: FilingUnit): ReturnIncome[] {
  const n = unit.returns.length;
  const equal = 1 / n;
  const indexOfMember = new Map<string, number>();
  unit.returns.forEach((r, i) => r.filers.forEach((id) => indexOfMember.set(id, i)));

  // Each earner to their return; an earner with no (or an unknown) member id is shared.
  const earnersByReturn: EarnerIncome[][] = unit.returns.map(() => []);
  const sharedEarners: EarnerIncome[] = [];
  for (const e of income.earners ?? []) {
    const i = e.memberId != null ? indexOfMember.get(e.memberId) : undefined;
    if (i == null) sharedEarners.push(e);
    else earnersByReturn[i]!.push(e);
  }
  for (const e of sharedEarners) {
    for (const list of earnersByReturn) {
      list.push({
        ...e,
        w2Wages: e.w2Wages * equal,
        selfEmploymentIncome: e.selfEmploymentIncome * equal,
        ...(e.section125Deductions != null ? { section125Deductions: e.section125Deductions * equal } : {}),
      });
    }
  }
  const sum = (xs: readonly number[]) => xs.reduce((t, x) => t + x, 0);
  const allEarners = income.earners ?? [];
  const residualW2 = income.w2Wages - sum(allEarners.map((e) => e.w2Wages));
  const residualSe = income.selfEmploymentIncome - sum(allEarners.map((e) => e.selfEmploymentIncome));
  const residual125 = (income.section125Deductions ?? 0) - sum(allEarners.map((e) => e.section125Deductions ?? 0));

  const w2 = earnersByReturn.map((list) => sum(list.map((e) => e.w2Wages)) + residualW2 * equal);
  const se = earnersByReturn.map((list) => sum(list.map((e) => e.selfEmploymentIncome)) + residualSe * equal);
  const totalW2 = sum(w2);
  const totalSe = sum(se);
  const byWages = (i: number) => (totalW2 > 0 ? w2[i]! / totalW2 : equal);
  const bySe = (i: number) => (totalSe > 0 ? se[i]! / totalSe : equal);

  const claims = unit.claimant != null;
  const claimant = claims ? unit.returns.findIndex((r) => r.filers.includes(unit.claimant!.memberId)) : -1;
  if (claims && claimant < 0) throw new Error(`splitTaxableIncome: the claimant ${unit.claimant!.memberId} files on none of the unit's returns`);

  return unit.returns.map((r, i) => {
    const share = equal;
    const ownEarners = earnersByReturn[i]!;
    const own125 = sum(ownEarners.map((e) => e.section125Deductions ?? 0)) + residual125 * equal;
    const isClaimant = claims && i === claimant;
    const out: TaxableIncome = {
      w2Wages: w2[i]!,
      selfEmploymentIncome: se[i]!,
      rentalIncome: income.rentalIncome * share,
      investmentIncome: income.investmentIncome * share,
      shortTermCapitalGains: income.shortTermCapitalGains * share,
      longTermCapitalGains: income.longTermCapitalGains * share,
      pensionIncome: income.pensionIncome * share,
      socialSecurityBenefits: income.socialSecurityBenefits * share,
      rothWithdrawals: income.rothWithdrawals * share,
      otherIncome: income.otherIncome * share,
    };
    if (income.shortTermCapitalLoss != null) out.shortTermCapitalLoss = income.shortTermCapitalLoss * share;
    if (income.longTermCapitalLoss != null) out.longTermCapitalLoss = income.longTermCapitalLoss * share;
    if (income.section1244Loss != null) out.section1244Loss = scaled(income.section1244Loss, share);
    if (income.capitalLossCarryforward != null) out.capitalLossCarryforward = scaled(income.capitalLossCarryforward, share);
    if (income.qualifiedDividends != null) out.qualifiedDividends = income.qualifiedDividends * share;
    if (income.itemizedDeductions != null) out.itemizedDeductions = scaled(income.itemizedDeductions, share);
    if (income.qualifiedBusinessIncome != null) out.qualifiedBusinessIncome = income.qualifiedBusinessIncome * bySe(i);
    if (income.qualifiedBusinessW2Wages != null) out.qualifiedBusinessW2Wages = income.qualifiedBusinessW2Wages * bySe(i);
    if (income.isSSTB != null) out.isSSTB = income.isSSTB;
    if (income.earners != null) out.earners = ownEarners;
    if (income.electiveDeferrals != null) out.electiveDeferrals = income.electiveDeferrals * byWages(i);
    if (income.section125Deductions != null) out.section125Deductions = own125;
    if (income.nonFicaCompensation != null) out.nonFicaCompensation = income.nonFicaCompensation * byWages(i);
    if (income.isoBargainElement != null) out.isoBargainElement = income.isoBargainElement * share;
    if (income.amtDispositionAdjustment != null) out.amtDispositionAdjustment = income.amtDispositionAdjustment * share;
    if (income.minimumTaxCreditAvailable != null) out.minimumTaxCreditAvailable = income.minimumTaxCreditAvailable * share;
    if (income.isoDispositionAmtReversal != null) out.isoDispositionAmtReversal = income.isoDispositionAmtReversal * share;
    if (income.section1202Gain != null) out.section1202Gain = income.section1202Gain * share;
    if (income.section1202ExcludedGain != null) out.section1202ExcludedGain = income.section1202ExcludedGain * share;
    if (income.residency != null) out.residency = income.residency;
    if (income.sourcedPay != null) out.sourcedPay = income.sourcedPay.map((l) => ({ ...l, amount: l.amount * byWages(i) }));
    if (income.dependents != null && (isClaimant || !claims)) {
      // No claimant rule (no dependents on file) but the income carries some: the first return
      // claims them.
      if (isClaimant || i === 0) out.dependents = income.dependents;
    }
    return {
      status: isClaimant ? unit.claimant!.status : r.status,
      filers: r.filers,
      income: out,
      claimsDependents: out.dependents != null,
    };
  });
}

/**
 * Sum a household's returns into one result — dollars add; a rate that is a ratio is
 * recomputed over the household (Σ tax ÷ Σ gross); a rate on the NEXT dollar is the claimant's
 * return (`unit.claimant`, `claimantOf`'s pick — on arms 2–3 the higher earner; labelled with
 * the rest). Flags OR. The statutory constants a result reports (the AMT's threshold and
 * breakpoint) are the first return's: they describe a status, and no reader sums them.
 */
export function combineTaxResults(
  results: readonly TaxResult[],
  grosses: readonly number[],
  primary: number,
): TaxResult {
  const p = results[primary]!;
  const sum = (f: (r: TaxResult) => number) => results.reduce((t, r) => t + f(r), 0);
  const totalGross = grosses.reduce((t, g) => t + g, 0);
  const federalTotalTax = sum((r) => r.federalTotalTax);
  const stateTax = sum((r) => r.stateTax);
  const cityTax = sum((r) => r.cityTax);
  const totalIncomeTaxBurden = sum((r) => r.totalIncomeTaxBurden);
  const itemized = results.filter((r) => r.itemizedTotal != null);
  const losses = results.filter((r) => r.capitalLoss != null);

  const out = {
    federalIncomeTax: sum((r) => r.federalIncomeTax),
    ficaTax: sum((r) => r.ficaTax),
    additionalMedicareTax: sum((r) => r.additionalMedicareTax),
    additionalMedicareParts: {
      wages: sum((r) => r.additionalMedicareParts.wages),
      selfEmployment: sum((r) => r.additionalMedicareParts.selfEmployment),
    },
    selfEmploymentTax: sum((r) => r.selfEmploymentTax),
    niit: sum((r) => r.niit),
    stateTax,
    cityTax,
    credits: {
      childTaxCredit: sum((r) => r.credits.childTaxCredit),
      otherDependentCredit: sum((r) => r.credits.otherDependentCredit),
      totalCredits: sum((r) => r.credits.totalCredits),
      refundableChildTaxCredit: sum((r) => r.credits.refundableChildTaxCredit),
    },
    qbiDeduction: {
      deduction: sum((r) => r.qbiDeduction.deduction),
      wasLimited: results.some((r) => r.qbiDeduction.wasLimited),
      phaseOutPercentage: Math.max(...results.map((r) => r.qbiDeduction.phaseOutPercentage)),
      basicAmount: sum((r) => r.qbiDeduction.basicAmount),
      wageLimitAmount: sum((r) => r.qbiDeduction.wageLimitAmount),
    },
    amt: {
      ...p.amt,
      amtLiability: sum((r) => r.amt.amtLiability),
      amtExemption: sum((r) => r.amt.amtExemption),
      amtExemptionAfterPhaseOut: sum((r) => r.amt.amtExemptionAfterPhaseOut),
      amti: sum((r) => r.amt.amti),
      tentativeMinimumTax: sum((r) => r.amt.tentativeMinimumTax),
      isAMTTriggered: results.some((r) => r.amt.isAMTTriggered),
      creditGenerated: sum((r) => r.amt.creditGenerated),
      creditUsed: sum((r) => r.amt.creditUsed),
    },
  } as TaxResult;
  if (losses.length > 0) {
    out.capitalLoss = {
      netting: losses[0]!.capitalLoss!.netting,
      carryforward: {
        shortTerm: losses.reduce((t, r) => t + r.capitalLoss!.carryforward.shortTerm, 0),
        longTerm: losses.reduce((t, r) => t + r.capitalLoss!.carryforward.longTerm, 0),
      },
      said: losses[0]!.capitalLoss!.said,
    };
  }
  out.totalTax = sum((r) => r.totalTax);
  out.federalTotalTax = federalTotalTax;
  out.totalIncomeTaxBurden = totalIncomeTaxBurden;
  out.effectiveFederalRate = totalGross > 0 ? federalTotalTax / totalGross : 0;
  out.effectiveStateRate = totalGross > 0 ? (stateTax + cityTax) / totalGross : 0;
  out.effectiveTotalRate = totalGross > 0 ? totalIncomeTaxBurden / totalGross : 0;
  out.marginalFederalRate = p.marginalFederalRate;
  out.marginalSubnationalRate = p.marginalSubnationalRate;
  out.agi = sum((r) => r.agi);
  out.taxableIncome = sum((r) => r.taxableIncome);
  out.deductionMethod = p.deductionMethod;
  out.deductionAmount = sum((r) => r.deductionAmount);
  out.itemizedTotal = itemized.length > 0 ? itemized.reduce((t, r) => t + r.itemizedTotal!, 0) : null;
  if (p.residency != null) out.residency = p.residency;
  if (p.equitySourcing != null) out.equitySourcing = p.equitySourcing;
  return out;
}

/** What `computeHouseholdTaxReturns` hands back: the household's result and each return's. */
export interface HouseholdTax {
  readonly result: TaxResult;
  /**
   * The return that answers the household's next-dollar figures — the dependents' claimant,
   * else the higher earner (0 for one return). A bracket POSITION is this return's: the
   * household's next dollar lands on it.
   */
  readonly primary: number;
  /** One per return, in the basis's return order; a one-return household's is its result. */
  readonly returns: readonly {
    readonly status: TaxBasisFilingStatus;
    readonly filers: readonly string[];
    /** The income this return was computed on (the household's own, for one return). */
    readonly income: TaxableIncome;
    readonly result: TaxResult;
  }[];
}

/**
 * The one path from a household's income and its tax basis to its tax.
 * One return → `computeAnnualTax(income, basis.filingStatus, …)`, unchanged.
 * More → each return on its own status, summed.
 */
export function computeHouseholdTax(
  income: TaxableIncome,
  basis: HouseholdTaxBasis,
  stateCode: string | null,
  taxYear: number,
  cpiRate?: number,
  cityCode: string | null = null,
  options?: ComputeAnnualTaxOptions,
): TaxResult {
  const unit = basis.filingUnit;
  if (unit == null) return computeAnnualTax(income, basis.filingStatus as FilingStatus, stateCode, taxYear, cpiRate, cityCode, options);
  return computeHouseholdTaxReturns(income, basis, stateCode, taxYear, cpiRate, cityCode, options).result;
}

export function computeHouseholdTaxReturns(
  income: TaxableIncome,
  basis: HouseholdTaxBasis,
  stateCode: string | null,
  taxYear: number,
  cpiRate?: number,
  cityCode: string | null = null,
  options?: ComputeAnnualTaxOptions,
): HouseholdTax {
  const unit = basis.filingUnit;
  if (unit == null) {
    const result = computeAnnualTax(income, basis.filingStatus as FilingStatus, stateCode, taxYear, cpiRate, cityCode, options);
    return { result, primary: 0, returns: [{ status: basis.filingStatus, filers: [], income, result }] };
  }
  const split = splitTaxableIncome(income, unit);
  const grosses: number[] = [];
  const results = split.map((r) => {
    const grossOut = { totalGross: 0 };
    const result = computeAnnualTax(r.income, r.status as FilingStatus, stateCode, taxYear, cpiRate, cityCode, {
      ...options,
      grossOut,
    });
    grosses.push(grossOut.totalGross);
    return result;
  });
  // The primary return — the claimant's, else the higher earner's — answers the next-dollar
  // rates.
  let primary = split.findIndex((r) => r.claimsDependents);
  if (primary < 0) {
    primary = 0;
    for (let i = 1; i < split.length; i++) {
      const a = split[i]!.income;
      const b = split[primary]!.income;
      if (a.w2Wages + a.selfEmploymentIncome > b.w2Wages + b.selfEmploymentIncome) primary = i;
    }
  }
  return {
    result: combineTaxResults(results, grosses, primary),
    primary,
    returns: split.map((r, i) => ({ status: r.status, filers: r.filers, income: r.income, result: results[i]! })),
  };
}
