/** The roth share lands only where someone may contribute it. */

import { rothIraPhaseOut, type FilingStatus, type PhaseOutRange } from "../tax/tax-data.js";
import {
  electiveDeferralCap,
  type DeferralEarner,
  type DeferredPlanKind,
} from "./elective-deferrals.js";

/** One account inside the tax-exempt pool, by owner and kind. */
export interface TaxExemptHolding {
  /** The owning member's id; `null` for a joint / unspecified account. */
  readonly ownerId: string | null;
  /** `IRA` = a Roth IRA; `EMPLOYER_PLAN` = a designated Roth in a 401(k)/403(b). */
  readonly planKind: DeferredPlanKind;
  readonly balance: number;
}

export interface RothAllocation {
  /** What lands in the tax-exempt pool. */
  readonly landedExempt: number;
  /** The rest: to taxable, WITH basis. */
  readonly overflowToTaxable: number;
}

/**
 * THE PUB. 590-A WORKSHEET — a Roth IRA limit after the MAGI phase-out. `limit` is the §219
 * amount for the member (base + catch-up). Exported for its KATs.
 */
export function rothIraLimitAfterPhaseOut(limit: number, magi: number, range: PhaseOutRange): number {
  if (!(limit > 0)) return 0;
  if (magi <= range.lower) return limit;
  if (magi >= range.upper) return 0;
  const raw = (limit * (range.upper - magi)) / (range.upper - range.lower);
  const roundedUp = Math.ceil(raw / 10) * 10;
  if (roundedUp > 0 && roundedUp < 200) return 200;
  return Math.min(limit, roundedUp);
}

/** The filing statuses the phase-out table keys on; anything else reads as single. */
function phaseOutStatus(status: string | null): FilingStatus {
  switch (status) {
    case "MARRIED_FILING_JOINTLY":
    case "MARRIED_FILING_SEPARATELY":
    case "QUALIFYING_WIDOW":
    case "HEAD_OF_HOUSEHOLD":
      return status;
    default:
      return "SINGLE";
  }
}

export interface RothAllocationArgs {
  readonly requested: number;
  readonly holdings: readonly TaxExemptHolding[] | undefined;
  readonly earners: readonly DeferralEarner[];
  readonly year: number;
  readonly inflationRate: number;
  /** The year's filing status (`null` = unknown → the single range). */
  readonly filingStatus: string | null;
  /** The household's MAGI this year — the engine year's AGI. */
  readonly magi: number;

  readonly magiByMember?: ReadonlyMap<string, number> | null;
  /** What each earner (same index) already put into a plan / a traditional IRA. */
  readonly usedByEarner?: readonly { readonly plan: number; readonly ira: number }[];
}

/**
 * status → year → the Roth IRA phase-out range. A LAW table (Notice 2025-67 and its indexing),
 * never a household figure — the same caller-side memo as `CAP_MEMO`
 * (`elective-deferrals.ts`), because the engine asks every saving year of every Monte Carlo
 * path. `rothIraPhaseOut` reads the default CPI rate, so status and year are the whole key.
 */
const PHASE_OUT_MEMO = new Map<FilingStatus, Map<number, PhaseOutRange>>();

function phaseOutRangeOf(status: FilingStatus, year: number): PhaseOutRange {
  let byYear = PHASE_OUT_MEMO.get(status);
  if (byYear == null) {
    byYear = new Map();
    PHASE_OUT_MEMO.set(status, byYear);
  }
  let range = byYear.get(year);
  if (range == null) {
    range = rothIraPhaseOut(status, year);
    byYear.set(year, range);
  }
  return range;
}

/**
 * Attribute `amount` to its owner's slot, or — a joint / unowned holding, or an owner who is
 * not one of the year's earners — across the W-2 earners by wages.
 */
function giveTo(
  target: number[],
  amount: number,
  ownerId: string | null,
  earners: readonly DeferralEarner[],
  totalWages: number,
): void {
  if (ownerId != null) {
    for (let k = 0; k < earners.length; k++) {
      if (earners[k]!.memberId === ownerId) {
        target[k] += amount;
        return;
      }
    }
  }
  for (let k = 0; k < earners.length; k++) {
    const e = earners[k]!;
    if (e.w2Wages > 0) target[k] += amount * (e.w2Wages / totalWages);
  }
}

/** The one answer — how much of a year's Roth share may land, and the rest. */
export function allocateRothContribution(a: RothAllocationArgs): RothAllocation {
  const requested = Math.max(0, a.requested);
  if (requested === 0) return { landedExempt: 0, overflowToTaxable: 0 };
  const earners = a.earners;
  const n = earners.length;
  let totalWages = 0;
  for (const e of earners) if (e.w2Wages > 0) totalWages += e.w2Wages;
  if (totalWages === 0) return { landedExempt: 0, overflowToTaxable: requested };

  const holdings = a.holdings ?? [];
  const status = phaseOutStatus(a.filingStatus);
  const range = phaseOutRangeOf(status, a.year);
  // At or above the range a Roth IRA takes $0 (the worksheet's own answer), so with no
  // designated-Roth balance on file nothing can land: the whole share is after-tax money,
  // exactly what the loop below would conclude — without building it every saving year of
  // every path.
  const magiOf = (j: number): number => a.magiByMember?.get(earners[j]!.memberId) ?? a.magi;
  const everyMagiOver = a.magiByMember == null ? a.magi >= range.upper : earners.every((_, j) => magiOf(j) >= range.upper);
  if (everyMagiOver && !holdings.some((h) => h.balance > 0 && h.planKind !== "IRA")) {
    return { landedExempt: 0, overflowToTaxable: requested };
  }

  // Attribute the request to owners, by kind.
  const askIra = new Array<number>(n).fill(0);
  const askPlan = new Array<number>(n).fill(0);
  let weight = 0;
  for (const h of holdings) if (h.balance > 0) weight += h.balance;
  if (weight > 0) {
    for (const h of holdings) {
      if (h.balance > 0) giveTo(h.planKind === "IRA" ? askIra : askPlan, requested * (h.balance / weight), h.ownerId, earners, totalWages);
    }
  } else {
    // No Roth account on file: an IRA is the only Roth anyone may open alone.
    giveTo(askIra, requested, null, earners, totalWages);
  }

  const joint = status === "MARRIED_FILING_JOINTLY";
  const used = a.usedByEarner;

  let landed = 0;
  const iraLanded = new Array<number>(n).fill(0);
  for (let j = 0; j < n; j++) {
    const e = earners[j]!;
    // Designated Roth: the §402(g) limit less the pre-tax deferrals, within wages.
    if (askPlan[j]! > 0 && e.w2Wages > 0) {
      const room = Math.max(0, Math.min(electiveDeferralCap("EMPLOYER_PLAN", e.age, a.year, a.inflationRate), e.w2Wages) - (used?.[j]!.plan ?? 0));
      landed += Math.min(askPlan[j]!, room);
    }
  }
  for (let j = 0; j < n; j++) {
    if (!(askIra[j]! > 0)) continue;
    const e = earners[j]!;
    const limit219 = electiveDeferralCap("IRA", e.age, a.year, a.inflationRate);
    const afterPhaseOut = rothIraLimitAfterPhaseOut(limit219, magiOf(j), range);
    // Sums in index order, from 0 — the order the figures were pinned in.
    let others = 0;
    let usedIraOthers = 0;
    let landedIraOthers = 0;
    for (let k = 0; k < n; k++) {
      if (k === j) continue;
      others += Math.max(0, earners[k]!.w2Wages);
      usedIraOthers += used?.[k]!.ira ?? 0;
      landedIraOthers += iraLanded[k]!;
    }
    const othersIra = usedIraOthers + landedIraOthers;
    const usedIra = used?.[j]!.ira ?? 0;
    const compensation = joint ? Math.max(0, e.w2Wages) + Math.max(0, others - othersIra) : Math.max(0, e.w2Wages);
    const room = Math.max(0, Math.min(afterPhaseOut, limit219 - usedIra, compensation - usedIra));
    const take = Math.min(askIra[j]!, room);
    iraLanded[j] = take;
    landed += take;
  }
  return { landedExempt: landed, overflowToTaxable: Math.max(0, requested - landed) };
}
