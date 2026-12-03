/**
 * Who claims the children — DECIDED ONCE.
 *
 * An unmarried couple with dependents files two returns, and one of them claims the children
 * (head of household when a child qualifies). Who claims was re-picked INSIDE the tax split
 * from the wages being taxed (`splitTaxableIncome`: the most W-2 + self-employment income). On
 * observed pay that is circular: the gross-up solves each adult's pay before tax FROM their
 * take-home through the returns, and the return that claims pays less tax, so its solved gross
 * falls below the other's, which hands the claim across and back — "the gross-up did not
 * converge" for take-homes within about $1,000–1,500.
 *
 * So the claimant is decided ONCE, from the solve's INPUTS, before any tax runs, and carried
 * on `FilingUnit.claimant.memberId`. The split, the gross-up and the projection all read that
 * one field; nothing re-picks.
 *
 * The arms:
 *  1. A child told to be one partner's own → that partner. No store holds it today — the arm waits its store; not built here.
 *  2. Every filing adult's pay before tax is KNOWN — a statement of pay (told, a paystub, a return: `isPayStatement`),
 *     self-employment included → the larger.
 *  3. Else every filing adult's take-home is Read or told → the larger. Per adult, the first that
 *     exists: (i) their read deposits (`readTakeHomeAnnual`); (ii) their latest paystub's net, annualised by its pay
 *     frequency; (iii) their live told take-home × 12. A told take-home is told pay.
 *  4. Else, or on an exact tie at the arm that decided → the first adult on the returns (member order).
 * Never the estimated pay before tax (a stated estimate, or a BANK_OBSERVED solved gross): it is computed FROM the
 * claimant's return, so it cannot decide the claimant.
 */
import type { ClaimantArm } from "../types/tax-basis.js";

export type { ClaimantArm };

/** One adult's claimant inputs, a year. `null` = not known / not read. */
export interface ClaimantPay {
  /** Pay before tax from statements of pay (W-2 + self-employment), never an estimate. */
  readonly knownPayBeforeTax: number | null;
  /**
   * The take-home arm 3 reads, a year — the first that exists: the read deposits (observed pay
   * that lands), else the latest paystub's net annualised, else the live told take-home × 12.
   * Never an estimate.
   */
  readonly takeHome: number | null;

  readonly countsAsZero: boolean;
}

export interface ClaimantDecision {
  readonly memberId: string;
  readonly arm: ClaimantArm;
}

/** The adult with the larger figure, or `null` on an exact tie for the largest. */
function larger(adults: readonly string[], figure: (id: string) => number): string | null {
  const ranked = [...adults].sort((a, b) => figure(b) - figure(a));
  return ranked.length > 1 && figure(ranked[0]!) === figure(ranked[1]!) ? null : ranked[0]!;
}

/**
 * THE CLAIMANT. `filers` are the filing adults in member order (the first adult first); `pay`
 * holds each one's inputs (an adult absent from it has neither). Throws on no filer — a filing
 * unit has two or more.
 */
export function claimantOf(filers: readonly string[], pay: ReadonlyMap<string, ClaimantPay>): ClaimantDecision {
  if (filers.length === 0) throw new Error("claimantOf: no filing adult — a filing unit names two or more");
  const first: ClaimantDecision = { memberId: filers[0]!, arm: "firstAdult" };

  const at = (id: string, figure: "knownPayBeforeTax" | "takeHome"): number | null => {
    const p = pay.get(id);
    return p?.countsAsZero === true ? 0 : (p?.[figure] ?? null);
  };
  for (const [figure, arm] of [["knownPayBeforeTax", "knownPay"], ["takeHome", "takeHome"]] as const) {
    if (filers.every((id) => at(id, figure) != null)) {
      const id = larger(filers, (x) => at(x, figure)!);
      return id == null ? first : { memberId: id, arm };
    }
  }
  return first;
}

/**
 * The unit with its claimant decided from `pay` over its own filers (member order) — the live
 * reader's form. A unit with no claimant (no dependents) is returned as is.
 */
export function withClaimant<U extends { readonly returns: readonly { readonly filers: readonly string[] }[]; readonly claimant: { readonly memberId: string; readonly arm: ClaimantArm } | null }>(
  unit: U,
  pay: ReadonlyMap<string, ClaimantPay>,
): U {
  if (unit.claimant == null) return unit;
  return { ...unit, claimant: { ...unit.claimant, ...claimantOf(unit.returns.flatMap((r) => r.filers), pay) } };
}
