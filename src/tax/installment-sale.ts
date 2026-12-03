/**
 * Escrow, holdback and earn-out — The installment method.
 *
 * A sale paid partly at the closing and partly later (an escrow or holdback released, an
 * earn-out paid) is ONE contract (§453): each payment is taxed in the year it is received, and
 * each payment's gain is the payment × the Gross-profit ratio — (selling price − basis) ÷
 * selling price. The closing's cash is a payment like any other: it takes basis by the ratio,
 * never the whole lot.
 */
import { lineStartMonthIndex, type CostLine } from "../planning/cost-lines.js";
import { lotLineRole, type LotLineRole } from "../planning/exit-line-roles.js";
import type { ProjectionInput, ProjectionMilestone, SaleGain } from "../planning/projection-engine.js";
import type { LotBasisGap } from "./lot-basis.js";
import { lotSlicesSold, type EquityIncomeLot, type LotSlice, type SliceContext } from "./equity-income.js";
import { hasNoStateIncomeTax, residencyForYear, type StateMove } from "./part-year-residency.js";

/** ── Said, not computed — placeholder keys ──────── */

export const INSTALLMENT_SAID = {
  paymentsAreEstimate: "installment.said.payments_are_estimate",

  earnOutAtMaximum: "installment.said.earn_out_at_maximum",

  grossProfitRatio: "installment.said.gross_profit_ratio",

  characterAtSale: "installment.said.character_at_sale",

  reductionInLastYear: "installment.said.reduction_in_last_year",

  lossAtResolution: "installment.said.loss_at_resolution",

  stateAtSale: "installment.said.state_at_sale",

  stateAtSaleNotComputed: "installment.said.state_at_sale_not_computed",

  cashSecuredNotComputed: "installment.said.cash_secured_not_computed",

  publicStockNotComputed: "installment.said.public_stock_not_computed",

  uncappedEarnOutNotComputed: "installment.said.uncapped_earn_out_not_computed",

  columnPaidInFull: "installment.column.paid_in_full",

  columnClosingCashAlone: "installment.column.closing_cash_alone",

  helpEarnOutMaximum: "installment.help.earn_out_maximum",
} as const;

export type InstallmentSaid = (typeof INSTALLMENT_SAID)[keyof typeof INSTALLMENT_SAID];

/**
 * The keys said on EVERY installment contract (§5's imputed interest and §453A ride on
 * SALE_SAID's list).
 */
export const INSTALLMENT_NOT_COMPUTED: readonly string[] = [
  INSTALLMENT_SAID.cashSecuredNotComputed,
  INSTALLMENT_SAID.publicStockNotComputed,
  INSTALLMENT_SAID.uncappedEarnOutNotComputed,
];

/** ── The ratio and the schedule (pure arithmetic) ───────────────────────── */

/**
 * The gross-profit ratio (§453(c); Treas. Reg. §15a.453-1(b)(2)) — (selling price − basis) ÷
 * selling price, in [0, 1]. A selling price at or below the basis has no profit: 0 (every
 * payment recovers basis, and what is left unrecovered is the loss at resolution). No selling
 * price → 0.
 */
export function grossProfitRatio(sellingPrice: number, basis: number): number {
  if (!(sellingPrice > 0)) return 0;
  return Math.min(1, Math.max(0, (sellingPrice - Math.max(0, basis)) / sellingPrice));
}

/** One payment of a contract: its month (year × 12 + month − 1) and the dollars received. */
export interface InstallmentPaymentIn {
  readonly monthIndex: number;
  /**
   * Dollars received, ≥ 0. A stated payment that pays nothing is 0 (it still dates the
   * resolution).
   */
  readonly amount: number;
}

/** One payment's gain. Aligned with the input payments. */
export interface InstallmentPaymentGain {
  readonly monthIndex: number;
  readonly amount: number;
  /**
   * The payment's gain — SIGNED: negative only on the resolution year's last payment when the
   * basis is not recovered.
   */
  readonly gain: number;
  /** Basis offset by this payment (`amount − gain`; above `amount` when it carries the loss). */
  readonly basisRecovered: number;
  /**
   * The basis this payment offers §1202(b)(1)(B)'s 10× prong: the contract's whole basis on
   * the FIRST payment of the sale year, $0 on every other.
   */
  readonly prongBasis: number;
}

export interface InstallmentSchedule {
  readonly sellingPrice: number;
  readonly basis: number;
  readonly ratio: number;
  readonly payments: readonly InstallmentPaymentGain[];
  /**
   * The last stated payment year — where a reduction (and the loss) falls. `null` with no
   * payment.
   */
  readonly resolutionYear: number | null;
  /** The basis left unrecovered at resolution — the loss, ≥ 0. */
  readonly lossAtResolution: number;
}

/**
 * The contract's schedule — each payment's gain, by the ratio, and the resolution year's
 * remainder.
 *
 * - `sellingPrice` absent = the payments as entered (the projection's case:
 *   every stated payment received). Present = a stated price the payments may
 *   fall short of.
 * - Every payment before the LAST stated payment year: gain = amount × ratio.
 * - The last stated payment year takes the
 *   REMAINDER: its payments − the basis still unrecovered. So Σ gains = Σ
 *   payments − basis EXACTLY, and with every stated payment
 *   paid the remainder is the ratio's own figure. A positive remainder is spread
 *   over the year's payments by amount; a negative one (the loss) sits on the
 *   year's last payment and every other payment that year gains 0.
 */
export function installmentSchedule(contract: {
  readonly basis: number;
  readonly saleMonthIndex: number;
  readonly payments: readonly InstallmentPaymentIn[];
  readonly sellingPrice?: number;
}): InstallmentSchedule {
  const basis = Math.max(0, contract.basis);
  const pays = contract.payments.map((p) => ({ monthIndex: p.monthIndex, amount: Math.max(0, p.amount) }));
  const sellingPrice = contract.sellingPrice ?? pays.reduce((s, p) => s + p.amount, 0);
  const ratio = grossProfitRatio(sellingPrice, basis);
  if (pays.length === 0) return { sellingPrice, basis, ratio, payments: [], resolutionYear: null, lossAtResolution: 0 };

  const yearOf = (m: number) => Math.floor(m / 12);
  const resolutionYear = Math.max(...pays.map((p) => yearOf(p.monthIndex)));
  const saleYear = yearOf(contract.saleMonthIndex);
  // Month order, then input order — the order payments are received in.
  const order = pays.map((_, i) => i).sort((a, b) => pays[a]!.monthIndex - pays[b]!.monthIndex || a - b);

  const gains = pays.map(() => 0);
  let recoveredBefore = 0;
  const lastYear: number[] = [];
  for (const i of order) {
    const p = pays[i]!;
    if (yearOf(p.monthIndex) === resolutionYear) {
      lastYear.push(i);
      continue;
    }
    gains[i] = p.amount * ratio;
    recoveredBefore += p.amount - gains[i]!;
  }
  const lastYearPaid = lastYear.reduce((s, i) => s + pays[i]!.amount, 0);
  const yearGain = lastYearPaid - (basis - recoveredBefore);
  if (yearGain >= 0 && lastYearPaid > 0) {
    let given = 0;
    lastYear.forEach((i, k) => {
      gains[i] = k === lastYear.length - 1 ? yearGain - given : (yearGain * pays[i]!.amount) / lastYearPaid;
      given += gains[i]!;
    });
  } else {
    // A loss (or nothing to gain): the year's last payment carries it.
    lastYear.forEach((i, k) => (gains[i] = k === lastYear.length - 1 ? yearGain : 0));
  }

  const prongAt = order.find((i) => yearOf(pays[i]!.monthIndex) === saleYear);
  return {
    sellingPrice,
    basis,
    ratio,
    payments: pays.map((p, i) => ({
      monthIndex: p.monthIndex,
      amount: p.amount,
      gain: gains[i]!,
      basisRecovered: p.amount - gains[i]!,
      prongBasis: i === prongAt ? basis : 0,
    })),
    resolutionYear,
    lossAtResolution: Math.max(0, -yearGain),
  };
}

/** Whether a line is a LIVE lotted line: it names a lot. */
function isLiveLotLine(l: CostLine): l is CostLine & { readonly equityLotId: string } {
  return l.equityLotId != null;
}

/**
 * A row's lotted lines, grouped by lot — the ONE grouper. The indexes (into `lines`, in line
 * order) of every live lotted line whose role is in `roles`, per lot, lots in first-appearance
 * order. A row is one deal, so a lot's lines in it are one contract; another row selling the
 * same lot is another contract.
 */
export function lotLinesByLot(
  lines: readonly CostLine[],
  roles: readonly LotLineRole[],
): Map<string, number[]> {
  const out = new Map<string, number[]>();
  lines.forEach((l, i) => {
    if (!isLiveLotLine(l)) return;
    const role = lotLineRole(l);
    if (role == null || !roles.includes(role)) return;
    const list = out.get(l.equityLotId) ?? [];
    list.push(i);
    out.set(l.equityLotId, list);
  });
  return out;
}

/** The roles an installment contract is made of: the closing (SALE) and its later payments. */
export const INSTALLMENT_CONTRACT_ROLES: readonly LotLineRole[] = ["SALE", "INSTALLMENT"];

/** What kind of payment a contract line is. */
export type ContractPaymentKind = "CLOSING" | "ESCROW" | "EARN_OUT";

/** One line of a contract, as the schedule reads it. */
export interface ContractLine {
  /** Index into the row's lines. */
  readonly index: number;
  readonly kind: ContractPaymentKind;
  readonly monthIndex: number;
  /** The stated (nominal) amount — an earn-out's maximum. */
  readonly amount: number;
}

/** A row's contract on one lot: its closing and its later payments. */
export interface InstallmentContract {
  readonly lotId: string;
  readonly lines: readonly ContractLine[];
  /** The sale's month: the earliest closing (SALE) line, else the earliest line. */
  readonly saleMonthIndex: number;
  /**
   * The shares the closing sells (Σ of its SALE lines' `sharesSold` when every one states it);
   * `null` = the whole lot.
   */
  readonly sharesSold: number | null;
  /** A stated selling price that overrides the lines' sum, else absent. */
  readonly statedSellingPrice?: number;
}

/**
 * A row's installment contracts — one per lot that has at least one INSTALLMENT line in the
 * row; its SALE lines on that lot are its closing. A lot sold with no later payment is not a
 * contract here.
 */
export function installmentContractsOfRow(
  ms: Pick<ProjectionMilestone, "costLines" | "installmentStatedPriceByLot">,
  baseYear: number,
  anchorYear: number,
): InstallmentContract[] {
  const out: InstallmentContract[] = [];
  for (const [lotId, idx] of lotLinesByLot(ms.costLines, INSTALLMENT_CONTRACT_ROLES)) {
    const lines = idx.map((i): ContractLine => {
      const l = ms.costLines[i]!;
      const kind: ContractPaymentKind =
        l.exitPayment === "ESCROW" ? "ESCROW" : l.exitPayment === "EARN_OUT" ? "EARN_OUT" : "CLOSING";
      return { index: i, kind, monthIndex: lineStartMonthIndex(l, baseYear, anchorYear), amount: Math.max(0, l.amount ?? 0) };
    });
    if (!lines.some((l) => l.kind !== "CLOSING")) continue;
    const closing = lines.filter((l) => l.kind === "CLOSING");
    const saleMonthIndex = Math.min(...(closing.length > 0 ? closing : lines).map((l) => l.monthIndex));
    const closingShares = closing.map((l) => ms.costLines[l.index]!.sharesSold ?? null);
    const sharesSold =
      closing.length > 0 && closingShares.every((s) => s != null)
        ? closingShares.reduce<number>((s, x) => s + (x as number), 0)
        : null;
    const stated = ms.installmentStatedPriceByLot?.[lotId];
    out.push({ lotId, lines, saleMonthIndex, sharesSold, ...(stated != null ? { statedSellingPrice: stated } : {}) });
  }
  return out;
}

/** The contract's basis and the lot's day — The one read. */
export function contractLotFacts(
  lot: EquityIncomeLot,
  sharesSold: number | null,
  ctx?: Omit<SliceContext, "sharesSold">,
): {
  readonly basis: number;
  readonly basisMissing: readonly LotBasisGap[];
  readonly acquiredOn: string | null;

  readonly slices: readonly LotSlice[];
} {
  const slices = lotSlicesSold(lot, {
    early: ctx?.early ?? { status: "NOT_EARLY" },
    arm: ctx?.arm ?? "WITHOUT",
    sharesSold,
    soldBefore: ctx?.soldBefore ?? 0,
    soldOn: ctx?.soldOn ?? "",
    payLines: ctx?.payLines ?? [],
  });
  return {
    basis: slices.reduce((sum, x) => sum + x.basis, 0),
    basisMissing: [...new Set(slices.flatMap((x) => x.basisMissing))],
    acquiredOn: slices[0]?.acquiredOn ?? null,
    slices,
  };
}

/** ── The state a payment is taxed by ─────────────── */

/**
 * The state lived in at `monthIndex` (a move's own month counts to the new state); `null` =
 * none on file.
 */
export function residenceStateAt(
  home: { readonly stateCode: string | null; readonly cityCode: string | null },
  moves: readonly StateMove[],
  monthIndex: number,
): string | null {
  const year = Math.floor(monthIndex / 12);
  const month = (monthIndex % 12) + 1;
  const r = residencyForYear(home, moves, year);
  if (r == null) return home.stateCode == null ? null : home.stateCode.trim().toUpperCase();
  let state = r.periods[0]!.stateCode;
  for (const p of r.periods) if (p.fromMonth <= month) state = p.stateCode;
  return state;
}

/**
 * Where a payment's gain is dated in its year, and whether the state at the sale could not be
 * reached.
 */
export interface InstallmentResidence {
  /** 1–12 — the month of the payment's year whose residence taxes it. */
  readonly month: number;
  /**
   * The state at the sale, when it may tax this payment and the year has no period there
   * (said, not computed).
   */
  readonly notComputedState: string | null;
}

/**
 * The month a payment is dated to:
 *  - received in the sale's own year → the SALE month (the residence at the sale);
 *  - later, and the sale's state has no income tax → the RECEIPT month (the
 *    receipt-year state may tax its resident's receipt: never a false low) —
 *    checked BEFORE the period lookup, so a Texas period in the payment year
 *    never claims it;
 *  - later, and the payment's year lives in the sale's state for some period →
 *    that period's first month;
 *  - later, the sale's state taxes, and the year never lives there → the receipt
 *    month, and the sale's state is returned as NOT COMPUTED.
 */
export function installmentResidenceMonth(
  home: { readonly stateCode: string | null; readonly cityCode: string | null },
  moves: readonly StateMove[],
  saleMonthIndex: number,
  receivedMonthIndex: number,
): InstallmentResidence {
  const year = Math.floor(receivedMonthIndex / 12);
  const receiptMonth = (receivedMonthIndex % 12) + 1;
  if (Math.floor(saleMonthIndex / 12) === year) return { month: (saleMonthIndex % 12) + 1, notComputedState: null };
  const atSale = residenceStateAt(home, moves, saleMonthIndex);
  const r = residencyForYear(home, moves, year);
  const periods = r?.periods ?? [{ stateCode: home.stateCode == null ? null : home.stateCode.trim().toUpperCase(), fromMonth: 1 }];
  // The exception FIRST: a no-income-tax sale state never claims a period of the payment year
  // — a TX sale received as a CA resident is California's, never Texas's January.
  if (atSale == null || hasNoStateIncomeTax(atSale)) return { month: receiptMonth, notComputedState: null };
  const there = periods.find((p) => p.stateCode === atSale);
  if (there != null) return { month: there.fromMonth, notComputedState: null };
  return { month: receiptMonth, notComputedState: atSale };
}

/**
 * The plan with the closing cash alone — the input with every INSTALLMENT line of the named
 * row paying $0, its contract's selling price kept at the price as entered
 * (§15a.453-1(c)(2)(i)(A): the maximum stays in the ratio until reduced), so the closing year
 * keeps its ratio and the last stated payment year books the unrecovered basis as the loss.
 *
 * NEVER built by deleting the lines: a row without its later payments is a smaller sale, and
 * its closing would take the whole basis. Every other row, and a row with no installment
 * contract, is the same object.
 */
export function inputWithClosingCashAlone(input: ProjectionInput, milestoneId: string): ProjectionInput {
  let changed = false;
  const milestones = input.milestones.map((ms) => {
    if (ms.milestoneId !== milestoneId) return ms;
    const byLot = lotLinesByLot(ms.costLines, INSTALLMENT_CONTRACT_ROLES);
    const stated: Record<string, number> = { ...(ms.installmentStatedPriceByLot ?? {}) };
    const zero = new Set<number>();
    for (const [lotId, idx] of byLot) {
      const installments = idx.filter((i) => lotLineRole(ms.costLines[i]!) === "INSTALLMENT");
      if (installments.length === 0) continue;
      stated[lotId] ??= idx.reduce((s, i) => s + Math.max(0, ms.costLines[i]!.amount ?? 0), 0);
      installments.forEach((i) => zero.add(i));
    }
    if (zero.size === 0) return ms;
    changed = true;
    return {
      ...ms,
      installmentStatedPriceByLot: stated,
      costLines: ms.costLines.map((l, i) => (zero.has(i) ? { ...l, amount: 0 } : l)),
    };
  });
  return changed ? { ...input, milestones } : input;
}

export function installmentSaid(
  g: Pick<SaleGain, "installment">,
  home: { readonly stateCode: string | null; readonly cityCode: string | null } | null,
  moves: readonly StateMove[],
): string[] {
  const p = g.installment;
  if (p == null) return [];
  const said: string[] = [INSTALLMENT_SAID.grossProfitRatio, INSTALLMENT_SAID.characterAtSale];
  if (p.kind !== "CLOSING") said.push(INSTALLMENT_SAID.paymentsAreEstimate, INSTALLMENT_SAID.reductionInLastYear);
  if (p.kind === "EARN_OUT") said.push(INSTALLMENT_SAID.earnOutAtMaximum);

  const shortfall = Math.max(0, p.contractBasis - p.sellingPrice) * (p.contractShare ?? 1);
  if (p.lossAtResolution - shortfall > 0) said.push(INSTALLMENT_SAID.lossAtResolution);
  const laterYear = Math.floor(p.receivedMonthIndex / 12) !== Math.floor(p.saleMonthIndex / 12);
  if (home != null && moves.length > 0 && laterYear) {
    const r = installmentResidenceMonth(home, moves, p.saleMonthIndex, p.receivedMonthIndex);
    said.push(r.notComputedState != null ? INSTALLMENT_SAID.stateAtSaleNotComputed : INSTALLMENT_SAID.stateAtSale);
  }
  return said;
}

/** Whether a row holds an installment contract (a lot with an INSTALLMENT line). */
export function rowHasInstallmentContract(ms: Pick<ProjectionMilestone, "costLines">): boolean {
  return ms.costLines.some((l) => isLiveLotLine(l) && lotLineRole(l) === "INSTALLMENT");
}
