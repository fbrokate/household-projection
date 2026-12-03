import { lotLineRole } from "../planning/exit-line-roles.js";
import { monthOnlyDate } from "./holding-period.js";

export type ReorgColumn =
  /** §354/§356/§358 — the gain deferred into the new shares, the boot taxed up to the gain. */
  | "TAX_FREE"
  /** §1001/§1012 — the whole gain taxed now, the new shares at their value. */
  | "TAXABLE";

/** The three dollar facts of one exchange. */
export interface ExchangeAmounts {
  /** The old shares' basis. */
  readonly basis: number;
  /** The cash received with the stock (the boot). */
  readonly cash: number;
  /** The buyer's shares, at their value at the exchange. */
  readonly stockValue: number;
}

/** What one exchange recognises, defers and leaves as the new shares' basis. */
export interface ExchangeOutcome {
  readonly column: ReorgColumn;
  /** cash + stock − basis (negative = a loss). */
  readonly realised: number;
  /** The gain taxed in the exchange's year, ≥ 0. */
  readonly recognised: number;
  /** realised − recognised: carried inside the new shares (negative = a loss carried). */
  readonly deferred: number;
  /** The new shares' basis (§358 tax-free; §1012 the value, taxable). */
  readonly newBasis: number;
  /** A loss realised and NOT counted this year. */
  readonly lossNotCounted: number;
}

const nonNeg = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0);

export function exchangeOutcome(amounts: ExchangeAmounts, column: ReorgColumn): ExchangeOutcome {
  const basis = nonNeg(amounts.basis);
  const cash = nonNeg(amounts.cash);
  const stockValue = nonNeg(amounts.stockValue);
  const realised = cash + stockValue - basis;
  if (column === "TAX_FREE") {
    // §356(a)(1) the boot up to the gain; §356(c) no loss.
    const recognised = Math.max(0, Math.min(realised, cash));
    return {
      column,
      realised,
      recognised,
      deferred: realised - recognised,
      // §358(a)(1): basis − cash + gain recognised — never below 0 (realised < cash leaves the
      // stock's value; realised ≥ cash leaves the old basis).
      newBasis: Math.max(0, basis - cash + recognised),
      lossNotCounted: 0,
    };
  }
  return {
    column,
    realised,
    recognised: Math.max(0, realised),
    deferred: 0,
    newBasis: stockValue,
    lossNotCounted: Math.max(0, -realised),
  };
}

export interface ReorgSlots {
  readonly deferred: number;
  readonly year: number;
  readonly value: number;
}

/** `ReorgSlots` of ONE exchange — its year, its stock, its blocks (`slices`) read one by one. */
export function reorgSlotsOf(exchange: {
  readonly year: number;
  readonly stockValue: number;
  readonly slices: readonly { readonly outcome: Pick<ExchangeOutcome, "realised" | "recognised"> }[];
}): ReorgSlots {
  return {
    deferred: exchange.slices.reduce((s, x) => s + Math.max(0, x.outcome.realised - x.outcome.recognised), 0),
    year: exchange.year,
    value: exchange.stockValue,
  };
}

export function projectedReorgColumn(answers: readonly (string | null | undefined)[]): ReorgColumn {
  return answers.length > 0 && answers.every((a) => a === "YES") ? "TAX_FREE" : "TAXABLE";
}

/**
 * The answer the person stated across an exchange's stock lines — `null` when none, or when
 * they disagree.
 */
export function statedReorgAnswer(answers: readonly (string | null | undefined)[]): "YES" | "NO" | "NOT_SURE" | null {
  const set = new Set(answers.map((a) => a ?? null));
  if (set.size !== 1) return null;
  const only = [...set][0];
  return only === "YES" || only === "NO" || only === "NOT_SURE" ? only : null;
}

/** ── The exchange's lines ────────────────────────────────────────────────── */

export interface ExchangeLine {
  readonly kind?: string;
  readonly exitPayment?: string | null;
  readonly incomeType?: string | null;
  readonly namesLot?: boolean | null;
  readonly equityLotId?: string | null;
  readonly startsAtYear: number;
  readonly startsAtMonth: number;
  readonly sharesSold?: number | null;
  readonly reorgAnswer?: string | null;
}

type RoleLine = Omit<ExchangeLine, "startsAtYear" | "startsAtMonth">;

/** A line in the `BUYER_STOCK` role that names a live lot (an orphan names none). */
export function isBuyerStockLine(l: RoleLine): boolean {
  return l.equityLotId != null && lotLineRole(l) === "BUYER_STOCK";
}

/**
 * A `BUYER_STOCK`-role line, lot or no lot (an orphan too) — what the cash arm skips: the
 * buyer's shares are never cash.
 */
export function isBuyerStockRoleLine(l: RoleLine): boolean {
  return l.exitPayment === "BUYER_STOCK" && lotLineRole(l) === "BUYER_STOCK";
}

/** One exchange: a lot's stock line(s) and its cash line(s) in one month of one row. */
export interface ExchangeGroup<L extends ExchangeLine> {
  readonly lotId: string;
  readonly startsAtYear: number;
  readonly startsAtMonth: number;
  readonly stockLines: readonly L[];
  readonly cashLines: readonly L[];
}

const sameExchange = (a: ExchangeLine, b: ExchangeLine): boolean =>
  a.equityLotId === b.equityLotId && a.startsAtYear === b.startsAtYear && a.startsAtMonth === b.startsAtMonth;

const isCashOfLot = (l: ExchangeLine): boolean => l.equityLotId != null && lotLineRole(l) === "SALE";

/**
 * A row's exchanges — one group per (lot, month) that has a `BUYER_STOCK` line; its cash lines
 * are the same lot's live SALE-role lines (`CLOSING_CASH`) in the same month. In line order of
 * the first stock line.
 */
export function exchangesOfLines<L extends ExchangeLine>(lines: readonly L[]): ExchangeGroup<L>[] {
  const out: ExchangeGroup<L>[] = [];
  for (const l of lines) {
    if (!isBuyerStockLine(l) || out.some((g) => g.stockLines.includes(l))) continue;
    out.push({
      lotId: l.equityLotId as string,
      startsAtYear: l.startsAtYear,
      startsAtMonth: l.startsAtMonth,
      stockLines: lines.filter((s) => isBuyerStockLine(s) && sameExchange(s, l)),
      cashLines: lines.filter((c) => isCashOfLot(c) && sameExchange(c, l)),
    });
  }
  return out;
}

/**
 * The one predicate se-2's Sale reader skips — a SALE line that is an exchange's cash: its
 * gain is the exchange's (§356), never proceeds − the whole lot's basis. `lines` is the row's
 * own lines.
 */
export function isExchangeCashLine(line: ExchangeLine, lines: readonly ExchangeLine[]): boolean {
  return isCashOfLot(line) && lines.some((s) => isBuyerStockLine(s) && sameExchange(s, line));
}

/** A line's place in an exchange (`exchangePartOf`). */
export interface ExchangePart<L extends ExchangeLine> {
  readonly group: ExchangeGroup<L>;
  /** The exchange's FIRST stock line — the one line that sells the exchange's shares. */
  readonly first: boolean;

  readonly column: ReorgColumn;
  /** The shares the exchange sells: the stock line's count, `null` = the whole lot. */
  readonly sharesSold: number | null;
}

/**
 * A line's place in an exchange — What the one index reads. `null` = the line is in no
 * exchange. An exchange sells its shares ONCE, on its FIRST stock line, with the stock line's
 * count; its cash lines and any further stock line sell nothing more — the over-sale rule's
 * own reading. A tax-free exchange is no disposition of the shares; a TAXABLE one is (§1001).
 * `lines` is the row's own lines.
 */
export function exchangePartOf<L extends ExchangeLine>(line: L, lines: readonly L[]): ExchangePart<L> | null {
  if (!isBuyerStockLine(line) && !isCashOfLot(line)) return null;
  const group = exchangesOfLines(lines).find((g) => g.stockLines.includes(line) || g.cashLines.includes(line));
  if (group == null) return null;
  return {
    group,
    first: group.stockLines[0] === line,
    column: projectedReorgColumn(group.stockLines.map((l) => l.reorgAnswer ?? null)),
    sharesSold: exchangeSharesOf(group),
  };
}

/**
 * The shares an exchange exchanges: the `BUYER_STOCK` line's `sharesSold`, `null` = the whole
 * lot. Lines that disagree are refused (400, `exchangeLinesContractError`).
 */
export function exchangeSharesOf(group: ExchangeGroup<ExchangeLine>): number | null {
  return group.stockLines[0]?.sharesSold ?? null;
}

/**
 * One count per exchange — 400, no words. Every stock line of an exchange states the same
 * `sharesSold` (null = the whole lot), and a cash line that states a count states that one.
 * `null` when the row may be written.
 */
export function exchangeLinesContractError(lines: readonly ExchangeLine[]): string | null {
  for (const g of exchangesOfLines(lines)) {
    const shares = exchangeSharesOf(g);
    if (g.stockLines.some((s) => (s.sharesSold ?? null) !== shares)) {
      return "An exchange's BUYER_STOCK lines state one `sharesSold`";
    }
    if (g.cashLines.some((c) => c.sharesSold != null && c.sharesSold !== shares)) {
      return "An exchange's cash line states the BUYER_STOCK line's `sharesSold`, or none";
    }

    if (lines.some((l) => l.equityLotId === g.lotId && lotLineRole(l) === "INSTALLMENT")) {
      return EXCHANGE_HOLD_ERROR;
    }
  }
  return null;
}

export const EXCHANGE_HOLD_ERROR =
  "An exchanged lot carries no ESCROW or EARN_OUT line in its row: the reorganization's later payments are not computed";

/** The lots a row's INSTALLMENT-role lines (ESCROW, EARN_OUT) name. */
function installmentLotsOf(lines: readonly RoleLine[]): Set<string> {
  return new Set(lines.flatMap((l) => (l.equityLotId != null && lotLineRole(l) === "INSTALLMENT" ? [l.equityLotId] : [])));
}

export function exchangeHoldAcrossRowsError(
  row: readonly ExchangeLine[],
  elsewhere: readonly (readonly ExchangeLine[])[],
): string | null {
  const exchangedHere = new Set(exchangesOfLines(row).map((g) => g.lotId));
  const heldHere = installmentLotsOf(row);
  for (const other of elsewhere) {
    if (exchangesOfLines(other).some((g) => heldHere.has(g.lotId))) return EXCHANGE_HOLD_ERROR;
    if ([...installmentLotsOf(other)].some((id) => exchangedHere.has(id))) return EXCHANGE_HOLD_ERROR;
  }
  return null;
}

export function exchangeHoldLotsOf(row: readonly ExchangeLine[]): string[] {
  return [...new Set([...exchangesOfLines(row).map((g) => g.lotId), ...installmentLotsOf(row)])];
}

/** ── Which lots an exchange may read ────────────────────────────── */

/** The lot facts the exchange's refusals read — the engine's lot satisfies it. */
export interface ExchangeLotFacts {
  readonly kind: string;
  readonly acquiredOn: string | null;
  readonly acquiredMonthOnly: boolean;
  readonly vestingStartsOn: string | null;
  readonly vestingStartsMonthOnly: boolean;
  readonly vestingMonths: number | null;
}

/** The 422 codes an exchange's lot can earn. */
export type ExchangeRefusalCode =
  /**
   * An option or RSU lot with no exercise (or delivery) before the exchange — an assumed award
   * is a §424(a) substitution, not an exchange of stock.
   */
  | "exchange_needs_exercise"
  /** Unvested tranches remain at the exchange. */
  | "exchange_unvested";

/** The kinds whose shares exist only after an exercise (options) or a delivery (RSUs). */
const NEEDS_EXERCISE: ReadonlySet<string> = new Set(["ISO", "NSO", "RSU"]);

/** `day` + `months` calendar months (the day clamped to the month's last). */
function addMonths(day: string, months: number): string {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7)) - 1 + months;
  const d = Number(day.slice(8, 10));
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  return new Date(Date.UTC(yy, mm, Math.min(d, last))).toISOString().slice(0, 10);
}

export function exchangeLotRefusal(
  lot: ExchangeLotFacts,
  exchangeDay: string,
  exercisedInRow: boolean,
): ExchangeRefusalCode | null {
  if (NEEDS_EXERCISE.has(lot.kind)) {
    const acquired = lot.acquiredOn == null ? null : monthOnlyDate(lot.acquiredOn, lot.acquiredMonthOnly, "first");
    if (acquired == null ? !exercisedInRow : acquired > exchangeDay) return "exchange_needs_exercise";
  }
  if (lot.vestingStartsOn != null && lot.vestingMonths != null && lot.vestingMonths > 0) {
    const start = monthOnlyDate(lot.vestingStartsOn, lot.vestingStartsMonthOnly, "last");
    if (addMonths(start, lot.vestingMonths) > exchangeDay) return "exchange_unvested";
  }
  return null;
}

/** ── What is said ── */

export const REORG_SAID = {
  deferredNotForgiven: "reorg.said.deferred_not_forgiven",

  freshHoldingPeriod: "reorg.said.fresh_holding_period",

  otherColumnNotShown: "reorg.said.other_column_not_shown",

  escrowEarnOutNotComputed: "reorg.said.escrow_earn_out_not_computed",

  dividendBootNotComputed: "reorg.said.dividend_boot_not_computed",

  lossCarriedInShares: "reorg.said.loss_carried_in_shares",

  buyerStockConcentration: "reorg.said.buyer_stock_concentration",

  isoAmtBasisNotComputed: "reorg.said.iso_amt_basis_not_computed",

  refusalNeedsExercise: "reorg.refusal.exchange_needs_exercise",

  refusalUnvested: "reorg.refusal.exchange_unvested",
} as const;

export type ReorgSaid = (typeof REORG_SAID)[keyof typeof REORG_SAID];

/** The key a refusal code is said with. */
export function exchangeRefusalKey(code: ExchangeRefusalCode): string {
  return code === "exchange_needs_exercise" ? REORG_SAID.refusalNeedsExercise : REORG_SAID.refusalUnvested;
}
