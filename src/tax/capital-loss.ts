/** A loss, or an exit that pays nothing — NETTING, THE $3,000, THE CARRYFORWARD, §1244. */
import type { FilingStatus } from "./tax-data.js";

/**
 * IRC §1211(b) — net capital losses offset ordinary income up to $3,000 a year ($1,500 married
 * filing separately).
 */
export const CAPITAL_LOSS_ORDINARY_OFFSET_CAP = 3000;
export const CAPITAL_LOSS_ORDINARY_OFFSET_CAP_MFS = 1500;

export function annualCapitalLossCap(filingStatus: string | null | undefined): number {
  return filingStatus === "MARRIED_FILING_SEPARATELY" ? CAPITAL_LOSS_ORDINARY_OFFSET_CAP_MFS : CAPITAL_LOSS_ORDINARY_OFFSET_CAP;
}

/** ── Said, not computed — placeholder keys ──────── */

export const LOSS_SAID = {
  worthlessLastDay: "loss.said.worthless_last_day",

  paysAsStated: "loss.said.pays_as_stated",

  carriedForward: "loss.said.carried_forward",

  carryBeforePlanNotCounted: "loss.said.carry_before_plan_not_counted",

  ordinaryLossBeyondIncomeNotComputed: "loss.said.ordinary_loss_beyond_income_not_computed",

  amtCarryoverNotComputed: "loss.said.amt_carryover_not_computed",

  stateLossUnverified: "loss.said.state_loss_unverified",

  statePartialNotComputed: "loss.said.state_partial_not_computed",
} as const;

/** ── The states ──────────────────────────────────────────── */

/** How a state treats the federal capital-loss rules (§§1211, 1212, 1244). */
export type CapitalLossStateClass = "CONFORMS" | "DOES_NOT_CONFORM" | "PARTIAL_UPPER_BOUND" | "UNVERIFIED";

export interface CapitalLossStateRow {
  readonly class: Exclude<CapitalLossStateClass, "UNVERIFIED">;

  readonly verifiedOn: string;
  /** `primary` = the statute or regulation's text; `secondary` = a form or a summary. */
  readonly sourceGrade: "primary" | "secondary";
  readonly source: string;
  /**
   * PARTIAL_UPPER_BOUND — the most of a net loss the state allows against ordinary income a
   * year.
   */
  readonly ordinaryOffsetCap?: number;
  /** The state follows §1244 (an ordinary loss). Not verified → false (the loss taken back). */
  readonly follows1244: boolean;
}

/**
 * The capital-loss conformity table. Read ONCE where the state's base is formed
 * (`tax-engine.ts`, `stateAgi`), by `capitalLossStateAddBack`.
 */
export const CAPITAL_LOSS_STATE_CONFORMITY: Readonly<Record<string, CapitalLossStateRow>> = Object.freeze({
  // Its own class of net gains from dispositions, floored at 0; no carryover, no offset, no
  // §1244 (also 61 Pa. Code §103.13).
  PA: { class: "DOES_NOT_CONFORM", verifiedOn: "2026-10-12", sourceGrade: "primary", source: "72 P.S. §7303(a)(3)", follows1244: false },
  // Net within the category, floored at 0; no carryover, no cross-category; no §1244 (also
  // 54A:5-2).
  NJ: { class: "DOES_NOT_CONFORM", verifiedOn: "2026-10-12", sourceGrade: "primary", source: "N.J.S.A. 54A:5-1(c)", follows1244: false },
  // The ordinary offset taken back; the long-term carry kept; its $2,000 against interest and
  // dividends not computed (secondary).
  MA: { class: "PARTIAL_UPPER_BOUND", verifiedOn: "2026-10-12", sourceGrade: "secondary", source: "M.G.L. c. 62 §2", ordinaryOffsetCap: 0, follows1244: false },
  // $500 a year against ordinary income, not 3,000 (secondary: Schedule WD).
  WI: { class: "PARTIAL_UPPER_BOUND", verifiedOn: "2026-10-12", sourceGrade: "secondary", source: "Wisconsin Statutes chapter 71", ordinaryOffsetCap: 500, follows1244: false },
  // Follows §§1211, 1212 and 1244 (IRC Subchapter P).
  CA: { class: "CONFORMS", verifiedOn: "2026-10-12", sourceGrade: "primary", source: "R&TC §18151", follows1244: true },
});

export function capitalLossStateClass(stateCode: string | null | undefined): CapitalLossStateClass {
  if (stateCode == null) return "CONFORMS";
  return CAPITAL_LOSS_STATE_CONFORMITY[stateCode.toUpperCase()]?.class ?? "UNVERIFIED";
}

export function capitalLossStateAddBack(stateCode: string | null | undefined, n: CapitalLossNetting): number {
  const cls = capitalLossStateClass(stateCode);
  if (cls === "CONFORMS") return 0;
  if (cls === "PARTIAL_UPPER_BOUND") {
    const row = CAPITAL_LOSS_STATE_CONFORMITY[stateCode!.toUpperCase()]!;
    return n.allowedLoss - Math.min(n.allowedLoss, row.ordinaryOffsetCap ?? 0) + (row.follows1244 ? 0 : n.section1244OrdinaryLoss);
  }
  const federal = n.shortTermCapitalGains + n.longTermCapitalGains + n.section1202Gain - n.allowedLoss - n.section1244OrdinaryLoss;
  const own = Math.max(0, n.realisedGains - n.realisedShortTerm - n.realisedLongTerm);
  return Math.max(0, own - federal);
}

export type LossSaid = (typeof LOSS_SAID)[keyof typeof LOSS_SAID];

/** A capital loss carried between years, by character (§1212(b)), each ≥ 0. */
export interface CapitalLossCarry {
  readonly shortTerm: number;
  readonly longTerm: number;
}

/** The carry of a household with none. */
export const NO_CAPITAL_LOSS_CARRY: CapitalLossCarry = Object.freeze({ shortTerm: 0, longTerm: 0 });

/** Whether a carry holds anything. */
export function hasCapitalLossCarry(c: CapitalLossCarry | null | undefined): boolean {
  return c != null && (c.shortTerm > 0 || c.longTerm > 0);
}

/** ── §1244 ──────────────────────────────────────────────────────────────── */

/** §1244(b)(1) — the most of a year's §1244 losses that is ordinary. */
export const SECTION_1244_ANNUAL_CAP = 50_000;
/** §1244(b)(2) — a husband and wife filing a joint return. */
export const SECTION_1244_ANNUAL_CAP_JOINT = 100_000;

/** The year's §1244 ordinary cap for a filing status (§1244(b)). */
export function section1244AnnualCap(filingStatus: FilingStatus | string | null | undefined): number {
  return filingStatus === "MARRIED_FILING_JOINTLY" ? SECTION_1244_ANNUAL_CAP_JOINT : SECTION_1244_ANNUAL_CAP;
}

/** `splitSection1244`'s answer: the ordinary part and what stays capital, by character. */
export interface Section1244Split {
  readonly ordinary: number;
  readonly capitalShortTerm: number;
  readonly capitalLongTerm: number;
}

/**
 * THE YEAR'S §1244 LOSSES, SPLIT — ordinary up to the year's cap, the rest capital of its own
 * character. The cap is one per return and year (§1244(b)), whatever the number of lots. It
 * absorbs the SHORT-TERM part first: a short-term capital loss nets against short-term gain
 * taxed at the ordinary rates, so leaving the long-term part capital is the cautious reading
 * of an order the statute does not state.
 */
export function splitSection1244(
  loss: { readonly shortTerm: number; readonly longTerm: number },
  filingStatus: FilingStatus | string | null | undefined,
): Section1244Split {
  const st = nonNegative(loss.shortTerm);
  const lt = nonNegative(loss.longTerm);
  const cap = section1244AnnualCap(filingStatus);
  const fromShort = Math.min(st, cap);
  const fromLong = Math.min(lt, cap - fromShort);
  return { ordinary: fromShort + fromLong, capitalShortTerm: st - fromShort, capitalLongTerm: lt - fromLong };
}

/** ── Netting ────────────────────────────────────────────────────────────── */

/** One year's capital facts, as Step 2 hands them in. Every figure ≥ 0. */
export interface CapitalLossYearIn {
  readonly shortTermGains: number;
  /** The 0/15/20% long-term class (`longTermCapitalGains`). */
  readonly longTermGains: number;
  /** The 28% class (`section1202Gain`). */
  readonly rate28Gains: number;
  /** Capital losses realised this year (never a §1244 loss the plan reads as qualifying). */
  readonly shortTermLosses: number;
  readonly longTermLosses: number;
  /** Losses on stock the plan reads as §1244 stock — split by `splitSection1244`. */
  readonly section1244Losses: { readonly shortTerm: number; readonly longTerm: number };
  /** The carryforward from earlier years. */
  readonly carryIn: CapitalLossCarry;
}

/** `netCapitalLosses`'s answer. */
export interface CapitalLossNetting {
  /** The netted gains the rest of the return reads — each ≥ 0. */
  readonly shortTermCapitalGains: number;
  readonly longTermCapitalGains: number;
  readonly section1202Gain: number;
  /** Schedule D line 7 — the short-term net, signed (gains − losses − the short-term carry). */
  readonly shortTermNet: number;
  /**
   * Schedule D line 15 — the long-term net, signed (both classes − losses − the long-term
   * carry).
   */
  readonly longTermNet: number;
  /** The year's net capital loss, ≥ 0 (Schedule D line 16 when a loss). */
  readonly netCapitalLoss: number;
  /**
   * What offsets ordinary income this year: min(the §1211(b) cap, the net loss) (Schedule D
   * line 21).
   */
  readonly allowedLoss: number;
  /** The §1244 losses that are ordinary this year (Form 4797 Part II). */
  readonly section1244OrdinaryLoss: number;
  /**
   * The year's gains as handed in (before any loss or carry) — a non-conforming state's own
   * figure.
   */
  readonly realisedGains: number;
  /** The year's realised losses as handed in, §1244 included (for the year's record). */
  readonly realisedShortTerm: number;
  readonly realisedLongTerm: number;
  readonly carryIn: CapitalLossCarry;
}

/**
 * The year's capital gains and losses, netted — §1244 first, then Schedule D by character,
 * then the §1211(b) allowance. Never returns a negative gain: a loss reaches AGI only as
 * `CapitalLossNetting.allowedLoss` (capped) or `CapitalLossNetting.section1244OrdinaryLoss`
 * (capped by §1244(b)).
 */
export function netCapitalLosses(
  y: CapitalLossYearIn,
  filingStatus: FilingStatus | string | null | undefined,
): CapitalLossNetting {
  const split = splitSection1244(y.section1244Losses, filingStatus);
  const stGains = nonNegative(y.shortTermGains);
  const ltGains = nonNegative(y.longTermGains);
  const r28Gains = nonNegative(y.rate28Gains);
  const stLosses = nonNegative(y.shortTermLosses) + split.capitalShortTerm;
  const ltLosses = nonNegative(y.longTermLosses) + split.capitalLongTerm;
  const stCarry = nonNegative(y.carryIn.shortTerm);
  const ltCarry = nonNegative(y.carryIn.longTerm);

  // Schedule D lines 7 and 15, signed.
  let st = stGains - stLosses - stCarry;
  const shortTermNet = st;
  const longTermNet = ltGains + r28Gains - ltLosses - ltCarry;

  // The long-term side in its two classes. This year's long-term losses net inside the 15%
  // group; the long-term carry and a net short-term loss reduce the 28% class FIRST, then the
  // 15/20% group.
  let g15 = ltGains - ltLosses;
  let g28 = r28Gains;
  const take = (amount: number): number => {
    // Takes `amount` of loss off the long-term classes in the reading's order; returns what is
    // left.
    let left = amount;
    for (const k of ["g28", "g15"] as const) {
      const avail = k === "g28" ? g28 : Math.max(0, g15);
      const t = Math.min(left, avail);
      if (k === "g28") g28 -= t;
      else g15 -= t;
      left -= t;
    }
    return left;
  };
  // The long-term carry; what the classes cannot take stays a long-term loss.
  const carryLeft = take(ltCarry); // (read before `g15` — `take` moves it)
  g15 -= carryLeft;
  // A net loss of the 15% group reduces the 28% class (the same side of the return).
  if (g15 < 0) {
    const t = Math.min(-g15, g28);
    g28 -= t;
    g15 += t;
  }
  // A net short-term loss reduces the long-term classes in the reading's order.
  if (st < 0) st = -take(-st);
  // A net long-term loss reduces a net short-term gain.
  if (g15 < 0 && st > 0) {
    const t = Math.min(-g15, st);
    st -= t;
    g15 += t;
  }

  const netCapitalLoss = Math.max(0, -st) + Math.max(0, -g15);
  const allowedLoss = netCapitalLoss > 0 ? Math.min(annualCapitalLossCap(filingStatus), netCapitalLoss) : 0;
  return {
    shortTermCapitalGains: Math.max(0, st),
    longTermCapitalGains: Math.max(0, g15),
    section1202Gain: Math.max(0, g28),
    shortTermNet,
    longTermNet,
    netCapitalLoss,
    allowedLoss,
    section1244OrdinaryLoss: split.ordinary,
    realisedGains: stGains + ltGains + r28Gains,
    realisedShortTerm: nonNegative(y.shortTermLosses) + nonNegative(y.section1244Losses.shortTerm),
    realisedLongTerm: nonNegative(y.longTermLosses) + nonNegative(y.section1244Losses.longTerm),
    carryIn: { shortTerm: stCarry, longTerm: ltCarry },
  };
}

/** ── The carryforward ───────────────────────────────────────────────────── */

/**
 * What carries to next YEAR, by character — the Capital Loss Carryover Worksheet (Pub 550;
 * §1212(b)), line for line. `taxableIncome` is the year's taxable income AFTER the allowance,
 * signed (line 1: a loss stays negative). No net capital loss → nothing carries.
 */
export function capitalLossCarryover(n: CapitalLossNetting, taxableIncome: number): CapitalLossCarry {
  if (!(n.netCapitalLoss > 0)) return NO_CAPITAL_LOSS_CARRY;
  // §1212(b)(2)(B): the deduction is always the full amount, but the carry shrinks only by
  // what the year could use — whenever taxable income BEFORE the offset is under the
  // allowance, not only under 0.
  const line2 = n.allowedLoss;
  const line3 = Math.max(0, taxableIncome + line2);
  const line4 = Math.min(line2, line3);
  // Short term (lines 5–8): only when Schedule D line 7 is a loss.
  const line5 = Math.max(0, -n.shortTermNet);
  const line6 = Math.max(0, n.longTermNet);
  const shortTerm = line5 > 0 ? Math.max(0, line5 - (line4 + line6)) : 0;
  // Long term (lines 9–13): only when Schedule D line 15 is a loss.
  const line9 = Math.max(0, -n.longTermNet);
  const line10 = Math.max(0, n.shortTermNet);
  const line11 = Math.max(0, line4 - line5);
  const longTerm = line9 > 0 ? Math.max(0, line9 - (line10 + line11)) : 0;
  return { shortTerm, longTerm };
}

/** The year's capital-loss record on a `TaxResult` — the netting and what carries out. */
export interface CapitalLossResult {
  readonly netting: CapitalLossNetting;

  readonly carryforward: CapitalLossCarry;
  /** The placeholder keys this year's netting says. */
  readonly said: readonly LossSaid[];
}

export function capitalLossSaid(
  n: CapitalLossNetting,
  ctx: { readonly stateCode: string | null; readonly stateTaxesIncome: boolean },
): LossSaid[] {
  if (!ctx.stateTaxesIncome || capitalLossStateAddBack(ctx.stateCode, n) <= 0) return [];
  const cls = capitalLossStateClass(ctx.stateCode);
  if (cls === "UNVERIFIED") return [LOSS_SAID.stateLossUnverified];
  if (cls === "PARTIAL_UPPER_BOUND") return [LOSS_SAID.statePartialNotComputed];
  return [];
}

/**
 * NET investment income's capital term — the year's netted gains less the §1244 ordinary loss
 * (against the same year's gains only) less the §1211(b) allowance, which may reduce other
 * investment income.
 */
export function netInvestmentCapitalTerm(n: CapitalLossNetting): number {
  const gains = n.shortTermCapitalGains + n.longTermCapitalGains + n.section1202Gain;
  return gains - Math.min(gains, n.section1244OrdinaryLoss) - n.allowedLoss;
}

/** A non-negative, finite dollar figure; anything else is 0. */
function nonNegative(value: number | undefined): number {
  return value != null && Number.isFinite(value) && value > 0 ? value : 0;
}
