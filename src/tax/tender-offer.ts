/**
 * A tender offer — What is pay and what is gain.
 *
 * A tender is a dated sale. When the buyer is the company, or a party tied to it, and pays
 * employees above the shares' value, the excess can be PAY: wages with FICA, on the lot
 * member's own earner row.
 */
import { fmv409aIsCurrent } from "./iso-exercise.js";

export type TenderColumn = "YES" | "NO";

export interface TenderSplitInput {
  /** The line's dollars in its year (nominal — the company's own price). */
  readonly proceeds: number;
  /**
   * The shares tendered: the line's `sharesSold`, else the lot's whole count; `null` =
   * unknown.
   */
  readonly shares: number | null;
  /** The shares' basis — Σ of the slices tendered. */
  readonly basis: number;
  readonly fmv409aPerShare: number | null;
  readonly fmv409aOn: string | null;
  /**
   * The tender's month index (`year × 12 + month − 1`) — what the 409A's age is measured
   * against.
   */
  readonly monthIndex: number;
  readonly column: TenderColumn;
}

export interface TenderSplit {
  readonly payPart: number;
  /**
   * What the shares realise: `proceeds − payPart`. The gain is this less the basis, floored at
   * 0.
   */
  readonly amountRealised: number;
  /**
   * The 409A value per share read for the split — `null` when no current 409A could be
   * applied.
   */
  readonly value409aPerShare: number | null;
}

/**
 * Whether the lot's 409A can split this tender: a value, current at the tender month, and a
 * share count.
 */
export function tender409aUsable(
  i: Pick<TenderSplitInput, "shares" | "fmv409aPerShare" | "fmv409aOn" | "monthIndex">,
): boolean {
  return (
    i.fmv409aPerShare != null &&
    i.fmv409aPerShare >= 0 &&
    i.shares != null &&
    i.shares > 0 &&
    fmv409aIsCurrent(i.fmv409aOn, i.monthIndex)
  );
}

export function tenderSplit(i: TenderSplitInput): TenderSplit {
  const proceeds = Math.max(0, i.proceeds);
  if (i.column === "NO") return { payPart: 0, amountRealised: proceeds, value409aPerShare: null };
  if (tender409aUsable(i)) {
    const value = Math.min(proceeds, i.fmv409aPerShare! * i.shares!);
    return { payPart: proceeds - value, amountRealised: value, value409aPerShare: i.fmv409aPerShare };
  }

  const realised = Math.min(proceeds, Math.max(0, i.basis));
  return { payPart: proceeds - realised, amountRealised: realised, value409aPerShare: null };
}

/** The answer the projection reads. */
export function payPartStatedForProjection<A extends string>(stated: A | null | undefined, usable409a: boolean): A | null {
  if (stated == null) return null;
  return stated === "YES" && !usable409a ? null : stated;
}

export const TENDER_SAID = {
  question: "tender.question.pay_part",

  help409a: "tender.help.fmv_409a",

  payPartNo409a: "tender.said.pay_part_no_current_409a",

  payPartNoMember: "tender.said.pay_part_no_member",

  higherProjected: "tender.said.higher_column_projected",

  variantLongTerm: "sale.variant.long_term",

  variantNextTier: "sale.variant.next_section_1202_tier",

  waitingPriceRiskDescribed: "sale.said.waiting_price_risk_described",
} as const;

export type TenderSaid = (typeof TENDER_SAID)[keyof typeof TENDER_SAID];
