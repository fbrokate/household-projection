/**
 * §1202 — The exclusion, the cap, the tiers and the states, dated.
 *
 * Whether shares ARE qualified small business stock is not ours to determine.
 */
import { anniversary, dayAfter, monthOnlyDate } from "./holding-period.js";
import { STATE_TAX_RULES, type FilingStatus } from "./tax-data.js";

/** The day these rules were read against their sources. */
export const SECTION_1202_VERIFIED_ON = "2026-10-09";

/** The Creating Small Business Jobs Act of 2010's enactment (Pub. L. 111-240). */
export const SBJA_2010_ENACTED = "2010-09-27";
/** P.L. 119-21's enactment — §1202's "applicable date". */
export const OBBBA_APPLICABLE_DATE = "2025-07-04";

export interface Section1202Tier {
  /** Years held (from the day after acquisition). */
  readonly years: number;
  /** The share of the gain excluded, 0–1. */
  readonly pct: number;
}

export interface Section1202Era {
  readonly id: "PRE_SBJA_2010" | "SBJA_2010" | "OBBBA_2025";
  /** Acquired strictly after this day (`null` = no lower bound). */
  readonly acquiredAfter: string | null;
  /** Acquired on or before this day (`null` = no upper bound). */
  readonly acquiredOnOrBefore: string | null;

  readonly computed: boolean;
  /**
   * The statute's words: `"more-than"` — met the day AFTER the anniversary; `"at-least"` — met
   * ON the anniversary.
   */
  readonly held: "more-than" | "at-least";
  readonly tiers: readonly Section1202Tier[];
  /** §1202(b)(4) — the dollar cap; MFS takes half (§1202(b)(3)). */
  readonly dollarCap: number;
  readonly source: string;
}

export const SECTION_1202_ERAS: readonly Section1202Era[] = [
  {
    id: "PRE_SBJA_2010",
    acquiredAfter: null,
    acquiredOnOrBefore: SBJA_2010_ENACTED,
    computed: false,
    held: "more-than",
    tiers: [],
    dollarCap: 10_000_000,
    // 50%/75% tiers with a 7% AMT preference — not computed in v1.
    source: "§1202(a)(1)–(3); §57(a)(7)",
  },
  {
    id: "SBJA_2010",
    acquiredAfter: SBJA_2010_ENACTED,
    acquiredOnOrBefore: OBBBA_APPLICABLE_DATE,
    computed: true,
    // §1202(a)(1)(A): "held for more than 5 years".
    held: "more-than",
    tiers: [{ years: 5, pct: 1 }],
    dollarCap: 10_000_000,
    // No AMT preference: §57(a)(7) as amended by P.L. 119-21 reaches only stock acquired on or
    // before 27 Sep 2010.
    source: "§1202(a)(1)(A), (a)(4), (b)(4)(A)",
  },
  {
    id: "OBBBA_2025",
    acquiredAfter: OBBBA_APPLICABLE_DATE,
    acquiredOnOrBefore: null,
    computed: true,
    // §1202(a)(1)(B), (a)(5): "held for at least 3 years" — the table's 3 / 4 / 5.
    held: "at-least",
    tiers: [
      { years: 3, pct: 0.5 },
      { years: 4, pct: 0.75 },
      { years: 5, pct: 1 },
    ],
    dollarCap: 15_000_000,
    // P.L. 119-21 §70431. The $15M's indexing after 2026 (§1202(b)(5)) is not applied — the
    // cautious side.
    source: "§1202(a)(1)(B), (a)(5), (b)(4)(B), (b)(5)",
  },
];

export function section1202EraOf(day: string): Section1202Era {
  return SECTION_1202_ERAS.find(
    (e) => (e.acquiredAfter == null || day > e.acquiredAfter) && (e.acquiredOnOrBefore == null || day <= e.acquiredOnOrBefore),
  )!;
}

/** The first day a tier of `years` is met, by the era's words. */
export function section1202TierFrom(era: Section1202Era, acquiredOn: string, years: number): string {
  const day = anniversary(acquiredOn, years);
  return era.held === "more-than" ? dayAfter(day) : day;
}

/** Where a sale stands on the tiers. */
export interface Section1202Standing {
  /** `null` when the acquisition date is unknown — no tier can be computed. */
  readonly era: Section1202Era["id"] | null;

  readonly computed: boolean;
  /** The share excluded at the sale, 0–1. */
  readonly pct: number;
  /** The dollar cap for this filing status. */
  readonly dollarCap: number;
  /** The next tier and the day it begins — `null` at 100% or when not computed. */
  readonly nextTier: { readonly pct: number; readonly from: string } | null;
}

/**
 * The tier a sale is in. `acquiredOn` is the STORED day (the first of its month when
 * `monthOnly`); `soldOn` a day. The regime is read on the FIRST day of a month-only date, the
 * tier clock on the LAST. MFS halves the dollar cap.
 */
export function section1202Standing(
  acquiredOn: string | null,
  monthOnly: boolean,
  soldOn: string,
  filingStatus: FilingStatus | null,
): Section1202Standing {
  if (acquiredOn == null) return { era: null, computed: false, pct: 0, dollarCap: 0, nextTier: null };
  const era = section1202EraOf(monthOnlyDate(acquiredOn, monthOnly, "first"));
  const clockFrom = monthOnlyDate(acquiredOn, monthOnly, "last");
  const dollarCap = filingStatus === "MARRIED_FILING_SEPARATELY" ? era.dollarCap / 2 : era.dollarCap;
  if (!era.computed) return { era: era.id, computed: false, pct: 0, dollarCap, nextTier: null };
  let pct = 0;
  let nextTier: Section1202Standing["nextTier"] = null;
  for (const t of era.tiers) {
    const from = section1202TierFrom(era, clockFrom, t.years);
    if (soldOn >= from) pct = t.pct;
    else if (nextTier == null) nextTier = { pct: t.pct, from };
  }
  return { era: era.id, computed: true, pct, dollarCap, nextTier };
}

export interface Section1202Sale {
  /** The gain, ≥ 0. */
  readonly gain: number;
  /** The adjusted basis of the shares sold (the 10× prong). */
  readonly basis: number;
  readonly pct: number;
  readonly dollarCap: number;
}

/** One sale, split into its three characters. `excluded + section1202Gain + longTerm = gain`. */
export interface Section1202Split {
  /** Out of gross income (and of AGI and NIIT). */
  readonly excluded: number;
  /** The 28%-rate class — the non-excluded part inside the cap. */
  readonly section1202Gain: number;
  /** Ordinary long-term gain — above the cap, or at a 0% tier. */
  readonly longTerm: number;
  /** The eligible gain taken into account (the cap's carry into later years). */
  readonly takenIntoAccount: number;
}

/**
 * The year's one cap. `priorTaken` is the eligible gain taken into account in EARLIER years of
 * the plan (the projection's carry). Returns one split per sale, in order.
 */
export function splitSection1202(sales: readonly Section1202Sale[], priorTaken: number): Section1202Split[] {
  const out: Section1202Split[] = sales.map((s) => ({
    excluded: 0,
    section1202Gain: 0,
    longTerm: Math.max(0, s.gain),
    takenIntoAccount: 0,
  }));
  const eligible = sales.map((_, i) => i).filter((i) => sales[i]!.pct > 0 && sales[i]!.gain > 0);
  if (eligible.length === 0) return out;
  const dollarCap = Math.min(...eligible.map((i) => sales[i]!.dollarCap));
  const basisSold = eligible.reduce((s, i) => s + Math.max(0, sales[i]!.basis), 0);
  let room = Math.max(Math.max(0, dollarCap - Math.max(0, priorTaken)), 10 * basisSold);
  // The cautious order: the lowest exclusion percentage takes the cap first.
  const order = [...eligible].sort((a, b) => sales[a]!.pct - sales[b]!.pct || a - b);
  for (const i of order) {
    const s = sales[i]!;
    const taken = Math.min(s.gain, room);
    room -= taken;
    const excluded = taken * s.pct;
    out[i] = { excluded, section1202Gain: taken - excluded, longTerm: s.gain - taken, takenIntoAccount: taken };
  }
  return out;
}

/** ── The states ────────────────────────────────────────────────────────── */

export type Section1202StateClass =

  | "NO_TAX_ON_GAIN"
  /** Washington: no income tax; its capital-gains excise is not computed — said. */
  | "EXCISE_NOT_COMPUTED"
  /** Verified: the state follows the exclusion (from `fromYear`). */
  | "CONFORMS"
  /** Verified: the state taxes the excluded gain — added back. */
  | "DOES_NOT_CONFORM"
  /** A partial or a state-specific rule, not computed — added back (an upper bound), named. */
  | "PARTIAL_UPPER_BOUND"
  /** Not verified — added back (an upper bound). The default. */
  | "UNVERIFIED";

export interface Section1202StateRow {
  readonly class: Section1202StateClass;
  /** `CONFORMS` only: the first tax year it conforms; earlier years add back. */
  readonly fromYear?: number;
  readonly source: string;
  readonly verifiedOn: string;
}

const V = SECTION_1202_VERIFIED_ON;
const noTax = (source: string): Section1202StateRow => ({ class: "NO_TAX_ON_GAIN", source, verifiedOn: V });

/** The state-conformity table. */
export const SECTION_1202_STATE_CONFORMITY: Readonly<Record<string, Section1202StateRow>> = {
  AK: noTax("no state income tax"),
  FL: noTax("no state income tax"),
  NV: noTax("no state income tax"),
  // NH taxes neither wages nor gains; its interest-and-dividends tax is repealed from 2025.
  NH: noTax("RSA 77 (repealed 2025)"),
  SD: noTax("no state income tax"),
  // TN's Hall tax was repealed from 2021.
  TN: noTax("Hall tax (repealed 2021)"),
  TX: noTax("no state income tax"),
  WY: noTax("no state income tax"),

  WA: { class: "EXCISE_NOT_COMPUTED", source: "RCW 82.87", verifiedOn: V },
  // Does not conform: the excluded gain is added back. FTB Pub. 1001 (2025) p. 10: "Federal
  // law allows deferral and exclusion under IRC Sections 1045 and 1202 … California law does
  // not conform" — "Enter the entire gain realized on Schedule D (540 or 540NR)".
  CA: { class: "DOES_NOT_CONFORM", source: "FTB Pub. 1001 (2025) p. 10; Cal. R&TC §18152", verifiedOn: "2026-10-27" },
  // PA does not follow the IRC (secondary).
  PA: { class: "DOES_NOT_CONFORM", source: "72 P.S. §7303", verifiedOn: V },
  // Does not conform (secondary). No engine row today.
  AL: { class: "DOES_NOT_CONFORM", source: "Ala. Code §40-18-14", verifiedOn: V },
  // Does not conform; its own §27-7-9(f)(10) exclusion is not computed (secondary). No engine
  // row.
  MS: { class: "DOES_NOT_CONFORM", source: "Miss. Code §27-7-15", verifiedOn: V },
  // Decouples for tax years ending on/after 31 Dec 2026 (secondary); earlier years unverified
  // — added back either way.
  IL: { class: "DOES_NOT_CONFORM", source: "IL SB 3019", verifiedOn: V },
  // Full add-back from 2026 (secondary). No engine row.
  OR: { class: "DOES_NOT_CONFORM", source: "OR SB 1507", verifiedOn: V },
  // Partial: 50% only, IRC as of 2024 (Act 35) — not computed, an upper bound. No engine row.
  HI: { class: "PARTIAL_UPPER_BOUND", source: "HRS §235-2.45", verifiedOn: V },
  // Its own rules — not computed, an upper bound.
  MA: { class: "PARTIAL_UPPER_BOUND", source: "M.G.L. c. 62", verifiedOn: V },
  // Adds back post-4 Jul 2025 stock only — not computed, an upper bound.
  ME: { class: "PARTIAL_UPPER_BOUND", source: "ME L.D. 2212", verifiedOn: V },
  // NJ — CONFORMS from 2026, on the chapter law.
  NJ: { class: "CONFORMS", fromYear: 2026, source: "P.L. 2025, c. 67 (N.J.S.A. 54A:6-34)", verifiedOn: "2026-10-27" },
  // NY — CONFORMS: New York AGI is federal AGI with the §612(b)/(c) modifications (Tax Law
  // §612(a)), and IT-225-I (2025)'s every addition (A-001 … A-901) names none for a §1202 gain
  // — the excluded gain never enters the NY (or NYC) base. Read on the 2025 form, so from
  // 2025; earlier years add back (the cautious side).
  NY: { class: "CONFORMS", fromYear: 2025, source: "N.Y. Tax Law §612(a); IT-225-I (2025)", verifiedOn: "2026-10-27" },
};

/** The row for a state. */
export function section1202StateRow(
  stateCode: string | null,
  table: Readonly<Record<string, Section1202StateRow>> = SECTION_1202_STATE_CONFORMITY,
): Section1202StateRow {
  if (stateCode == null) return noTax("no state on file");
  return (
    table[stateCode.toUpperCase()] ?? {
      class: "UNVERIFIED",
      source: "not verified",
      verifiedOn: V,
    }
  );
}

/**
 * The conformity add-back — the excluded gain the state's base (and its city's) takes back, in
 * `taxYear`. `0` for a verified conforming state and where nothing taxes the gain; the whole
 * excluded gain everywhere else.
 */
export function section1202StateAddBack(
  stateCode: string | null,
  taxYear: number,
  excludedGain: number,

  table: Readonly<Record<string, Section1202StateRow>> = SECTION_1202_STATE_CONFORMITY,
): number {
  if (!(excludedGain > 0)) return 0;
  const row = section1202StateRow(stateCode, table);
  switch (row.class) {
    case "NO_TAX_ON_GAIN":
    case "EXCISE_NOT_COMPUTED":
      return 0;
    case "CONFORMS":
      return taxYear >= (row.fromYear ?? Number.NEGATIVE_INFINITY) ? 0 : excludedGain;
    default:
      return excludedGain;
  }
}

export function section1202StateHasEngineRow(stateCode: string | null): boolean {
  return stateCode != null && STATE_TAX_RULES[stateCode.toUpperCase()] != null;
}

/** The placeholder keys a sale's state says, if any. */
export function section1202StateSaid(stateCode: string | null, taxYear: number): string[] {
  if (stateCode == null) return [];
  const row = section1202StateRow(stateCode);
  if (row.class === "NO_TAX_ON_GAIN") return [];
  if (row.class === "EXCISE_NOT_COMPUTED") return [SALE_SAID.waExcise];
  if (!section1202StateHasEngineRow(stateCode)) return [SALE_SAID.stateNoRow];
  if (row.class === "PARTIAL_UPPER_BOUND") return [SALE_SAID.statePartial];
  if (row.class === "UNVERIFIED") return [SALE_SAID.stateUnverified];
  if (row.class === "CONFORMS" && taxYear < (row.fromYear ?? Number.NEGATIVE_INFINITY)) return [SALE_SAID.stateUnverified];
  return [];
}

export const SALE_SAID = {
  noBasis: "sale.said.no_basis",

  noAcquiredDate: "sale.said.no_acquired_date",

  lotNotFound: "sale.said.lot_not_found",

  lossNotCounted: "sale.said.loss_not_counted",

  longTermFrom: "sale.said.long_term_from",

  nextTierFrom: "sale.said.next_tier_from",

  preSbja2010NotComputed: "sale.said.qsbs_pre_2010_not_computed",

  jointOneCap: "sale.said.qsbs_joint_one_cap",

  priorExclusionsAssumedNone: "sale.said.qsbs_prior_exclusions_none",

  capNotIndexed: "sale.said.qsbs_cap_not_indexed",

  stateUnverified: "sale.said.qsbs_state_unverified",

  statePartial: "sale.said.qsbs_state_partial",

  stateNoRow: "sale.said.state_not_computed",

  refusalSaleSharesExceedLot: "sale.refusal.sale_shares_exceed_lot",

  waExcise: "sale.said.wa_capital_gains_excise",

  notComputedSection1045: "sale.said.not_computed.s1045",
  notComputed280G: "sale.said.not_computed.s280g",
  notComputedEspp: "sale.said.not_computed.espp",
  notComputedImputedInterest: "sale.said.not_computed.imputed_interest",
  notComputed453A: "sale.said.not_computed.s453a",
  notComputed1202h4: "sale.said.not_computed.s1202h4",
  notComputedGifting: "sale.said.not_computed.gifting",
  notComputedRsuFicaTiming: "sale.said.not_computed.rsu_fica_timing",
  notComputedForm3921Import: "sale.said.not_computed.form3921_import",

  notComputedKeptVestLot: "sale.said.not_computed.kept_vest_lot",
} as const;
