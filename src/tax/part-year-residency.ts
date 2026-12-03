/**
 * The year's state — A move between states, part-YEAR.
 *
 * A resident is taxed on all income; a part-year resident on the income of each period, by the
 * method each state uses. This module is the method table (dated, `verifiedOn` per row) and
 * the pure planner the tax engine's Steps 7 and 7b execute.
 */
import { CITY_TAX_RULES, STATE_TAX_RULES } from "./tax-data.js";
import { findUsJurisdiction } from "./us-jurisdictions.js";

// ── The method table ───────────────────────────────────────────────────────

/**
 * How a state taxes a part-year resident.
 * - `NONE` — no tax on wages or ordinary income for the period.
 * - `PERIOD_INCOME` — the state's own computation on the period's income alone
 *   (the flat class: IL Schedule NR).
 * - `PRORATE` — the tax on the WHOLE year's income as if resident, times the
 *   period's share of income (CA Form 540NR, NY IT-203). Applying the brackets
 *   to the period's income alone would understate a graduated tax.
 */
export type PartYearMethod = "NONE" | "PERIOD_INCOME" | "PRORATE";

export interface PartYearMethodRow {
  readonly method: PartYearMethod;
  /** The statute / form the method was read from. */
  readonly source: string;
  /** The day the row was read against its source (ISO date). */
  readonly verifiedOn: string;
}

const VERIFIED_ON = "2026-10-09";

const noTax = (source: string): PartYearMethodRow => ({ method: "NONE", source, verifiedOn: VERIFIED_ON });

export const PART_YEAR_METHODS: Readonly<Record<string, PartYearMethodRow>> = {
  // `source` is the citation token alone (provenance data); the reading is the comment beside
  // it. No individual income tax; the statute reaches corporations only.
  AK: noTax("AS 43.20"),
  // No individual income tax.
  FL: noTax("FL Const art VII §5"),
  // No individual income tax.
  NV: noTax("NV Const art 10 §1(9)"),
  // The interest and dividends tax is repealed for tax years from 2025; no wage tax.
  NH: noTax("RSA 77; HB 2 (2023)"),
  // No individual income tax.
  SD: noTax("SD Const art XI §15"),
  // The Hall tax is repealed from 2021; no wage tax.
  TN: noTax("Tenn Code §67-2-102"),
  // No individual income tax.
  TX: noTax("TX Const art 8 §24-a"),
  // No individual income tax.
  WY: noTax("WY Const art 15 §18"),
  // No wage tax.
  WA: noTax("RCW 82.87"),
  IL: {
    method: "PERIOD_INCOME",

    source: "35 ILCS 5/201(b)(5.4); 5/301-302; Schedule NR",
    verifiedOn: VERIFIED_ON,
  },
  CA: {
    method: "PRORATE",
    // Form 540NR: the tax on total taxable income as a resident × CA taxable income ÷ total.
    // The 1% §17043 surtax (`STATE_TAX_RULES.CA.surtax`, inside `computeStateTax`'s total)
    // prorates with it — high, never low.
    source: "R&TC §17041(b); Form 540NR",
    verifiedOn: VERIFIED_ON,
  },
  NY: {
    method: "PRORATE",
    // Form IT-203: the base tax on federal AGI as a resident (recapture included) × the NY
    // income percentage.
    source: "Tax Law §601(e); Form IT-203",
    verifiedOn: VERIFIED_ON,
  },

  CO: {
    method: "PRORATE",
    source: "CRS §39-22-110; Form DR 0104PN",
    verifiedOn: "2026-10-10",
  },
};

/**
 * THE ONE "No state income tax" PREDICATE: a state whose row in `PART_YEAR_METHODS` is `NONE`
 * — no individual income tax on file. Every reader asks THIS, never a second list.
 */
export function hasNoStateIncomeTax(stateCode: string | null | undefined): boolean {
  if (stateCode == null) return false;
  return PART_YEAR_METHODS[stateCode.trim().toUpperCase()]?.method === "NONE";
}

export const NO_INCOME_TAX_LINE_HELD: ReadonlySet<string> = new Set(["WA", "NH"]);

export function noIncomeTaxLinePrints(stateCode: string | null | undefined): boolean {
  return hasNoStateIncomeTax(stateCode) && !NO_INCOME_TAX_LINE_HELD.has(stateCode!.trim().toUpperCase());
}

/** CA's 1% surtax threshold (R&TC §17043) — read from the CA row, the one source (CA-TABLE). */
const CA_SURTAX_THRESHOLD = STATE_TAX_RULES.CA.surtax?.threshold ?? 1_000_000;

// ── The input (on `TaxableIncome.residency`) ───────────────────────────────

/**
 * One residence inside the tax year. In a `YearResidency` the FIRST entry is the residence the
 * year opens in (`fromMonth` 1); every later entry is a MOVE, `fromMonth` the month it happens
 * in (1–12, strictly increasing; a January move is `fromMonth` 1 too). Which state that month
 * counts to is `YearResidency.moveMonth`.
 */
export interface ResidencyPeriod {
  /** A `STATE_TAX_RULES` key, a code the engine has no row for, or `null` (none on file). */
  readonly stateCode: string | null;
  /** A `CITY_TAX_RULES` key, or `null`. */
  readonly cityCode: string | null;
  /** The month (1–12): the opening entry's is 1; a move's is the month it happens in. */
  readonly fromMonth: number;
}

/** Which residence a move's own month counts to. */
export type MoveMonthSide = "NEW" | "OLD";

/** A gain with a sale month — taxed by the residence that month. */
export interface DatedGain {
  readonly month: number;
  readonly longTerm: number;
  readonly shortTerm: number;
  /**
   * LANDING PASS — the sale's §1202 EXCLUDED gain, NOT in `longTerm` (which is the federally
   * taxable gain). Read only by the tax engine's Step 7, which adds it back — dated to this
   * month — for a state that does not conform. Absent = none.
   */
  readonly section1202Excluded?: number;
}

/**
 * The year's residences — what `TaxableIncome.residency` carries.
 *
 * The household's own state and city (where it is taxed WITHOUT the move) are the engine
 * call's `stateCode` / `cityCode` arguments, never restated here: one home, one place.
 *
 * Built ONCE per year, before the year's tax, and shared by the year's final call and both
 * gross-up probes: a gain born inside a probe is undated and can never flip a rule.
 */
export interface YearResidency {
  /**
   * The opening residence, then each move in date order (see `ResidencyPeriod`). More than one
   * entry = a move year.
   */
  readonly periods: readonly ResidencyPeriod[];
  /** Which residence each move's month counts to. */
  readonly moveMonth?: MoveMonthSide;
  /** Gains with a sale month. PART of the income's gain totals, never added to them. */
  readonly datedGains?: readonly DatedGain[];

  readonly datedPay?: readonly DatedPay[];
}

export interface DatedPay {
  readonly month: number;
  readonly amount: number;
  readonly sourceShares: readonly { readonly stateCode: string; readonly share: number }[];
}

// ── The outcome (on `TaxResult.residency`) ─────────────────────────────────

/** What the engine did with the year's residences. */
export type ResidencyRule =
  /** One residence all year, the household's own: computed exactly as with no residency. */
  | "SAME_AS_HOME"
  /** One residence all year, not the household's own: a full year there. */
  | "FULL_YEAR_ELSEWHERE"
  /** Every state in the year is verified: each period by its state's method. */
  | "PART_YEAR"
  /**
   * A state in the year is not verified, or the year holds two moves: the year whole in the
   * higher state.
   */
  | "UNVERIFIED_HIGHER"
  /** A side is unsupported and the year without the move is the higher: taken. */
  | "CAUTIOUS_NO_MOVE"
  /** A side is unsupported and the move (that side at $0) is the higher: taken. */
  | "CAUTIOUS_MOVE";

/** The sentences, as keys. */
export const RESIDENCY_COPY = {
  // slots: { state } — the destination's code.
  assumesMove: "residency.said.assumesMove",
  // slots: { state } — the code with no engine row, or null (no state on file). That state's
  // tax is not computed; the year is the higher of the plan with and without the move.
  noRow: "residency.said.noRow",
  // slots: { state: "WA" } — Washington's capital-gains excise is not computed; the move year
  // is the higher of the plan with and without the move.
  washingtonGain: "residency.said.washingtonGain",
  // slots: { states, taken } — the year's states (comma-joined codes) and the one whose
  // full-year tax was taken (the higher); the pair is not verified, or the year holds two
  // moves.
  unverifiedHigher: "residency.said.unverifiedHigher",
  // slots: { city } — the city's code; its part-year method is not verified, so the move year
  // carries the full-year city tax.
  cityFullYear: "residency.said.cityFullYear",
  // slots: { state } — a move into a state with a city tax (NY) carries no city: the plan does
  // not know which city, so no city tax is included.
  noCityOnMove: "residency.said.noCityOnMove",
  // slots: { state } — the move year's undated income (interest, dividends, draws, Social
  // Security, self-employment) is split by months like wages.
  undatedByPeriod: "residency.said.undatedByPeriod",
  // slots: { state: "CA" } — California's 1% surtax over $1M is prorated with the rest of the
  // tax, which can overstate it (never understate).
  surtaxProrated: "residency.said.surtaxProrated",
  // slots: { side: "OLD" | "NEW" } — the move's date is a month, so the move month was counted
  // to the state that taxes the year more.
  moveMonthHigher: "residency.said.moveMonthHigher",
  // The writer's refusal (422): a move names its month through a dated line.
  refusalMoveNeedsDate: "residency.said.refusal.move_needs_date",
} as const;

/** A placeholder sentence: a key and its slots. */
export interface ResidencySay {
  readonly key: (typeof RESIDENCY_COPY)[keyof typeof RESIDENCY_COPY];
  readonly slots: Readonly<Record<string, string | number | null>>;
}

/** One period as the engine taxed it. */
export interface TaxedPeriod {
  readonly stateCode: string | null;
  readonly fromMonth: number;
  readonly months: number;
  /**
   * The method the period was taxed by; `FULL_YEAR` when the year was taken whole in that
   * state.
   */
  readonly method: PartYearMethod | "FULL_YEAR";
  readonly stateTax: number;
}

/** What the year's state and city tax were computed on — `TaxResult.residency`. */
export interface ResidencyOutcome {
  readonly rule: ResidencyRule;
  /** The residences as the engine taxed them (a year taken whole: one FULL_YEAR row). */
  readonly periods: readonly TaxedPeriod[];
  /** The city the year's city tax was computed for; `null` for none. */
  readonly cityCode: string | null;
  /** The side the move month was counted to; `null` in a year with no move. */
  readonly moveMonth: MoveMonthSide | null;
  readonly says: readonly ResidencySay[];
}

// ── The plan ───────────────────────────────────────────────────────────────

/** A period after normalisation, with its months and the method it is taxed by. */
export interface PlannedPeriod extends ResidencyPeriod {
  readonly months: number;
  /**
   * `null` when the state is not in `PART_YEAR_METHODS`. An UNSUPPORTED side under the
   * cautious rule is planned as `NONE` ($0).
   */
  readonly method: PartYearMethod | null;
}

/** How the move side of the year is computed. */
export type MovePlan =
  /** One residence all year: that state's (and city's) full-year tax. */
  | { readonly kind: "FULL_YEAR"; readonly stateCode: string | null; readonly cityCode: string | null }
  /** Each period by its method; `cityCode` is taxed full-year. */
  | { readonly kind: "PART_YEAR"; readonly periods: readonly PlannedPeriod[]; readonly cityCode: string | null }
  /** The year whole in the highest-tax state among `periods`; `cityCode` full-year. */
  | { readonly kind: "HIGHER_OF"; readonly periods: readonly PlannedPeriod[]; readonly cityCode: string | null };

/** What Steps 7 and 7b execute. Pure data; the engine owns the computation. */
export type ResidencyPlan =
  | { readonly kind: "HOME"; readonly says: readonly ResidencySay[] }
  | {
      readonly kind: "MOVE";
      readonly move: MovePlan;
      /** A side is unsupported: take the higher of this move and the year without it. */
      readonly cautious: boolean;
      readonly says: readonly ResidencySay[];
    };

/** The year's totals the planner and the allocation read. */
export interface YearIncomeTotals {
  readonly agi: number;
  readonly longTermCapitalGains: number;
  readonly shortTermCapitalGains: number;
}

/** One period's slice of the year. */
export interface PeriodIncome {
  /** The period's part of AGI: its months' share of the undated income + its dated gains. */
  readonly agi: number;
  readonly longTermCapitalGains: number;
  /** `agi ÷ the year's AGI`, in [0, 1]; the months' share when the year's AGI is not positive. */
  readonly share: number;
}

const upper = (c: string | null): string | null => (c == null ? null : c.trim().toUpperCase());

/** Whether the engine has a state row for this code (`null` — none on file — has none). */
export function hasStateRow(stateCode: string | null): boolean {
  return stateCode != null && STATE_TAX_RULES[stateCode.toUpperCase()] != null;
}

/**
 * The year's residences with the move month placed — `NEW`: a move counts from its own month;
 * `OLD`: from the month after (a December move then leaves the year to the old residence; the
 * new one opens next January). A malformed residency is a caller's bug, not a household's fact
 * — it throws.
 */
export function resolveMoveMonths(residency: Pick<YearResidency, "periods">, side: MoveMonthSide): ResidencyPeriod[] {
  const ps = residency.periods;
  if (ps.length === 0) throw new Error("YearResidency: at least one period");
  if (ps[0].fromMonth !== 1) throw new Error("YearResidency: the opening residence starts in month 1");
  let lastMove = 0;
  for (const p of ps.slice(1)) {
    if (!Number.isInteger(p.fromMonth) || p.fromMonth < 1 || p.fromMonth > 12) {
      throw new Error(`YearResidency: fromMonth ${p.fromMonth} is not a month`);
    }
    // Two moves may share a month.
    if (p.fromMonth < lastMove) throw new Error("YearResidency: moves are in date order");
    lastMove = p.fromMonth;
  }
  const out: ResidencyPeriod[] = [ps[0]];
  for (const m of ps.slice(1)) {
    const fromMonth = side === "OLD" ? m.fromMonth + 1 : m.fromMonth;
    if (fromMonth > 12) continue;
    const last = out[out.length - 1];
    if (last.fromMonth === fromMonth) out[out.length - 1] = { ...m, fromMonth };
    else out.push({ ...m, fromMonth });
  }
  return out;
}

/**
 * Normalise concrete periods (already resolved): upper-case the codes, merge neighbours that
 * are the same residence, attach months and methods.
 */
export function normalisePeriods(periods: readonly ResidencyPeriod[]): PlannedPeriod[] {
  if (periods.length === 0 || periods[0].fromMonth !== 1) throw new Error("YearResidency: the first period starts in month 1");
  const merged: ResidencyPeriod[] = [];
  let lastFrom = 0;
  for (const p of periods) {
    if (!Number.isInteger(p.fromMonth) || p.fromMonth < 1 || p.fromMonth > 12 || p.fromMonth <= lastFrom) {
      throw new Error(`YearResidency: period months must rise within 1–12 (${p.fromMonth})`);
    }
    lastFrom = p.fromMonth;
    const q = { stateCode: upper(p.stateCode), cityCode: upper(p.cityCode), fromMonth: p.fromMonth };
    const prev = merged[merged.length - 1];
    if (prev != null && prev.stateCode === q.stateCode && prev.cityCode === q.cityCode) continue;
    merged.push(q);
  }
  return merged.map((p, i) => {
    const next = merged[i + 1];
    const months = (next != null ? next.fromMonth : 13) - p.fromMonth;
    const row = p.stateCode != null ? PART_YEAR_METHODS[p.stateCode] : undefined;
    return { ...p, months, method: row?.method ?? null };
  });
}

/** The index of the period holding `month` (1–12). */
function periodIndexOf(periods: readonly PlannedPeriod[], month: number): number {
  let idx = 0;
  for (let i = 0; i < periods.length; i++) if (periods[i].fromMonth <= month) idx = i;
  return idx;
}

/**
 * Each period's income — every undated dollar by months, a gain by its sale month. The
 * periods' AGIs sum to the year's AGI.
 */
export function allocateYearIncome(
  periods: readonly PlannedPeriod[],
  datedGains: readonly DatedGain[] | undefined,
  totals: YearIncomeTotals,

  datedPay?: readonly DatedPay[],
): PeriodIncome[] {
  const datedLt = periods.map(() => 0);
  const datedSt = periods.map(() => 0);
  for (const g of datedGains ?? []) {
    const i = periodIndexOf(periods, g.month);
    datedLt[i] += g.longTerm;
    datedSt[i] += g.shortTerm;
  }
  // LANDING PASS — dated gains ABOVE the year's totals (an undated netting loss) never go past
  // them, and never pro-rata (pro-rata halved a taxable sale's state and printed a false low):
  // the excess comes off the LOWEST-TAX period first — a period with no state method (`NONE`,
  // or none on file) before a taxing one, then the later period. A dated loss would come off
  // its own period, but the feeder dates gains only. The periods' AGIs still sum to the year's
  // AGI.
  const trimExcess = (dated: number[], total: number): number => {
    let excess = dated.reduce((s, x) => s + x, 0) - Math.max(0, total);
    if (!(excess > 0)) return dated.reduce((s, x) => s + x, 0);
    const order = periods
      .map((p, i) => ({ i, taxing: p.method != null && p.method !== "NONE" ? 1 : 0 }))
      .sort((a, b) => a.taxing - b.taxing || b.i - a.i);
    for (const { i } of order) {
      const off = Math.min(dated[i]!, excess);
      dated[i] = dated[i]! - off;
      excess -= off;
      if (excess <= 0) break;
    }
    return dated.reduce((s, x) => s + x, 0);
  };
  const sumLt = trimExcess(datedLt, totals.longTermCapitalGains);
  const sumSt = trimExcess(datedSt, totals.shortTermCapitalGains);
  // A dated gain is PART of the year's gain totals; what the caller did not date is spread by
  // months. Never negative: dated gains past the totals spread nothing.
  const undatedLt = Math.max(0, totals.longTermCapitalGains - sumLt);
  const undatedSt = Math.max(0, totals.shortTermCapitalGains - sumSt);

  const datedPayByPeriod = periods.map(() => 0);
  let datedPayTotal = 0;
  for (const d of datedPay ?? []) {
    if (!(d.amount > 0)) continue;
    datedPayTotal += d.amount;
    const holder = periodIndexOf(periods, d.month);
    datedPayByPeriod[holder] += d.amount;
    periods.forEach((p, i) => {
      if (i === holder || p.stateCode == null) return;
      const s = d.sourceShares.find((x) => x.stateCode === p.stateCode);
      if (s != null && s.share > 0) datedPayByPeriod[i] += d.amount * s.share;
    });
  }
  const rest = totals.agi - totals.longTermCapitalGains - totals.shortTermCapitalGains - datedPayTotal;
  return periods.map((p, i) => {
    const f = p.months / 12;
    const lt = datedLt[i] + undatedLt * f;
    const st = datedSt[i] + undatedSt * f;
    const agi = rest * f + lt + st + datedPayByPeriod[i];
    const share = totals.agi > 0 ? Math.min(1, Math.max(0, agi / totals.agi)) : f;
    return { agi, longTermCapitalGains: lt, share };
  });
}

/** The states a city rule is taxed beside (NY for NYC). */
const CITY_BASE_STATES = new Set(Object.values(CITY_TAX_RULES).map((r) => r.baseStateCode));

/**
 * THE DECISION:
 * 1. one residence all year, the home → `HOME` (computed as today);
 * 2. the UNSUPPORTED sides: a state in the year or the home with no row (or
 *    none on file), and a Washington period with a DATED long-term gain in the
 *    move year → `cautious` (the higher of this move and no move), each said;
 * 3. one residence all year, elsewhere → `FULL_YEAR`;
 * 4. one move in the year and every state verified (an unsupported side counts
 *    as `NONE`) → `PART_YEAR`; else `HIGHER_OF`;
 * 5. a part-year that touches a city → the full-year city tax, said.
 */
export function planYearResidency(
  residency: YearResidency,
  home: { readonly stateCode: string | null; readonly cityCode: string | null },
  totals: YearIncomeTotals,
  side: MoveMonthSide,
): ResidencyPlan {
  const normalised = normalisePeriods(resolveMoveMonths(residency, side));
  const homeState = upper(home.stateCode);
  const homeCity = upper(home.cityCode);

  const twoMoves = residency.periods.length > 2;
  const touched: PlannedPeriod[] = [];
  for (const p of residency.periods) {
    const code = upper(p.stateCode);
    if (touched.some((t) => t.stateCode === code)) continue;
    const row = code != null ? PART_YEAR_METHODS[code] : undefined;
    touched.push({ stateCode: code, cityCode: upper(p.cityCode), fromMonth: 1, months: 12, method: row?.method ?? null });
  }

  if (!twoMoves && normalised.length === 1 && normalised[0].stateCode === homeState && normalised[0].cityCode === homeCity) {
    return { kind: "HOME", says: [] };
  }

  const says: ResidencySay[] = [];
  const unsupported = new Set<string | null>();
  for (const s of [homeState, ...(twoMoves ? touched : normalised).map((p) => p.stateCode)]) {
    if (!hasStateRow(s) && !unsupported.has(s)) {
      unsupported.add(s);
      says.push({ key: RESIDENCY_COPY.noRow, slots: { state: s } });
    }
  }

  if (isMoveYear(residency)) {
    const datedLtByPeriod = normalised.map(() => 0);
    for (const g of residency.datedGains ?? []) datedLtByPeriod[periodIndexOf(normalised, g.month)] += g.longTerm;
    if (normalised.some((p, i) => p.stateCode === "WA" && datedLtByPeriod[i] > 0)) {
      unsupported.add("WA");
      says.push({ key: RESIDENCY_COPY.washingtonGain, slots: { state: "WA" } });
    }
  }
  const periods: PlannedPeriod[] = normalised.map((p) =>
    unsupported.has(p.stateCode) ? { ...p, method: "NONE" } : p,
  );

  const destination = periods[periods.length - 1].stateCode;
  says.unshift({ key: RESIDENCY_COPY.assumesMove, slots: { state: destination } });
  const intoCityState = periods.find(
    (p, i) => (i > 0 || p.stateCode !== homeState) && p.stateCode != null && CITY_BASE_STATES.has(p.stateCode) && p.cityCode == null,
  );
  if (intoCityState != null) says.push({ key: RESIDENCY_COPY.noCityOnMove, slots: { state: intoCityState.stateCode } });

  const cautious = unsupported.size > 0;
  if (twoMoves) {
    const city = residency.periods.map((p) => upper(p.cityCode)).find((c) => c != null) ?? null;
    if (city != null) says.push({ key: RESIDENCY_COPY.cityFullYear, slots: { city } });
    const higher = touched.map((p) => (unsupported.has(p.stateCode) ? { ...p, method: "NONE" as const } : p));
    return { kind: "MOVE", move: { kind: "HIGHER_OF", periods: higher, cityCode: city }, cautious, says };
  }
  if (periods.length === 1) {
    return { kind: "MOVE", move: { kind: "FULL_YEAR", stateCode: destination, cityCode: periods[0].cityCode }, cautious, says };
  }

  says.push({ key: RESIDENCY_COPY.undatedByPeriod, slots: { state: destination } });
  const city = periods.find((p) => p.cityCode != null)?.cityCode ?? null;
  if (city != null) says.push({ key: RESIDENCY_COPY.cityFullYear, slots: { city } });
  if (periods.length === 2 && periods.every((p) => p.method != null)) {
    if (periods.some((p) => p.stateCode === "CA" && p.method === "PRORATE") && totals.agi > CA_SURTAX_THRESHOLD) {
      says.push({ key: RESIDENCY_COPY.surtaxProrated, slots: { state: "CA" } });
    }
    return { kind: "MOVE", move: { kind: "PART_YEAR", periods, cityCode: city }, cautious, says };
  }
  return { kind: "MOVE", move: { kind: "HIGHER_OF", periods, cityCode: city }, cautious, says };
}

/** A move happens in this year. */
export function isMoveYear(residency: Pick<YearResidency, "periods">): boolean {
  return residency.periods.length > 1;
}

export function unverifiedHigherSay(periods: readonly PlannedPeriod[], taken: string | null): ResidencySay {
  const states = [...new Set(periods.map((p) => p.stateCode ?? "none"))].join(", ");
  return { key: RESIDENCY_COPY.unverifiedHigher, slots: { states, taken } };
}

// ── The timeline: a household's moves → the year's residency ───────────────

/**
 * A move the plan holds: from month index `monthIndex` (year × 12 + month − 1) the household
 * lives in `toStateCode`.
 */
export interface StateMove {
  readonly monthIndex: number;
  readonly toStateCode: string;
}

/**
 * The year's residences from the plan's moves — built like the year-keyed filing step
 * (`filingStatusForYear`). A year lives where the LATEST move on or before it put the
 * household; moves apply in month order (input order breaks a tie); a move to the state
 * already lived in keeps the city, a move to another state leaves it.
 */
export function residencyForYear(
  home: { readonly stateCode: string | null; readonly cityCode: string | null },
  moves: readonly StateMove[],
  year: number,
): YearResidency | null {
  if (moves.length === 0) return null;
  const ordered = moves
    .map((m, i) => ({ m, i }))
    .sort((a, b) => a.m.monthIndex - b.m.monthIndex || a.i - b.i)
    .map((x) => x.m);
  const homeState = upper(home.stateCode);
  const homeCity = upper(home.cityCode);
  let cur: { stateCode: string | null; cityCode: string | null } = { stateCode: homeState, cityCode: homeCity };
  const step = (to: string) => {
    const s = upper(to);
    cur = { stateCode: s, cityCode: s === cur.stateCode ? cur.cityCode : null };
  };
  const yearStart = year * 12;
  for (const m of ordered) if (m.monthIndex < yearStart) step(m.toStateCode);
  // The opening residence, then each move this year at its own month.
  const periods: ResidencyPeriod[] = [{ ...cur, fromMonth: 1 }];
  for (const m of ordered) {
    if (m.monthIndex < yearStart || m.monthIndex >= yearStart + 12) continue;
    step(m.toStateCode);
    const fromMonth = m.monthIndex - yearStart + 1;
    // Every move is kept, two in one month included.
    periods.push({ ...cur, fromMonth });
  }
  const allHome = periods.every((p) => p.stateCode === homeState && p.cityCode === homeCity);
  return allHome ? null : { periods };
}

// ── The write contract ─────────────────────────────────────────────────────

/** The one milestone type a destination state rides on. */
export const MOVE_MILESTONE_TYPE = "RELOCATION";

/**
 * A destination state rides only on a move, and names a jurisdiction — the contract the
 * milestone writers and the preview share (400, no words). `null` / `undefined` states
 * nothing. A code the engine has no row for (OR) is accepted: the move is saved and the
 * cautious rule says so.
 */
export function moveStateContractError(type: string | null | undefined, toStateCode: unknown): string | null {
  if (toStateCode === undefined || toStateCode === null) return null;
  if (
    typeof toStateCode !== "string" ||
    !/^[A-Z]{2}$/.test(toStateCode) ||
    findUsJurisdiction(toStateCode)?.code !== toStateCode
  ) {
    return "toStateCode must be a two-letter US state or DC code";
  }
  if (type !== MOVE_MILESTONE_TYPE) return "toStateCode rides only on a RELOCATION row";
  return null;
}
