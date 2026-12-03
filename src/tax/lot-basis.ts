/** A lot's basis — The one producer. */
import { monthOnlyDate } from "./holding-period.js";

/**
 * The day a lot's holding period (and the §1202 tier clock) runs from: the stored day, or the
 * LAST day of a month-only answer. `null` = not given.
 */
export function lotAcquiredOnCautious(lot: {
  readonly acquiredOn: string | null;
  readonly acquiredMonthOnly: boolean;
}): string | null {
  return lot.acquiredOn == null ? null : monthOnlyDate(lot.acquiredOn, lot.acquiredMonthOnly, "last");
}

/** The refusal code (422) a row earns by selling more shares of a lot than it holds. */
export type SaleSharesRefusalCode = "sale_shares_exceed_lot";

/** A SALE line as the over-sale rule reads it. */
export interface SaleSharesLine {
  readonly equityLotId?: string | null;
  readonly sharesSold?: number | null;
}

export function saleSharesRefusal(
  saleLines: readonly SaleSharesLine[],
  sharesOfLot: (lotId: string) => number | null,
  soldElsewhere: readonly SaleSharesLine[] = [],
): { readonly code: SaleSharesRefusalCode; readonly lineIndex: number } | null {
  const sold = new Map<string, number>();
  const lines = new Map<string, number>();
  const count = (l: SaleSharesLine): boolean => {
    if (l.equityLotId == null) return false;
    const held = sharesOfLot(l.equityLotId);
    lines.set(l.equityLotId, (lines.get(l.equityLotId) ?? 0) + 1);
    if (held == null || !(held > 0)) return (lines.get(l.equityLotId) ?? 0) > 1;
    const total = (sold.get(l.equityLotId) ?? 0) + (l.sharesSold ?? held);
    sold.set(l.equityLotId, total);

    return total > held + 1e-6;
  };
  for (const l of soldElsewhere) count(l);
  for (const [i, l] of saleLines.entries()) {
    if (count(l)) return { code: "sale_shares_exceed_lot", lineIndex: i };
  }
  return null;
}

/** The lot facts a basis reads. */
export interface LotBasisLot {
  readonly kind: string;
  readonly shares: number | null;
  readonly pricePaidPerShare: number | null;
  readonly valueAtAcquisitionPerShare: number | null;
  readonly costBasisTotal: number | null;
}

/** A fact the basis needed and did not have (each read as $0). */
export type LotBasisGap = "shares" | "pricePaidPerShare" | "valueAtAcquisitionPerShare";

export interface LotBasis {
  /** The regular-tax basis of the shares sold, ≥ 0. */
  readonly basis: number;
  readonly from: "STATED_TOTAL" | "PER_SHARE";
  /** Every component that read $0 because it was missing. Empty = a complete basis. */
  readonly missing: readonly LotBasisGap[];
}

const known = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);

/** The per-share basis by kind, and the components it lacked. */
function perShare(lot: LotBasisLot): { perShare: number; missing: LotBasisGap[] } {
  const price = lot.pricePaidPerShare;
  const value = lot.valueAtAcquisitionPerShare;
  switch (lot.kind) {
    case "NSO": {
      // strike + spread; spread = value − strike, taxed at exercise.
      const strike = known(price) ? price : 0;
      const spread = known(value) ? Math.max(0, value - strike) : 0;
      const missing: LotBasisGap[] = [];
      if (!known(price) && !known(value)) missing.push("pricePaidPerShare");
      if (!known(value)) missing.push("valueAtAcquisitionPerShare");
      return { perShare: strike + spread, missing };
    }
    case "RSU":
      return known(value) ? { perShare: value, missing: [] } : { perShare: 0, missing: ["valueAtAcquisitionPerShare"] };
    default:
      // BOUGHT, FOUNDER_STOCK, ISO (the strike), UNKNOWN — the price paid.
      return known(price) ? { perShare: price, missing: [] } : { perShare: 0, missing: ["pricePaidPerShare"] };
  }
}

/** The basis of the shares a line sells. `sharesSold` `null` = the whole lot. */
export function lotBasisForShares(lot: LotBasisLot, sharesSold: number | null): LotBasis {
  const lotShares = known(lot.shares) && lot.shares > 0 ? lot.shares : null;
  if (known(lot.costBasisTotal)) {
    const total = Math.max(0, lot.costBasisTotal);
    if (sharesSold == null) return { basis: total, from: "STATED_TOTAL", missing: [] };
    if (lotShares == null) return { basis: 0, from: "STATED_TOTAL", missing: ["shares"] };
    return { basis: total * Math.min(1, Math.max(0, sharesSold) / lotShares), from: "STATED_TOTAL", missing: [] };
  }
  const { perShare: ps, missing } = perShare(lot);
  const shares = sharesSold ?? lotShares;
  if (shares == null) return { basis: 0, from: "PER_SHARE", missing: [...missing, "shares"] };
  const counted = lotShares == null ? Math.max(0, shares) : Math.min(Math.max(0, shares), lotShares);
  return { basis: Math.max(0, ps) * counted, from: "PER_SHARE", missing };
}

export function keptVestBasisUnknown(
  lot: { readonly kind: string } | null | undefined,
  basisMissing: readonly LotBasisGap[],
): boolean {
  return lot?.kind === "RSU" && basisMissing.includes("valueAtAcquisitionPerShare");
}
