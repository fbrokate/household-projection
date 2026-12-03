/**
 * Where equity pay is sourced — BY STATE.
 *
 * Pay from equity — an NSO's spread, an RSU's vest, an ISO sold early — is taxed by the state
 * of residence on the day it is recognised, on all of it. A state the person WORKED in while
 * the pay was being earned taxes its share too, as a nonresident: the share of the work done
 * there over the state's own window. The state of residence then credits the tax paid on the
 * same dollars. This module is the dated table, the window, the fraction and its bound, the
 * cautious rule and the credit's arithmetic.
 */
import { PART_YEAR_METHODS, resolveMoveMonths, type DatedPay, type YearResidency } from "./part-year-residency.js";
import { STATE_TAX_RULES } from "./tax-data.js";
import { STATE_WITHHOLDING_SAID } from "./supplemental-withholding.js";

// ── The kinds of equity pay ────────────────────────────────────────────────

/**
 * What a sourced line IS, as the sourcing table reads it. The projection maps each pay line
 * onto one.
 */
export type SourcedPayKind =
  /**
   * An option's spread at exercise (an NSO), and an option the buyer CASHES OUT at the deal,
   * which is an exercise for sourcing: CA's window runs to the payment (or the employment
   * end), NY's to the vest — and an unvested option cashed out vests at the deal, so NY's V
   * runs to the deal.
   */
  | "OPTION_SPREAD"
  /** An ISO sold early — the disqualifying disposition's pay. */
  | "ISO_DISQUALIFYING"
  /**
   * An ISO's AMT adjustment. The engine computes no state AMT, so this row is the table's
   * record only.
   */
  | "ISO_AMT_ADJUSTMENT"
  /** An ESPP's ordinary income. */
  | "ESPP_ORDINARY"
  /** An RSU's vest. */
  | "RSU_VEST"
  /** Restricted stock (bought, founder stock) vesting with no 83(b) election. */
  | "RESTRICTED_STOCK_VEST"
  /** Restricted stock with an 83(b) election — taxed at receipt. */
  | "RESTRICTED_STOCK_83B"
  /** Any other pay — a tender's pay part. No state has a verified row: the cautious rule. */
  | "OTHER_PAY";

// ── The table ──────────────────────────────────────────────────────

/**
 * The window a state measures its share over.
 * - `TO_EVENT` — grant (or purchase, or receipt) → the taxing event, or the end
 *   of work for the company if earlier. Every month in the rows and every month
 *   still to come before the event.
 * - `TO_VEST` — grant → the day the option VESTED (NY, TSB-M-07(7)I).
 * - `RECEIPT_YEAR` — the receipt year's wage allocation (NY, 83(b)). The lot's
 *   month totals cannot answer one year's months: the cautious rule.
 * - `NOT_ALLOCATED` — a nonresident owes the state nothing on it (IL's ISO row).
 */
export type SourcingWindow = "TO_EVENT" | "TO_VEST" | "RECEIPT_YEAR" | "NOT_ALLOCATED";

export interface SourcingRow {
  readonly window: SourcingWindow;
  /** The citation token alone (provenance data; the reading is the comment beside it). */
  readonly source: string;
  /** The day the row was read against its source (ISO date). */
  readonly verifiedOn: string;
}

const VERIFIED_ON = "2026-10-10";

const row = (window: SourcingWindow, source: string): SourcingRow => ({ window, source, verifiedOn: VERIFIED_ON });

/**
 * The sourcing table — a state taxes a nonresident's equity pay ONLY where it has a row for
 * that kind here AND a verified nonresident method in `PART_YEAR_METHODS`. Every other state,
 * kind or pair takes the cautious rule. The no-income-tax states need no row: their method is
 * `NONE`, so they take $0 on anything.
 */
export const EQUITY_SOURCING_ROWS: Readonly<Record<string, Readonly<Partial<Record<SourcedPayKind, SourcingRow>>>>> = {
  CA: {
    OPTION_SPREAD: row("TO_EVENT", "FTB Pub 1004 §C-§D; 18 CCR 17951-5(b)"),
    ISO_DISQUALIFYING: row("TO_EVENT", "FTB Pub 1004 §C-§D; 18 CCR 17951-5(b)"),
    ISO_AMT_ADJUSTMENT: row("TO_EVENT", "FTB Pub 1004 §C-§D; 18 CCR 17951-5(b)"),
    ESPP_ORDINARY: row("TO_EVENT", "FTB Pub 1004 §C-§D; 18 CCR 17951-5(b)"),
    // Pub 1004's summary table: an RSU, grant → vest (the vest is the event).
    RSU_VEST: row("TO_EVENT", "FTB Pub 1004; Appeal of Prince (OTA)"),
    // Restricted stock: purchase → vest, or employment end if earlier.
    RESTRICTED_STOCK_VEST: row("TO_EVENT", "FTB Pub 1004"),
  },
  NY: {
    // Statutory options, and nonstatutory options with no readily ascertainable value: grant →
    // VEST.
    OPTION_SPREAD: row("TO_VEST", "TSB-M-07(7)I; 20 NYCRR 132.24"),
    ISO_DISQUALIFYING: row("TO_VEST", "TSB-M-07(7)I; 20 NYCRR 132.24"),
    // Restricted stock, no 83(b): receipt → the earliest of vest, the end of services, sale —
    // the event, or the end of work if earlier.
    RESTRICTED_STOCK_VEST: row("TO_EVENT", "TSB-M-07(7)I"),
    // With an 83(b): the receipt year's wage allocation.
    RESTRICTED_STOCK_83B: row("RECEIPT_YEAR", "TSB-M-07(7)I"),
    // NY's RSUs are NOT here: the memo names restricted stock, not RSUs.
  },
  IL: {
    // An ISO disqualifying disposition is not allocated to Illinois for a nonresident.
    ISO_DISQUALIFYING: row("NOT_ALLOCATED", "86 IAC 100.3120(d)(1); IITA §301(c)(2)(A)"),
  },
};

/**
 * The credit, one direction — a California resident is credited for tax paid to these states
 * on income sourced there. Every other resident state, and a CA resident with income sourced
 * in AZ, OR or VA, takes the cautious rule.
 */
export const CA_SCHEDULE_S_STATES: ReadonlySet<string> = new Set(["CO", "IL", "MA", "NJ", "NY"]);

// ── The sentences, as keys ─────────────────────────────────────────────────

export const EQUITY_SOURCING_COPY = {
  byMonths: "equity.sourcing.byMonths",

  windowBound: "equity.sourcing.windowBound",

  unverifiedHigher: "equity.sourcing.unverifiedHigher",

  esppNotReached: "equity.sourcing.esppNotReached",

  isoDisqualifyingNotReached: "equity.sourcing.isoDisqualifyingNotReached",

  caAmtNotComputed: "equity.sourcing.caAmtNotComputed",
} as const;

export const EQUITY_SOURCING_NOT_REACHED: readonly {
  readonly kind: SourcedPayKind;
  readonly key: (typeof EQUITY_SOURCING_COPY)[keyof typeof EQUITY_SOURCING_COPY];
  readonly why: string;
}[] = [
  {
    kind: "ESPP_ORDINARY",
    key: EQUITY_SOURCING_COPY.esppNotReached,
    why: "no ESPP lot kind (`EngineEquityKind`); ESPP dispositions are named, not computed",
  },
  {
    kind: "ISO_DISQUALIFYING",
    key: EQUITY_SOURCING_COPY.isoDisqualifyingNotReached,
    why: "the CA and IL rows do not read `nonFicaCompensation`",
  },
  {
    kind: "ISO_AMT_ADJUSTMENT",
    key: EQUITY_SOURCING_COPY.caAmtNotComputed,
    why: "the engine computes no California AMT, so the CA ISO-AMT row has nothing to source",
  },
];

export type EquitySourcingWordKey =
  | (typeof EQUITY_SOURCING_COPY)[keyof typeof EQUITY_SOURCING_COPY]
  | (typeof STATE_WITHHOLDING_SAID)["caRsuLowerRate"];

export interface EquitySourcingSay {
  readonly key: (typeof EQUITY_SOURCING_COPY)[keyof typeof EQUITY_SOURCING_COPY];
  readonly slots: Readonly<Record<string, string | number | null>>;
}

// ── The input ──────────────────────────────────────────────────────────────

/** One state's months worked for the lot's company (`EquityLotWorkState`). */
export interface WorkStateMonths {
  readonly stateCode: string;
  readonly months: number;
}

/**
 * One line of equity pay to source. Month indices are `year × 12 + month − 1`
 * (`StateMove.monthIndex`'s form).
 */
export interface SourcedPayLine {
  readonly kind: SourcedPayKind;
  /** The pay recognised — the dollars the year's tax admits. */
  readonly amount: number;
  /** The month the pay is recognised (the vest, the exercise, the sale). */
  readonly eventMonthIndex: number;
  /** The grant's month (the window's start), or `null` if not known. */
  readonly grantMonthIndex: number | null;
  /**
   * The month of the lot's FIRST vest, or `null` if not known. NY's grant → vest window ends
   * here: the smallest V, so the bound gives the former state the most it can claim — never a
   * false low.
   */
  readonly firstVestMonthIndex: number | null;

  readonly vestsInStages: boolean;
  /**
   * The lot's rows: the months the person STATES, worked or expected for this company, in each
   * state, from grant up to the event. The engine adds no month to them.
   */
  readonly workRows: readonly WorkStateMonths[];
}

/** The plan's residence, month by month. */
export interface SourcingTimeline {
  /** The plan's state of residence in a month; `null` = none on file. */
  readonly stateAt: (monthIndex: number) => string | null;
}

// ── The plan ───────────────────────────────────────────────────────────────

/** One state's sourced part of a line. */
export interface SourceShare {
  readonly stateCode: string;

  readonly share: number;
  /** `amount × share`. */
  readonly sourceAmount: number;

  readonly bounded: boolean;
}

/** Why a line takes the cautious rule. */
export type HigherOfReason =
  /** A state with work months has no row for the kind. */
  | "UNVERIFIED_KIND"
  /** A state with work months has no verified nonresident method. */
  | "UNVERIFIED_METHOD"
  /** The resident state's credit for the pair is not verified. */
  | "UNVERIFIED_CREDIT"
  /**
   * The window cannot be read from the lot (a NY option vesting in stages, no vest or grant
   * date, vested at grant, a receipt-year allocation).
   */
  | "WINDOW_UNKNOWN"
  /**
   * A move-year line the residency planner cannot date: a taxing state outside the year's
   * residences, or an unverified one.
   */
  | "MOVE_YEAR";

/** What to do with one line. Pure data; `executeSourcedPay` runs it. */
export type SourcedPayPlan =
  /** Only the state of residence taxes it (no other taxing state has a share): today's figure. */
  | { readonly rule: "RESIDENT_ONLY"; readonly amount: number; readonly resident: string | null }
  /**
   * The resident taxes all of it; each source state its share by its nonresident method; the
   * CA credit where it applies.
   */
  | {
      readonly rule: "SOURCED";
      readonly amount: number;
      readonly resident: string | null;
      readonly sources: readonly SourceShare[];
      /**
       * `"CA_SCHEDULE_S"` when the resident is California; `null` when the resident taxes no
       * income.
       */
      readonly creditBy: "CA_SCHEDULE_S" | null;
      readonly says: readonly EquitySourcingSay[];
    }

  | {
      readonly rule: "HIGHER_OF";
      readonly amount: number;
      readonly resident: string | null;
      /** The states in play: the resident (if any) and every taxing state with work months. */
      readonly candidates: readonly string[];
      readonly reason: HigherOfReason;
    };

const upper = (c: string | null | undefined): string | null => (c == null || c.trim() === "" ? null : c.trim().toUpperCase());

/** A state that taxes wages: it has an engine row and it is not a no-tax state. */
function taxesIncome(stateCode: string | null): boolean {
  if (stateCode == null) return false;
  const rules = STATE_TAX_RULES[stateCode];
  return rules != null && rules.type !== "none";
}

/**
 * The stated months, by state — the rows as the person states them, to the event. Nothing is
 * added.
 */
export function monthsByState(line: Pick<SourcedPayLine, "workRows">): ReadonlyMap<string, number> {
  const byState = new Map<string, number>();
  for (const r of line.workRows) {
    const s = upper(r.stateCode);
    if (s == null || !(r.months > 0)) continue;
    byState.set(s, (byState.get(s) ?? 0) + r.months);
  }
  return byState;
}

/**
 * One state's share, by its window — `null` when the window cannot be read from the lot (the
 * cautious rule).
 */
export function stateShare(
  stateCode: string,
  window: SourcingWindow,
  line: SourcedPayLine,
): { readonly share: number; readonly bounded: boolean } | null {
  const s = upper(stateCode)!;
  const byState = monthsByState(line);
  let total = 0;
  for (const v of byState.values()) total += v;
  const fraction = total > 0 ? { share: (byState.get(s) ?? 0) / total, bounded: false } : null;
  switch (window) {
    case "NOT_ALLOCATED":
      return { share: 0, bounded: false };
    case "RECEIPT_YEAR":
      return null;
    case "TO_EVENT":
      return fraction;
    case "TO_VEST": {
      if (line.vestsInStages || line.firstVestMonthIndex == null || line.grantMonthIndex == null) return null;
      // The first vest is the event, or after it: the rows all fall inside the window.
      if (line.firstVestMonthIndex >= line.eventMonthIndex) return fraction;

      const v = line.firstVestMonthIndex - line.grantMonthIndex;
      // Fully vested at grant: that year's wage allocation — the rows cannot answer it.
      if (!(v > 0)) return null;
      return { share: Math.min(byState.get(s) ?? 0, v) / v, bounded: true };
    }
  }
}

/** Plans one line — who taxes it, by what, and whether the cautious rule takes it. */
export function planSourcedPay(line: SourcedPayLine, timeline: SourcingTimeline): SourcedPayPlan {
  const amount = line.amount;
  const resident = upper(timeline.stateAt(line.eventMonthIndex));
  // The taxing states the company's work touched, other than the residence.
  const others = [...monthsByState(line).entries()]
    .filter(([s, m]) => m > 0 && s !== resident && taxesIncome(s))
    .map(([s]) => s)
    .sort();
  if (others.length === 0 || !(amount > 0)) return { rule: "RESIDENT_ONLY", amount, resident };

  const higherOf = (reason: HigherOfReason): SourcedPayPlan => ({
    rule: "HIGHER_OF",
    amount,
    resident,
    candidates: [...(resident != null ? [resident] : []), ...others],
    reason,
  });

  // A move in the recognition year: the engine dates every line the planner can allocate; one
  // that reaches here cannot be dated (an outside or unverified state), so it takes the
  // cautious rule.
  const year = Math.floor(line.eventMonthIndex / 12);
  for (let m = year * 12; m < year * 12 + 12; m++) {
    if (upper(timeline.stateAt(m)) !== resident) return higherOf("MOVE_YEAR");
  }

  const sources: SourceShare[] = [];
  let bounded = false;
  let counted = false;
  for (const s of others) {
    const r = EQUITY_SOURCING_ROWS[s]?.[line.kind];
    if (r == null) return higherOf("UNVERIFIED_KIND");
    if (r.window === "NOT_ALLOCATED") continue;
    if (PART_YEAR_METHODS[s]?.method !== "PRORATE") return higherOf("UNVERIFIED_METHOD");
    const sh = stateShare(s, r.window, line);
    if (sh == null) return higherOf("WINDOW_UNKNOWN");
    counted = true;
    bounded ||= sh.bounded;
    if (sh.share > 0) sources.push({ stateCode: s, share: sh.share, sourceAmount: amount * sh.share, bounded: sh.bounded });
  }
  if (sources.length === 0) return { rule: "RESIDENT_ONLY", amount, resident };

  let creditBy: "CA_SCHEDULE_S" | null = null;
  if (taxesIncome(resident)) {
    if (resident !== "CA" || !sources.every((x) => CA_SCHEDULE_S_STATES.has(x.stateCode))) return higherOf("UNVERIFIED_CREDIT");
    creditBy = "CA_SCHEDULE_S";
  }

  const says: EquitySourcingSay[] = [];
  if (counted) says.push({ key: EQUITY_SOURCING_COPY.byMonths, slots: {} });
  if (bounded) {
    for (const x of sources.filter((y) => y.bounded)) says.push({ key: EQUITY_SOURCING_COPY.windowBound, slots: { state: x.stateCode } });
  }
  return { rule: "SOURCED", amount, resident, sources, creditBy, says };
}

// ── A move year: the line dated into the residency planner ─────

/** The state of the period holding `month` (1–12) in resolved periods. */
function holderState(periods: readonly { readonly stateCode: string | null; readonly fromMonth: number }[], month: number): string | null {
  let s: string | null = null;
  for (const p of periods) if (p.fromMonth <= month) s = upper(p.stateCode);
  return s;
}

/**
 * Dates one line into a move YEAR — `null`
 * when the planner cannot allocate it, and the line then takes the cautious
 * rule (`planSourcedPay`, `MOVE_YEAR`):
 * - a taxing state in the rows that is not one of the year's residences (its
 *   tax is a full-year nonresident's, not a period's);
 * - a taxing state of the year with no verified row, method or window for the
 *   kind — unless it is, under either side of the move month, the residence on
 *   the recognition date (the residence takes all of it; its row is not read).
 */
export function datedPayOf(line: SourcedPayLine, residency: Pick<YearResidency, "periods">, taxYear: number): DatedPay | null {
  const month = line.eventMonthIndex - taxYear * 12 + 1;
  if (!(month >= 1 && month <= 12) || !(line.amount > 0)) return null;
  const yearStates = new Set(residency.periods.map((p) => upper(p.stateCode)));
  const holders = new Set([holderState(resolveMoveMonths(residency, "NEW"), month), holderState(resolveMoveMonths(residency, "OLD"), month)]);
  const resident = holders.size === 1 ? [...holders][0] : undefined;
  const sourceShares: { stateCode: string; share: number }[] = [];
  for (const [s, months] of monthsByState(line)) {
    if (!(months > 0) || !taxesIncome(s) || s === resident) continue;
    if (!yearStates.has(s)) return null;
    const r = EQUITY_SOURCING_ROWS[s]?.[line.kind];
    if (r == null) return null;
    if (r.window === "NOT_ALLOCATED") continue;
    const method = PART_YEAR_METHODS[s]?.method;
    if (method == null || method === "NONE") return null;
    const sh = stateShare(s, r.window, line);
    if (sh == null) return null;
    if (sh.share > 0) sourceShares.push({ stateCode: s, share: sh.share });
  }
  return { month, amount: line.amount, sourceShares };
}

// ── A lot's pay line → a sourced line ─────────

/** The lot's facts the sourcing reads (`EngineEquityLot`'s, structurally). */
export interface SourcingLotFacts {
  readonly kind: string;
  /** `"Yyyy-mm-dd"`. */
  readonly grantedOn: string | null;
  readonly vestingStartsOn: string | null;
  readonly vestingMonths: number | null;
  readonly cliffMonths: number | null;
  readonly vestingEveryMonths: number | null;
  readonly election83b: string | null;
  readonly workStates: readonly WorkStateMonths[];
}

const monthIndexOfDay = (d: string | null): number | null => {
  if (d == null) return null;
  const m = /^(\d{4})-(\d{2})/.exec(d);
  return m == null ? null : Number(m[1]) * 12 + Number(m[2]) - 1;
};

/**
 * One pay line of a lot, as a sourced line. The kind follows the lot: an RSU vests; an NSO or
 * ISO pay line is an exercise or a cash-out, an exercise for sourcing; bought or founder stock
 * vests as restricted stock (with an 83(b) election, the receipt year's); anything else is
 * other pay (the cautious rule).
 */
export function sourcedPayLineOf(
  lot: SourcingLotFacts,
  pay: {
    readonly amount: number;
    readonly monthIndex: number;
    readonly cashedOut: boolean;
    /** Landing pass — an explicit kind wins over the lot's (a tender's pay part: `OTHER_PAY`). */
    readonly kind?: SourcedPayKind;
  },
): SourcedPayLine {
  const option = lot.kind === "NSO" || lot.kind === "ISO";
  const kind: SourcedPayKind =
    pay.kind != null
      ? pay.kind
      : lot.kind === "RSU"
      ? "RSU_VEST"
      : option
        ? "OPTION_SPREAD"
        : lot.kind === "BOUGHT" || lot.kind === "FOUNDER_STOCK"
          ? lot.election83b === "YES"
            ? "RESTRICTED_STOCK_83B"
            : "RESTRICTED_STOCK_VEST"
          : "OTHER_PAY";
  const grant = monthIndexOfDay(lot.grantedOn);
  const start = monthIndexOfDay(lot.vestingStartsOn) ?? grant;
  const total = lot.vestingMonths;
  const step = Math.max(lot.cliffMonths ?? 0, lot.vestingEveryMonths ?? 0);
  const once = total != null && total <= step;
  let firstVest: number | null = start == null || total == null ? null : once ? start + total : step > 0 ? start + step : null;
  if (option && pay.cashedOut && firstVest != null && firstVest > pay.monthIndex) firstVest = pay.monthIndex;
  return {
    kind,
    amount: pay.amount,
    eventMonthIndex: pay.monthIndex,
    grantMonthIndex: grant,
    firstVestMonthIndex: firstVest,
    vestsInStages: total != null && !once,
    workRows: lot.workStates,
  };
}

// ── The execution ──────────────────────────────────────────────────────────

export interface SourcingTaxes {
  /** The year's AGI (the state base the residence's tax was computed on). */
  readonly agi: number;
  /** The residence's tax on the year (Step 7's figure). */
  readonly residentTax: number;
  /** The residence's tax with `removed` dollars of the year's income taken out. */
  readonly residentTaxWithout: (removed: number) => number;
  /** A state's full-year tax as a resident on the year's whole income (`computeStateTax`). */
  readonly fullYearTax: (stateCode: string) => number;
}

/** One source state's tax on the year. */
export interface SourceStateTax {
  readonly stateCode: string;
  /** The income sourced to it this year. */
  readonly sourceAmount: number;
  /** Its nonresident tax: full-year tax × sourced ÷ AGI (540NR, IT-203, DR 0104PN). */
  readonly tax: number;
  /** The residence's credit for it; 0 where none applies. */
  readonly credit: number;
}

export interface SourcedPayOutcome {
  /** The residence's tax after any amount the cautious rule gave another state. */
  readonly residentTax: number;
  readonly sources: readonly SourceStateTax[];
  /** Σ credits (never more than the residence's tax). */
  readonly credit: number;
  /** The year's state tax: residence − credit + Σ source taxes. */
  readonly stateTax: number;
  readonly says: readonly EquitySourcingSay[];
}

/**
 * A nonresident's tax by proration — the full-year tax as a resident × the income sourced ÷
 * the year's AGI (the `PRORATE` arm of `part-year-residency.ts`).
 */
export function proratedSourceTax(fullYearTax: number, sourceAmount: number, agi: number): number {
  return agi > 0 && sourceAmount > 0 ? (fullYearTax * sourceAmount) / agi : 0;
}

/**
 * The CA resident credit — the LESSER of CA's tax × the double-taxed income ÷ CA AGI and the
 * other state's tax × the double-taxed income ÷ the AGI that state taxes. For a nonresident
 * there the AGI it taxes is the sourced income itself, so the second limb is its tax.
 */
export function californiaResidentCredit(input: {
  readonly caTax: number;
  readonly caAgi: number;
  readonly otherTax: number;
  readonly otherTaxedAgi: number;
  readonly doubleTaxed: number;
}): number {
  const { caTax, caAgi, otherTax, otherTaxedAgi, doubleTaxed } = input;
  if (!(doubleTaxed > 0) || !(caAgi > 0) || !(otherTaxedAgi > 0)) return 0;
  return Math.max(0, Math.min((caTax * doubleTaxed) / caAgi, (otherTax * doubleTaxed) / otherTaxedAgi));
}

export function executeSourcedPay(plans: readonly SourcedPayPlan[], taxes: SourcingTaxes): SourcedPayOutcome {
  const { agi, residentTax } = taxes;
  const says: EquitySourcingSay[] = [];
  const toState = new Map<string, number>();
  const credited = new Set<string>();
  const add = (s: string, amt: number) => toState.set(s, (toState.get(s) ?? 0) + amt);
  let movedAway = 0;

  for (const p of plans) {
    if (p.rule !== "HIGHER_OF") continue;
    const residentOnIt = residentTax - taxes.residentTaxWithout(p.amount);
    let taken: string | null = p.resident;
    let best = p.resident != null ? residentOnIt : 0;
    for (const c of p.candidates) {
      if (c === p.resident) continue;
      const t = proratedSourceTax(taxes.fullYearTax(c), p.amount, agi);
      if (t > best) {
        best = t;
        taken = c;
      }
    }
    if (taken != null && taken !== p.resident) {
      movedAway += p.amount;
      add(taken, p.amount);
    }
    says.push({
      key: EQUITY_SOURCING_COPY.unverifiedHigher,
      slots: { states: [...p.candidates].sort().join(", "), taken, reason: p.reason },
    });
  }
  const residentAfter = movedAway > 0 ? taxes.residentTaxWithout(movedAway) : residentTax;

  for (const p of plans) {
    if (p.rule !== "SOURCED") continue;
    for (const x of p.sources) {
      add(x.stateCode, x.sourceAmount);
      if (p.creditBy === "CA_SCHEDULE_S") credited.add(x.stateCode);
    }
    for (const s of p.says) if (!says.some((y) => y.key === s.key && JSON.stringify(y.slots) === JSON.stringify(s.slots))) says.push(s);
  }

  const residentAgi = agi - movedAway;
  let creditLeft = Math.max(0, residentAfter);
  const sources: SourceStateTax[] = [...toState.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([stateCode, sourceAmount]) => {
      const tax = proratedSourceTax(taxes.fullYearTax(stateCode), sourceAmount, agi);
      let credit = 0;
      if (credited.has(stateCode)) {
        credit = Math.min(
          creditLeft,
          californiaResidentCredit({ caTax: residentAfter, caAgi: residentAgi, otherTax: tax, otherTaxedAgi: sourceAmount, doubleTaxed: sourceAmount }),
        );
        creditLeft -= credit;
      }
      return { stateCode, sourceAmount, tax, credit };
    });
  const credit = sources.reduce((s, x) => s + x.credit, 0);
  const stateTax = residentAfter - credit + sources.reduce((s, x) => s + x.tax, 0);
  return { residentTax: residentAfter, sources, credit, stateTax, says };
}
