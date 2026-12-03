/**
 * Savings into a tax-deferred account are pre-tax deferrals.
 *
 * The projection engine lands each year's invested savings in the pools the household already
 * holds, in proportion.
 */

import { getCatchUpEligibility, getLimitsForYear } from "./contribution-limits.js";

/** What kind of tax-deferred account a holding is — it decides the cap. */
export type DeferredPlanKind = "EMPLOYER_PLAN" | "IRA";

/**
 * How an income source's dollars relate to income-tax wages.
 *
 * `GROSS` — before pre-tax deductions: a paystub's gross, a typed salary, or a source whose
 * provenance we do not know (treated as gross, and said so). `BOX1` — W-2 Box 1 wages, which a
 * tax return reports: pre-tax deferrals are already out of them.
 */
export type WageBasis = "GROSS" | "BOX1";

/** One tax-deferred account, as the attribution reads it. */
export interface TaxDeferredHolding {
  /** The owning member's id; `null` for a JOINT / unspecified account. */
  readonly ownerId: string | null;
  readonly planKind: DeferredPlanKind;
  /** Today's balance — the attribution weight. */
  readonly balance: number;
}

/** One member in one year, as the attribution reads them. */
export interface DeferralEarner {
  readonly memberId: string;
  /** Age in THIS year, or `null` when unknown (no catch-up is assumed). */
  readonly age: number | null;
  /** All W-2 wages this year, whatever their basis. */
  readonly w2Wages: number;
  /** The part of `w2Wages` stated GROSS — what a deferral may come off. */
  readonly grossW2Wages: number;
}

/** What one year's deferred share does. All figures annual dollars, ≥ 0. */
export interface DeferralAllocation {
  /** What lands in the tax-deferred pool. */
  readonly landedDeferred: number;
  /** What comes off income-tax wages — `TaxableIncome.electiveDeferrals`. */
  readonly deductible: number;
  /** The rest of the requested share: to the taxable pool, WITH basis. */
  readonly overflowToTaxable: number;

  readonly landedByEarner?: readonly { readonly plan: number; readonly ira: number }[];
}

/** An earner's slot when they put nothing into a plan or an IRA this year (shared, frozen). */
const NOTHING_USED = Object.freeze({ plan: 0, ira: 0 });

const NO_DEFERRAL = (requested: number): DeferralAllocation => ({
  landedDeferred: 0,
  deductible: 0,
  overflowToTaxable: Math.max(0, requested),
});

const IRA_NAME = /(^|[^A-Za-z])IRA([^A-Za-z]|$)/;

export function deferredPlanKindFor(accountName: string): DeferredPlanKind {
  return IRA_NAME.test(accountName) ? "IRA" : "EMPLOYER_PLAN";
}

/** An income source's wage basis from its provenance key (`IncomeSource.sourceType`). */
export function wageBasisForProvenance(sourceType: string | null | undefined): WageBasis {
  return sourceType === "TAX_RETURN" ? "BOX1" : "GROSS";
}

/**
 * The year's contribution limit for one member on one kind of account — the base limit plus
 * the catch-up their age that year allows.
 */
/** rate → (year · kind · band) → cap. Numeric keys: this is on the engine's hot path. */
const CAP_MEMO = new Map<number, Map<number, number>>();

export function electiveDeferralCap(
  kind: DeferredPlanKind,
  age: number | null,
  year: number,
  inflationRate: number,
): number {
  // Memoised by the only thing age changes — which catch-up band.
  const band = age == null ? 0 : age >= 60 && age <= 63 ? 3 : age >= 50 ? 2 : 1;
  const key = year * 8 + (kind === "IRA" ? 4 : 0) + band;
  let byRate = CAP_MEMO.get(inflationRate);
  if (byRate == null) {
    byRate = new Map();
    CAP_MEMO.set(inflationRate, byRate);
  }
  const hit = byRate.get(key);
  if (hit !== undefined) return hit;
  const cap = computeElectiveDeferralCap(kind, age, year, inflationRate);
  byRate.set(key, cap);
  return cap;
}

function computeElectiveDeferralCap(
  kind: DeferredPlanKind,
  age: number | null,
  year: number,
  inflationRate: number,
): number {
  const limits = getLimitsForYear(year, inflationRate);
  const catchUp = age == null ? null : getCatchUpEligibility(age, year, inflationRate);
  if (kind === "IRA") return limits.baseIRA + (catchUp?.maxAdditionalIRA ?? 0);
  return limits.base401k + (catchUp?.maxAdditional401k ?? 0);
}

/**
 * One holding's share, asked of its owner — or, for a JOINT holding, of every W-2 earner by
 * wages. An owner with no W-2 wages this year cannot defer: the share is not asked of anyone,
 * and overflows.
 */
function giveShare(
  earners: readonly DeferralEarner[],
  totalWages: number,
  into: number[],
  share: number,
  ownerId: string | null,
): void {
  if (ownerId != null) {
    for (let j = 0; j < earners.length; j++) {
      const e = earners[j]!;
      if (e.memberId === ownerId && e.w2Wages > 0) {
        into[j] += share;
        return;
      }
    }
    return;
  }
  for (let j = 0; j < earners.length; j++) {
    const e = earners[j]!;
    if (e.w2Wages > 0) into[j] += share * (e.w2Wages / totalWages);
  }
}

/**
 * One year's deferred share: Who defers it, up to what, and what comes off WAGES. `requested`
 * is the dollars the allocator would land in the deferred pool this year (`investableSavings ×
 * deferredPool / pools`).
 *
 * `holdings` absent or weightless means the caller could not say who owns the deferred pool (a
 * hand-assembled snapshot): the whole pool is treated as one JOINT employer plan, split across
 * the year's W-2 earners by wages.
 */
export function allocateElectiveDeferral(
  requested: number,
  holdings: readonly TaxDeferredHolding[] | undefined,
  earners: readonly DeferralEarner[],
  year: number,
  inflationRate: number,
): DeferralAllocation {
  if (!(requested > 0)) return NO_DEFERRAL(0);
  // Written as plain loops over the earners' index — it runs several times per saving year on
  // every Monte Carlo path; the rules are unchanged.
  const n = earners.length;
  let totalWages = 0;
  for (let j = 0; j < n; j++) if (earners[j]!.w2Wages > 0) totalWages += earners[j]!.w2Wages;
  if (totalWages === 0) return NO_DEFERRAL(requested);

  let totalWeight = 0;
  const list = holdings ?? [];
  for (const h of list) if (h.balance > 0) totalWeight += h.balance;

  // What each earner is asked to put into each kind of account.
  const askPlan = new Array<number>(n).fill(0);
  const askIra = new Array<number>(n).fill(0);
  if (totalWeight > 0) {
    for (const h of list) {
      if (h.balance > 0) {
        giveShare(earners, totalWages, h.planKind === "IRA" ? askIra : askPlan, requested * (h.balance / totalWeight), h.ownerId);
      }
    }
  } else {
    giveShare(earners, totalWages, askPlan, requested, null);
  }

  let landedDeferred = 0;
  let deductible = 0;
  // One shared zero for the earners who defer nothing (most calls): no closure, no object per
  // earner.
  const landedByEarner = new Array<{ readonly plan: number; readonly ira: number }>(n).fill(NOTHING_USED);
  for (let j = 0; j < n; j++) {
    const e = earners[j]!;
    if (!(e.w2Wages > 0) || (askPlan[j] === 0 && askIra[j] === 0)) continue;
    const plan = Math.min(askPlan[j]!, electiveDeferralCap("EMPLOYER_PLAN", e.age, year, inflationRate), e.w2Wages);
    const ira = Math.min(askIra[j]!, electiveDeferralCap("IRA", e.age, year, inflationRate), e.w2Wages);
    landedDeferred += plan + ira;
    landedByEarner[j] = { plan, ira };

    deductible += Math.min(plan, Math.max(0, e.grossW2Wages)) + ira;
  }
  return {
    landedDeferred,
    deductible,
    overflowToTaxable: Math.max(0, requested - landedDeferred),
    landedByEarner,
  };
}
