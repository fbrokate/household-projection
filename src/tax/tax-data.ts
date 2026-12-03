/**
 * EXAMPLE INPUT. These are published US federal, state and city tax figures for the years named
 * on each row (IRS revenue procedures, the Internal Revenue Code, and state statutes and
 * instructions cited beside the figure). They go out of date every year and are not tax advice.
 * Verify every row you rely on, or replace the table.
 */

/**
 * Tax Data — Single source of truth for all US tax rules.
 *
 * Updated annually when IRS publishes inflation adjustments (typically October). For future
 * projection years, thresholds are inflated by CPI from the latest year.
 *
 * Coverage: Federal income tax, FICA, NIIT, capital gains, Social Security taxation, RMDs, and
 * state income tax for 25 states.
 */

// ── Filing status ──

export type FilingStatus =
  | "SINGLE"
  | "MARRIED_FILING_JOINTLY"
  | "MARRIED_FILING_SEPARATELY"
  | "HEAD_OF_HOUSEHOLD"
  | "QUALIFYING_WIDOW";

// ── Federal Income Tax Brackets ──

export interface TaxBracket {
  min: number;
  max: number; // Infinity for the top bracket
  rate: number; // e.g. 0.10 for 10%
}

/** 2024 federal income tax brackets (ordinary income). */
export const FEDERAL_BRACKETS: Record<FilingStatus, TaxBracket[]> = {
  SINGLE: [
    { min: 0, max: 11600, rate: 0.10 },
    { min: 11600, max: 47150, rate: 0.12 },
    { min: 47150, max: 100525, rate: 0.22 },
    { min: 100525, max: 191950, rate: 0.24 },
    { min: 191950, max: 243725, rate: 0.32 },
    { min: 243725, max: 609350, rate: 0.35 },
    { min: 609350, max: Infinity, rate: 0.37 },
  ],
  MARRIED_FILING_JOINTLY: [
    { min: 0, max: 23200, rate: 0.10 },
    { min: 23200, max: 94300, rate: 0.12 },
    { min: 94300, max: 201050, rate: 0.22 },
    { min: 201050, max: 383900, rate: 0.24 },
    { min: 383900, max: 487450, rate: 0.32 },
    { min: 487450, max: 731200, rate: 0.35 },
    { min: 731200, max: Infinity, rate: 0.37 },
  ],
  MARRIED_FILING_SEPARATELY: [
    { min: 0, max: 11600, rate: 0.10 },
    { min: 11600, max: 47150, rate: 0.12 },
    { min: 47150, max: 100525, rate: 0.22 },
    { min: 100525, max: 191950, rate: 0.24 },
    { min: 191950, max: 243725, rate: 0.32 },
    { min: 243725, max: 365600, rate: 0.35 },
    { min: 365600, max: Infinity, rate: 0.37 },
  ],
  HEAD_OF_HOUSEHOLD: [
    { min: 0, max: 16550, rate: 0.10 },
    { min: 16550, max: 63100, rate: 0.12 },
    { min: 63100, max: 100500, rate: 0.22 },
    { min: 100500, max: 191950, rate: 0.24 },
    { min: 191950, max: 243700, rate: 0.32 },
    { min: 243700, max: 609350, rate: 0.35 },
    { min: 609350, max: Infinity, rate: 0.37 },
  ],
  QUALIFYING_WIDOW: [
    { min: 0, max: 23200, rate: 0.10 },
    { min: 23200, max: 94300, rate: 0.12 },
    { min: 94300, max: 201050, rate: 0.22 },
    { min: 201050, max: 383900, rate: 0.24 },
    { min: 383900, max: 487450, rate: 0.32 },
    { min: 487450, max: 731200, rate: 0.35 },
    { min: 731200, max: Infinity, rate: 0.37 },
  ],
};

// ── 2025 Federal Income Tax Brackets (IRS Rev. Proc. 2024-40) ──

/** 2025 federal income tax brackets (ordinary income). */
export const FEDERAL_BRACKETS_2025: Record<FilingStatus, TaxBracket[]> = {
  SINGLE: [
    { min: 0, max: 11925, rate: 0.10 },
    { min: 11925, max: 48475, rate: 0.12 },
    { min: 48475, max: 103350, rate: 0.22 },
    { min: 103350, max: 197300, rate: 0.24 },
    { min: 197300, max: 250525, rate: 0.32 },
    { min: 250525, max: 626350, rate: 0.35 },
    { min: 626350, max: Infinity, rate: 0.37 },
  ],
  MARRIED_FILING_JOINTLY: [
    { min: 0, max: 23850, rate: 0.10 },
    { min: 23850, max: 96950, rate: 0.12 },
    { min: 96950, max: 206700, rate: 0.22 },
    { min: 206700, max: 394600, rate: 0.24 },
    { min: 394600, max: 501050, rate: 0.32 },
    { min: 501050, max: 751600, rate: 0.35 },
    { min: 751600, max: Infinity, rate: 0.37 },
  ],
  MARRIED_FILING_SEPARATELY: [
    { min: 0, max: 11925, rate: 0.10 },
    { min: 11925, max: 48475, rate: 0.12 },
    { min: 48475, max: 103350, rate: 0.22 },
    { min: 103350, max: 197300, rate: 0.24 },
    { min: 197300, max: 250525, rate: 0.32 },
    { min: 250525, max: 375800, rate: 0.35 },
    { min: 375800, max: Infinity, rate: 0.37 },
  ],
  HEAD_OF_HOUSEHOLD: [
    { min: 0, max: 17000, rate: 0.10 },
    { min: 17000, max: 64850, rate: 0.12 },
    { min: 64850, max: 103350, rate: 0.22 },
    { min: 103350, max: 197300, rate: 0.24 },
    { min: 197300, max: 250500, rate: 0.32 },
    { min: 250500, max: 626350, rate: 0.35 },
    { min: 626350, max: Infinity, rate: 0.37 },
  ],
  QUALIFYING_WIDOW: [
    { min: 0, max: 23850, rate: 0.10 },
    { min: 23850, max: 96950, rate: 0.12 },
    { min: 96950, max: 206700, rate: 0.22 },
    { min: 206700, max: 394600, rate: 0.24 },
    { min: 394600, max: 501050, rate: 0.32 },
    { min: 501050, max: 751600, rate: 0.35 },
    { min: 751600, max: Infinity, rate: 0.37 },
  ],
};

/** 2026 federal income tax brackets (ordinary income). */
export const FEDERAL_BRACKETS_2026: Record<FilingStatus, TaxBracket[]> = {
  SINGLE: [
    { min: 0, max: 12400, rate: 0.10 },
    { min: 12400, max: 50400, rate: 0.12 },
    { min: 50400, max: 105700, rate: 0.22 },
    { min: 105700, max: 201775, rate: 0.24 },
    { min: 201775, max: 256225, rate: 0.32 },
    { min: 256225, max: 640600, rate: 0.35 },
    { min: 640600, max: Infinity, rate: 0.37 },
  ],
  MARRIED_FILING_JOINTLY: [
    { min: 0, max: 24800, rate: 0.10 },
    { min: 24800, max: 100800, rate: 0.12 },
    { min: 100800, max: 211400, rate: 0.22 },
    { min: 211400, max: 403550, rate: 0.24 },
    { min: 403550, max: 512450, rate: 0.32 },
    { min: 512450, max: 768700, rate: 0.35 },
    { min: 768700, max: Infinity, rate: 0.37 },
  ],
  MARRIED_FILING_SEPARATELY: [
    { min: 0, max: 12400, rate: 0.10 },
    { min: 12400, max: 50400, rate: 0.12 },
    { min: 50400, max: 105700, rate: 0.22 },
    { min: 105700, max: 201775, rate: 0.24 },
    { min: 201775, max: 256225, rate: 0.32 },
    { min: 256225, max: 384350, rate: 0.35 },
    { min: 384350, max: Infinity, rate: 0.37 },
  ],
  HEAD_OF_HOUSEHOLD: [
    { min: 0, max: 17700, rate: 0.10 },
    { min: 17700, max: 67450, rate: 0.12 },
    { min: 67450, max: 105700, rate: 0.22 },
    { min: 105700, max: 201750, rate: 0.24 },
    { min: 201750, max: 256200, rate: 0.32 },
    { min: 256200, max: 640600, rate: 0.35 },
    { min: 640600, max: Infinity, rate: 0.37 },
  ],
  QUALIFYING_WIDOW: [
    { min: 0, max: 24800, rate: 0.10 },
    { min: 24800, max: 100800, rate: 0.12 },
    { min: 100800, max: 211400, rate: 0.22 },
    { min: 211400, max: 403550, rate: 0.24 },
    { min: 403550, max: 512450, rate: 0.32 },
    { min: 512450, max: 768700, rate: 0.35 },
    { min: 768700, max: Infinity, rate: 0.37 },
  ],
};

// ── Standard Deduction (2024) ──

export const STANDARD_DEDUCTION: Record<FilingStatus, number> = {
  SINGLE: 14600,
  MARRIED_FILING_JOINTLY: 29200,
  MARRIED_FILING_SEPARATELY: 14600,
  HEAD_OF_HOUSEHOLD: 21900,
  QUALIFYING_WIDOW: 29200,
};

/** Standard deduction for 2025, as amended by the OBBBA. */
export const STANDARD_DEDUCTION_2025: Record<FilingStatus, number> = {
  SINGLE: 15750,
  MARRIED_FILING_JOINTLY: 31500,
  MARRIED_FILING_SEPARATELY: 15750,
  HEAD_OF_HOUSEHOLD: 23625,
  QUALIFYING_WIDOW: 31500,
};

/** Standard deduction for 2026. */
export const STANDARD_DEDUCTION_2026: Record<FilingStatus, number> = {
  SINGLE: 16100,
  MARRIED_FILING_JOINTLY: 32200,
  MARRIED_FILING_SEPARATELY: 16100,
  HEAD_OF_HOUSEHOLD: 24150,
  QUALIFYING_WIDOW: 32200,
};

// ── Long-Term Capital Gains Brackets (2024) ──

export const CAPITAL_GAINS_BRACKETS: Record<FilingStatus, TaxBracket[]> = {
  SINGLE: [
    { min: 0, max: 47025, rate: 0.00 },
    { min: 47025, max: 518900, rate: 0.15 },
    { min: 518900, max: Infinity, rate: 0.20 },
  ],
  MARRIED_FILING_JOINTLY: [
    { min: 0, max: 94050, rate: 0.00 },
    { min: 94050, max: 583750, rate: 0.15 },
    { min: 583750, max: Infinity, rate: 0.20 },
  ],
  MARRIED_FILING_SEPARATELY: [
    { min: 0, max: 47025, rate: 0.00 },
    { min: 47025, max: 291850, rate: 0.15 },
    { min: 291850, max: Infinity, rate: 0.20 },
  ],
  HEAD_OF_HOUSEHOLD: [
    { min: 0, max: 63000, rate: 0.00 },
    { min: 63000, max: 551350, rate: 0.15 },
    { min: 551350, max: Infinity, rate: 0.20 },
  ],
  QUALIFYING_WIDOW: [
    { min: 0, max: 94050, rate: 0.00 },
    { min: 94050, max: 583750, rate: 0.15 },
    { min: 583750, max: Infinity, rate: 0.20 },
  ],
};

// ── Long-Term Capital Gains Brackets (2025 — IRS Rev. Proc. 2024-40) ──

export const CAPITAL_GAINS_BRACKETS_2025: Record<FilingStatus, TaxBracket[]> = {
  SINGLE: [
    { min: 0, max: 48350, rate: 0.00 },
    { min: 48350, max: 533400, rate: 0.15 },
    { min: 533400, max: Infinity, rate: 0.20 },
  ],
  MARRIED_FILING_JOINTLY: [
    { min: 0, max: 96700, rate: 0.00 },
    { min: 96700, max: 600050, rate: 0.15 },
    { min: 600050, max: Infinity, rate: 0.20 },
  ],
  MARRIED_FILING_SEPARATELY: [
    { min: 0, max: 48350, rate: 0.00 },
    { min: 48350, max: 300000, rate: 0.15 },
    { min: 300000, max: Infinity, rate: 0.20 },
  ],
  HEAD_OF_HOUSEHOLD: [
    { min: 0, max: 64750, rate: 0.00 },
    { min: 64750, max: 566700, rate: 0.15 },
    { min: 566700, max: Infinity, rate: 0.20 },
  ],
  QUALIFYING_WIDOW: [
    { min: 0, max: 96700, rate: 0.00 },
    { min: 96700, max: 600050, rate: 0.15 },
    { min: 600050, max: Infinity, rate: 0.20 },
  ],
};

/** Long-term capital gain / qualified dividend brackets for 2026. */
export const CAPITAL_GAINS_BRACKETS_2026: Record<FilingStatus, TaxBracket[]> = {
  SINGLE: [
    { min: 0, max: 49450, rate: 0.00 },
    { min: 49450, max: 545500, rate: 0.15 },
    { min: 545500, max: Infinity, rate: 0.20 },
  ],
  MARRIED_FILING_JOINTLY: [
    { min: 0, max: 98900, rate: 0.00 },
    { min: 98900, max: 613700, rate: 0.15 },
    { min: 613700, max: Infinity, rate: 0.20 },
  ],
  MARRIED_FILING_SEPARATELY: [
    { min: 0, max: 49450, rate: 0.00 },
    { min: 49450, max: 306850, rate: 0.15 },
    { min: 306850, max: Infinity, rate: 0.20 },
  ],
  HEAD_OF_HOUSEHOLD: [
    { min: 0, max: 66200, rate: 0.00 },
    { min: 66200, max: 579600, rate: 0.15 },
    { min: 579600, max: Infinity, rate: 0.20 },
  ],

  QUALIFYING_WIDOW: [
    { min: 0, max: 98900, rate: 0.00 },
    { min: 98900, max: 613700, rate: 0.15 },
    { min: 613700, max: Infinity, rate: 0.20 },
  ],
};

// ── Net Investment Income Tax (NIIT) ──

/** 3.8% surtax on net investment income above these AGI thresholds. */
export const NIIT_RATE = 0.038;
export const NIIT_THRESHOLD: Record<FilingStatus, number> = {
  SINGLE: 200000,
  MARRIED_FILING_JOINTLY: 250000,
  MARRIED_FILING_SEPARATELY: 125000,
  HEAD_OF_HOUSEHOLD: 200000,
  QUALIFYING_WIDOW: 250000,
};

// ── FICA (Social Security + Medicare) ──

export const FICA = {
  /** Social Security rate (employee share). */
  ssRate: 0.062,
  /** Social Security wage base for 2024. Grows ~3%/yr. */
  ssWageBase: 168600,
  /** Medicare rate (employee share). */
  medicareRate: 0.0145,
  /** Additional Medicare Tax rate above threshold. */
  additionalMedicareRate: 0.009,
  /**
   * Additional Medicare Tax threshold by filing status — Form 8959 line 5 = line 9, one figure
   * per return for Part I (§3101(b)(2)) and Part II (§1401(b)(2)): joint 250,000 · separate
   * 125,000 · "any other case" 200,000. Statutory, NEVER indexed.
   *
   * A qualifying surviving spouse does not file a joint return, so it is "any
   * other case": 200,000 (the Form 8959 instructions list it with single and head of
   * household). This row read 250,000. NIIT's surviving-spouse 250,000 IS right (§1411(b)(1)
   * names it) — do not "fix" it by analogy.
   */
  additionalMedicareThreshold: {
    SINGLE: 200000,
    MARRIED_FILING_JOINTLY: 250000,
    MARRIED_FILING_SEPARATELY: 125000,
    HEAD_OF_HOUSEHOLD: 200000,
    QUALIFYING_WIDOW: 200000,
  } as Record<FilingStatus, number>,
};

// ── Self-Employment Tax ──

export const SELF_EMPLOYMENT = {
  /** Combined SS + Medicare rate (both halves). */
  ssCombinedRate: 0.124,
  medicareCombinedRate: 0.029,
  /** 92.35% of SE income is subject to SE tax. */
  taxablePercentage: 0.9235,
  /** 50% of SE tax is deductible from gross income. */
  deductionPercentage: 0.5,
};

// ── Social Security Benefit Taxation ──

/**
 * Provisional income thresholds for taxing Social Security benefits. Below low: 0% taxable.
 * Between low and high: 50% taxable. Above high: 85% taxable.
 */
export const SS_TAXATION_THRESHOLDS: Record<FilingStatus, { low: number; high: number }> = {
  SINGLE: { low: 25000, high: 34000 },
  MARRIED_FILING_JOINTLY: { low: 32000, high: 44000 },
  MARRIED_FILING_SEPARATELY: { low: 0, high: 0 }, // 85% always taxable if filing separately
  HEAD_OF_HOUSEHOLD: { low: 25000, high: 34000 },
  QUALIFYING_WIDOW: { low: 32000, high: 44000 },
};

// ── Required Minimum Distributions (RMDs) ──

/**
 * ── The RMD applicable age is a function of BIRTH YEAR, not a constant ───────
 *
 * This block replaced `export const RMD_START_AGE = 73`, a flat literal commented *"SECURE 2.0
 * Act"* — the one assumption in the register that named its statutory authority, and the one
 * that got the authority wrong.
 */

/** Applicable age for those born before `RMD_AGE_75_FIRST_BIRTH_YEAR`. */
export const RMD_APPLICABLE_AGE_PRE_1960 = 73;

/** Applicable age for those born in `RMD_AGE_75_FIRST_BIRTH_YEAR` or later. */
export const RMD_APPLICABLE_AGE_POST_1959 = 75;

/** The first birth year whose applicable age is 75. SECURE 2.0 §107(b). */
export const RMD_AGE_75_FIRST_BIRTH_YEAR = 1960;

/**
 * The age at which this individual's required minimum distributions begin.
 *
 * Throws on an unknown birth year rather than defaulting.
 */
export function rmdApplicableAge(birthYear: number): number {
  if (!Number.isFinite(birthYear)) {
    throw new RangeError(
      "rmdApplicableAge: birth year is required and must be finite. " +
        "The RMD applicable age steps with year of birth (SECURE 2.0 §107); " +
        "there is no age to return for a household whose birth year we do not know.",
    );
  }
  return birthYear >= RMD_AGE_75_FIRST_BIRTH_YEAR
    ? RMD_APPLICABLE_AGE_POST_1959
    : RMD_APPLICABLE_AGE_PRE_1960;
}

/** Early withdrawal penalty age. */
export { EARLY_WITHDRAWAL_PENALTY_AGE } from "../common/retirement-age.js";

/**
 * Uniform Lifetime Table (IRS Publication 590-B). Maps age → distribution period (divisor).
 * RMD = account balance / distribution period.
 */
export const RMD_TABLE: Record<number, number> = {
  72: 27.4, 73: 26.5, 74: 25.5, 75: 24.6, 76: 23.7, 77: 22.9,
  78: 22.0, 79: 21.1, 80: 20.2, 81: 19.4, 82: 18.5, 83: 17.7,
  84: 16.8, 85: 16.0, 86: 15.2, 87: 14.4, 88: 13.7, 89: 12.9,
  90: 12.2, 91: 11.5, 92: 10.8, 93: 10.1, 94: 9.5, 95: 8.9,
  96: 8.4, 97: 7.8, 98: 7.3, 99: 6.8, 100: 6.4, 101: 6.0,
  102: 5.6, 103: 5.2, 104: 4.9, 105: 4.6, 106: 4.3, 107: 4.1,
  108: 3.9, 109: 3.7, 110: 3.5, 111: 3.4, 112: 3.3, 113: 3.1,
  114: 3.0, 115: 2.9, 116: 2.8, 117: 2.7, 118: 2.5, 119: 2.3,
  120: 2.0,
};

/**
 * The youngest and oldest ages the Uniform Lifetime Table publishes.
 *
 * DERIVED from `RMD_TABLE`, never hand-written. A literal `72` or `120` beside the table is a
 * second answer to a question the table already answers, and it goes stale the first time a
 * row is added.
 */
const RMD_TABLE_AGES: number[] = Object.keys(RMD_TABLE)
  .map(Number)
  .sort((a, b) => a - b);

export const RMD_TABLE_MIN_AGE = RMD_TABLE_AGES[0];
export const RMD_TABLE_MAX_AGE = RMD_TABLE_AGES[RMD_TABLE_AGES.length - 1];

/**
 * The Uniform Lifetime Table divisor for an age, or `null` when the table cannot answer.
 *
 * This replaces `RMD_TABLE[age] ?? RMD_TABLE[120] ?? 6.4`. That chain named `6.4` as its last
 * resort, which is the age-100 divisor — so a lookup that fell all the way through would have
 * distributed 1/6.4 of the pool, roughly a third of the age-120 rate, and called it a required
 * minimum.
 *
 * The two real edges, handled explicitly.
 */
export function rmdDivisor(age: number): number | null {
  if (!Number.isFinite(age)) return null;
  const wholeAge = Math.floor(age);
  if (wholeAge < RMD_TABLE_MIN_AGE) return null;
  return RMD_TABLE[Math.min(wholeAge, RMD_TABLE_MAX_AGE)] ?? null;
}

// ── State Income Tax Rules ──

export type StateTaxType = "none" | "flat" | "progressive";

/**
 * State capital-gains treatment — a parameterized discriminated union.
 *
 * Replaces the former param-less `CapitalGainsTreatment` enum, which could record THAT a state
 * excluded/reduced LTCG but had nowhere to store By how much, at WHAT rate, or against WHICH
 * assets. Each mode now carries the value(s) the engine needs.
 *
 * - `ordinary`            — LTCG taxed identically to ordinary income (no adjustment).
 * - `excludePct`          — a fixed fraction of LTCG is excluded from state taxable
 *                           income. `assetScope` carries carve-outs where the exclusion
 *                           does NOT reach marketable securities (VT excludes publicly
 *                           traded stock; ID's deduction is real-property only) — in those
 *                           scopes the engine treats LTCG as ordinary for brokerage holdings.
 * - `preferentialRate`    — LTCG is taxed at a separate flat rate (e.g. MT's LTCG schedule).
 * - `flatCap`             — LTCG is taxed at the LESSER of its marginal rate and `maxRate`
 *                           (an alternative-tax cap form, e.g. HI's 7.25% LTCG cap).
 */
export type CapGainsRule =
  | { mode: "ordinary" }
  | { mode: "excludePct"; pct: number; assetScope?: "all" | "realPropertyOnly" | "excludesSecurities" }
  | { mode: "preferentialRate"; rate: number }
  | { mode: "flatCap"; maxRate: number };

/**
 * Conformity base — what income figure the state starts its tax from.
 *
 * The engine historically assumed every state derives from federal AGI. That is wrong for
 * several states; this flag lets each state declare its base. ABSENT = `federalAGI` (today's
 * behavior — preserves every current state).
 *
 * - `federalAGI` / absent — base = federal AGI, then the engine subtracts the state's own
 *   standard deduction (current behavior).
 * - `federalTaxableIncome` (ND/CO/SC) — the federal standard deduction is already absorbed
 *   upstream in federal taxable income. Starting from federal AGI and subtracting a state
 *   std deduction would DOUBLE-COUNT a deduction. So the engine starts from FEDERAL TAXABLE
 *   INCOME and does NOT subtract its own state std deduction.
 * - `ownClasses` (PA 8-class, NJ categories) — these states do not derive from any federal
 *   base; they assemble income from their own statutory classes. There is NO generic
 *   computation for this. A state declaring `ownClasses` MUST take a state-specific path
 *   that does not exist yet. No state
 *   declares it today.
 */
export type ConformityBase = "federalAGI" | "federalTaxableIncome" | "ownClasses";

/**
 * Sub-state county income-tax layer — e.g. MD county "piggyback" (2.25–3.30%) and IN county
 * LIT (0.5–2.95%). Distinct from the NYC `CityTaxRule` path.
 *
 * The household's county is NOT an engine input today, so the consumer applies `defaultRate`.
 */
export interface LocalTaxRule {
  kind: "county";
  rateByCounty: Record<string, number>;
  defaultRate: number;
}

/**
 * State alternative-minimum-tax flag — CA 7% (Sched P), MN 6.75%, ME.
 *
 * DORMANT SEAM. Computing state AMT requires state AMTI (the ISO bargain element), which comes
 * from the Track-1 ISO-AMT arc that is NOT built yet (the federal ISO preference is hardcoded
 * to 0 in tax-engine.ts today).
 */
export interface StateAMTRule {
  rate: number;
}

/**
 * Millionaire/high-income flat SURTAX add-on — CA 1% MHS >$1M, MA 4% >$1.083M, MN 1% >$1M.
 * Levied as a flat rate on the income ABOVE a threshold, on top of the regular bracket/flat
 * tax — NOT a top bracket.
 *
 * Consumer: add `rate · max(0, baseAmount − threshold)`, where `baseAmount` is the state
 * taxable income (`base:"taxableIncome"`) or federal AGI (`base:"agi"`). The threshold is
 * applied AS GIVEN — it does NOT double for MFJ (CA's MHS is the same $1M all statuses), and
 * it is NOT indexed for years past `TAX_DATA_LATEST_YEAR` (CA's R&TC §17043 threshold is
 * statutory). A state whose threshold indexes (MA) needs an `indexed` flag here before it
 * declares `surtax`. Declared by CA since CA-TABLE.
 */
export interface SurtaxRule {
  rate: number;
  threshold: number;
  base: "taxableIncome" | "agi";
}

/**
 * A per-person EXEMPTION CREDIT, subtracted from the bracket tax and phased out against
 * federal AGI.
 *
 * Consumer: `count = 2` for MFJ / qualifying surviving spouse, else 1; `steps = ceil(max(0,
 * federalAGI − phaseOutAgi[group]) ÷ step)` (`stepMfs` for MFS); `credit = max(0, count ×
 * perExemption − count × steps × reductionPerStep)`; tax = max(0, bracketTax − credit). The
 * credit never reaches the surtax (Form 540 line 33 is floored at 0 before line 62 is added).
 *
 * Indexing past `TAX_DATA_LATEST_YEAR`: `perExemption` and the three AGI thresholds index like
 * the brackets (rounded to the dollar, `inflateToYear`); `reductionPerStep`, `step` and
 * `stepMfs` are statutory and do not.
 */
export interface ExemptionCreditRule {
  perExemption: number;
  /** Federal AGI above which each credit is reduced, by filing-status group. */
  phaseOutAgi: { single: number; mfj: number; hoh: number };
  /** The reduction per credit for each step (or fraction of one) above the threshold. */
  reductionPerStep: number;
  /** The AGI step for every status but MFS. */
  step: number;
  /** The AGI step for married filing separately. */
  stepMfs: number;
}

/** The filing-status groups a state schedules separately. */
export type StateScheduleGroup = "SINGLE" | "MFJ" | "HOH";

/**
 * A rate schedule a state's law enacts for later years.
 *
 * A row's own `brackets` / `mfjBrackets` / `hohBrackets` are the law of `TAX_DATA_LATEST_YEAR`
 * and every year before it. When the statute already fixes a later year's schedule — New
 * York's Ch. 59 L.2025 Part A cut 2026's rates and again 2027's, and drops the top three
 * brackets after 2032 (Tax Law §601(a)–(c)) — that year reads the statute, never a CPI roll of
 * an older year.
 */
export interface EnactedStateSchedule {
  /** The first tax year this schedule governs. */
  readonly fromYear: number;
  readonly brackets: TaxBracket[];
  readonly mfjBrackets?: TaxBracket[];
  readonly hohBrackets?: TaxBracket[];

  readonly source: string;
}

/**
 * A flat state's rate by YEAR, as its statute enacts it. A flat rate is a statutory
 * percentage, never CPI-rolled; when the law steps it down year by year (North Carolina,
 * N.C.G.S. §105-153.7), each year reads its own rate. A year reads the latest entry whose
 * `fromYear` ≤ the year; a year before the first entry reads the row's `flatRate`. Ascending
 * by `fromYear`.
 */
export interface EnactedFlatRate {
  /** The first tax year this rate governs. */
  readonly fromYear: number;
  readonly rate: number;
  /** The statute that enacts it. */
  readonly source: string;
}

export interface PersonalExemptionRule {
  /** For the filer, and again for a joint spouse. */
  readonly perFiler: number;
  /** For each dependent the household states (the engine's `TaxDependents`, both ages). */
  readonly perDependent: number;
  readonly source: string;
}

export interface StateTaxRule {
  name: string;
  type: StateTaxType;
  /**
   * Whether the state's dollar figures move with CPI past `TAX_DATA_LATEST_YEAR`. ABSENT =
   * `true` — the brackets and the standard deduction roll at the plan's CPI, today's behavior
   * for every state not read on this question.
   *
   * `false` — the bands, the standard deduction and the exemptions are statutory dollars the
   * state's law does not index (New York, Tax Law §601 and §614; New Jersey, N.J.S.A. 54A:2-1
   * and 54A:3-1).
   */
  indexed?: boolean;
  /** Later years' schedules the statute already fixes. See `EnactedStateSchedule`. */
  enactedSchedules?: readonly EnactedStateSchedule[];
  /** Explicit head-of-household schedule. */
  hohBrackets?: TaxBracket[];
  /** Head-of-household standard deduction. ABSENT → the single figure. */
  hohStandardDeduction?: number;

  personalExemptions?: PersonalExemptionRule;
  /**
   * A flat state's rate — for every year before the first of `enactedFlatRates`, when it has
   * them.
   */
  flatRate?: number;
  /** A flat state's rate BY YEAR, as its statute enacts it. See `EnactedFlatRate`. */
  enactedFlatRates?: readonly EnactedFlatRate[];
  brackets?: TaxBracket[]; // Uses single-filer brackets; MFJ typically doubles thresholds
  mfjMultiplier?: number; // Multiplier for bracket thresholds when MFJ (default 2)
  /**
   * Explicit MFJ bracket schedule for states whose MFJ table is NOT a clean multiple of the
   * single schedule (e.g. VT, WI). When present, it is used DIRECTLY for MFJ filers —
   * `mfjMultiplier` is NOT applied. Keep `mfjMultiplier` for the genuine-2× and genuine-1×
   * states.
   */
  mfjBrackets?: TaxBracket[];
  standardDeduction?: number;
  mfjStandardDeduction?: number;
  capGains: CapGainsRule;
  /**
   * What income figure the state derives its tax from. ABSENT = `federalAGI` (today's
   * behavior). See `ConformityBase`.
   */
  conformityBase?: ConformityBase;
  /** Sub-state county income-tax layer. See `LocalTaxRule`. */
  localTax?: LocalTaxRule;
  /** State AMT — DORMANT SEAM. See `StateAMTRule`. */
  stateAMT?: StateAMTRule;
  /** Millionaire flat-surtax add-on. See `SurtaxRule`. */
  surtax?: SurtaxRule;
  /** Per-person exemption credit with an AGI phase-out (CA-TABLE). See `ExemptionCreditRule`. */
  exemptionCredit?: ExemptionCreditRule;
}

/** A schedule from its band floors and one rate per band; the last band is open-ended. */
function onBands(floors: readonly number[], rates: readonly number[]): TaxBracket[] {
  return rates.map((rate, i) => ({
    min: floors[i]!,
    max: i + 1 < rates.length ? floors[i + 1]! : Infinity,
    rate,
  }));
}

/**
 * New York's band floors by filing-status group — Tax Law §601(a) married joint and surviving
 * spouse, (b) head of household, (c) unmarried and married separately. Unchanged TY2023–2032
 * and unindexed; after 2032 the schedule stops at the seventh floor.
 */
const NY_FLOORS: Readonly<Record<StateScheduleGroup, readonly number[]>> = {
  SINGLE: [0, 8500, 11700, 13900, 80650, 215400, 1077550, 5_000_000, 25_000_000],
  MFJ: [0, 17150, 23600, 27900, 161550, 323200, 2155350, 5_000_000, 25_000_000],
  HOH: [0, 12800, 17650, 20900, 107650, 269300, 1616450, 5_000_000, 25_000_000],
};

/** New York's rates, one per band, by the years the statute fixes them (§601(a)–(c)). */
const NY_RATES = {
  /** TY2023–2025 — IT-201-I (2025) p. 33. */
  TY2023: [0.04, 0.045, 0.0525, 0.055, 0.06, 0.0685, 0.0965, 0.103, 0.109],
  /** TY2026 — Ch. 59 L.2025 Part A; IT-2105-I (2026) p. 10. */
  TY2026: [0.039, 0.044, 0.0515, 0.054, 0.059, 0.0685, 0.0965, 0.103, 0.109],
  /** TY2027–2032 — §601(a)(1)(viii) and its (b)/(c) twins. */
  TY2027: [0.038, 0.043, 0.0505, 0.053, 0.058, 0.0685, 0.0965, 0.103, 0.109],
  /** TY2033 on — §601(a)(1)(ix) and its (b)/(c) twins: 8.82% above the 6.85% band. */
  TY2033: [0.038, 0.043, 0.0505, 0.053, 0.058, 0.0685, 0.0882],
} as const;

/** New Jersey Table A — single, married/CU separate (NJ-1040 instructions (2025) p. 63). */
const NJ_TABLE_A: TaxBracket[] = [
  { min: 0, max: 20000, rate: 0.014 },
  { min: 20000, max: 35000, rate: 0.0175 },
  { min: 35000, max: 40000, rate: 0.035 },
  { min: 40000, max: 75000, rate: 0.05525 },
  { min: 75000, max: 500000, rate: 0.0637 },
  { min: 500000, max: 1000000, rate: 0.0897 },
  { min: 1000000, max: Infinity, rate: 0.1075 },
];

/** New Jersey Table B — married/CU joint, head of household, qualifying widow(er) (p. 63). */
const NJ_TABLE_B: TaxBracket[] = [
  { min: 0, max: 20000, rate: 0.014 },
  { min: 20000, max: 50000, rate: 0.0175 },
  { min: 50000, max: 70000, rate: 0.0245 },
  { min: 70000, max: 80000, rate: 0.035 },
  { min: 80000, max: 150000, rate: 0.05525 },
  { min: 150000, max: 500000, rate: 0.0637 },
  { min: 500000, max: 1000000, rate: 0.0897 },
  { min: 1000000, max: Infinity, rate: 0.1075 },
];

/**
 * State income-tax rules — 25 rows: nine states with no wage income tax, nine flat, and seven
 * progressive (`us-jurisdictions.ts` offers all 51; a state with no row computes no tax and
 * says so). Each row's year is its own comment: California (CA-TABLE) is TY2025, New York and
 * New Jersey are at the law for every year their statutes fix, each read on the state's own
 * text; most other rows are older and unread.
 *
 * A year past `TAX_DATA_LATEST_YEAR` rolls a row at the plan's CPI unless the row says
 * `indexed: false` — right for an indexed state only.
 */
export const STATE_TAX_RULES: Record<string, StateTaxRule> = {
  // ── No income tax states ──
  TX: { name: "Texas", type: "none", capGains: { mode: "ordinary" } },
  FL: { name: "Florida", type: "none", capGains: { mode: "ordinary" } },
  WA: { name: "Washington", type: "none", capGains: { mode: "ordinary" } },
  NV: { name: "Nevada", type: "none", capGains: { mode: "ordinary" } },
  TN: { name: "Tennessee", type: "none", capGains: { mode: "ordinary" } },
  WY: { name: "Wyoming", type: "none", capGains: { mode: "ordinary" } },
  SD: { name: "South Dakota", type: "none", capGains: { mode: "ordinary" } },
  AK: { name: "Alaska", type: "none", capGains: { mode: "ordinary" } },
  NH: { name: "New Hampshire", type: "none", capGains: { mode: "ordinary" } },

  // ── Flat tax states ──
  IL: {
    name: "Illinois",
    type: "flat",
    flatRate: 0.0495,
    standardDeduction: 0,
    capGains: { mode: "ordinary" },
  },
  PA: {
    name: "Pennsylvania",
    type: "flat",
    flatRate: 0.0307,
    standardDeduction: 0,
    capGains: { mode: "ordinary" },
  },
  NC: {
    name: "North Carolina",
    type: "flat",
    // ── North Carolina's rate by year ── Source: N.C.G.S. §105-153.7 as amended by S.L.
    // 2023-134: 2024 4.5 % · 2025 4.25 % · 2026 3.99 %. The row was 4.5 % for every year, so
    // the plan taxed 2026 NC wages ~0.51 points high. NOT MODELLED: the statute's further cuts
    // after 2026 are conditional on revenue triggers, so 2027+ reads 3.99 % until one is
    // published. UNINDEXED: NC's standard deduction is statutory dollars — $12,750 single ·
    // $25,500 MFJ (N.C.G.S. §105-153.5(a)(1)), unindexed — so the row says `indexed: false`
    // and the engine stops rolling it at the plan's CPI past TAX_DATA_LATEST_YEAR.
    indexed: false,
    flatRate: 0.045, // TY2024 and earlier (and every year before the schedule below)
    enactedFlatRates: [
      { fromYear: 2025, rate: 0.0425, source: "N.C.G.S. §105-153.7 (S.L. 2023-134): 4.25% for taxable years beginning in 2025" },
      { fromYear: 2026, rate: 0.0399, source: "N.C.G.S. §105-153.7 (S.L. 2023-134): 3.99% for taxable years beginning in 2026" },
    ],
    standardDeduction: 12750,
    mfjStandardDeduction: 25500,
    capGains: { mode: "ordinary" },
  },
  CO: {
    name: "Colorado",
    type: "flat",
    flatRate: 0.044,
    standardDeduction: 14600, // Mirrors federal
    mfjStandardDeduction: 29200,
    capGains: { mode: "ordinary" },
  },
  MA: {
    name: "Massachusetts",
    type: "flat",
    flatRate: 0.05,
    standardDeduction: 0,
    capGains: { mode: "ordinary" }, // Short-term 12%, long-term 5%
  },
  GA: {
    name: "Georgia",
    type: "flat",
    flatRate: 0.0539,
    standardDeduction: 12000,
    mfjStandardDeduction: 24000,
    capGains: { mode: "ordinary" },
  },
  MI: {
    name: "Michigan",
    type: "flat",
    flatRate: 0.0425,
    standardDeduction: 0,
    capGains: { mode: "ordinary" },
  },
  AZ: {
    name: "Arizona",
    type: "flat",
    flatRate: 0.025,
    standardDeduction: 14600,
    mfjStandardDeduction: 29200,

    capGains: { mode: "ordinary" },
  },
  IN: {
    name: "Indiana",
    type: "flat",
    flatRate: 0.0305,
    standardDeduction: 0,
    capGains: { mode: "ordinary" },
  },

  // ── Progressive tax states ──
  CA: {
    name: "California",
    type: "progressive",
    // ── California at the law, TY2025 ──
    // Every figure below is FTB's, transcribed from:
    //   [RS]  FTB, "2025 California Tax Rate Schedules"
    //   [540] FTB, "2025 Form 540, California Resident Income Tax Return"
    //   [I]   FTB, "2025 Instructions for Form 540"
    // It replaced a row that had not changed since the first commit and was
    // the law of no single year: TY2023 bands, the TY2024 deduction, no exemption
    // credit, and the 1% §17043 tax folded into a 13.3% band that `mfjMultiplier: 2`
    // started at $2M for MFJ. Years past TAX_DATA_LATEST_YEAR index this row at the
    // plan's CPI, rounded to the dollar — California's later tables are unpublished,
    // and the plan says so.
    // NOT COUNTED (each leans HIGH): Schedule Z and HOH's 11,412 deduction; the senior / blind
    // ($153 each, [540] lines 8–9) and dependent ($475, [540] line 10) credits.
    //
    // Schedule X — single or married/RDP filing separately. [RS] Schedule X.
    brackets: [
      { min: 0, max: 11079, rate: 0.01 }, // [RS] X: $0.00 + 1.00%
      { min: 11079, max: 26264, rate: 0.02 }, // [RS] X: $110.79 + 2.00%
      { min: 26264, max: 41452, rate: 0.04 }, // [RS] X: $414.49 + 4.00%
      { min: 41452, max: 57542, rate: 0.06 }, // [RS] X: $1,022.01 + 6.00%
      { min: 57542, max: 72724, rate: 0.08 }, // [RS] X: $1,987.41 + 8.00%
      { min: 72724, max: 371479, rate: 0.093 }, // [RS] X: $3,201.97 + 9.30%
      { min: 371479, max: 445771, rate: 0.103 }, // [RS] X: $30,986.19 + 10.30%
      { min: 445771, max: 742953, rate: 0.113 }, // [RS] X: $38,638.27 + 11.30%
      { min: 742953, max: Infinity, rate: 0.123 }, // [RS] X: $72,219.84 + 12.30%
    ],
    // Schedule Y — married/RDP filing jointly or qualifying surviving spouse/RDP. Explicit,
    // never `mfjMultiplier` (the schedule FTB publishes is the law).
    mfjBrackets: [
      { min: 0, max: 22158, rate: 0.01 }, // [RS] Y: $0.00 + 1.00%
      { min: 22158, max: 52528, rate: 0.02 }, // [RS] Y: $221.58 + 2.00%
      { min: 52528, max: 82904, rate: 0.04 }, // [RS] Y: $828.98 + 4.00%
      { min: 82904, max: 115084, rate: 0.06 }, // [RS] Y: $2,044.02 + 6.00%
      { min: 115084, max: 145448, rate: 0.08 }, // [RS] Y: $3,974.82 + 8.00%
      { min: 145448, max: 742958, rate: 0.093 }, // [RS] Y: $6,403.94 + 9.30%
      { min: 742958, max: 891542, rate: 0.103 }, // [RS] Y: $61,972.37 + 10.30%
      { min: 891542, max: 1485906, rate: 0.113 }, // [RS] Y: $77,276.52 + 11.30%
      { min: 1485906, max: Infinity, rate: 0.123 }, // [RS] Y: $144,439.65 + 12.30%
    ],
    standardDeduction: 5706, // [540] line 18 / [I] Line 18 chart: single or MFS
    mfjStandardDeduction: 11412, // [540] line 18 / [I] Line 18 chart: MFJ or QSS
    exemptionCredit: {
      perExemption: 153, // [540] line 7: "X $153" (1 single/MFS/HOH, 2 MFJ/QSS)
      // [I] Line 32, AGI Limitation Worksheet line b
      phaseOutAgi: { single: 252203, mfj: 504411, hoh: 378310 },
      reductionPerStep: 6, // [I] Line 32 worksheet line e: "Multiply line d by $6"
      step: 2500, // [I] worksheet line d: "Divide line c by $2,500 … round … to the next higher whole number"
      stepMfs: 1250, // [I] worksheet line d: "($1,250 if married/RDP filing separately)"
    },
    // Behavioral Health Services Tax (R&TC §17043, formerly the Mental Health Services Tax):
    // 1% of taxable income over $1,000,000, every filing status, never doubled. [540] line 62
    // / [I] Line 62.
    surtax: { rate: 0.01, threshold: 1_000_000, base: "taxableIncome" },
    capGains: { mode: "ordinary" }, // CA taxes cap gains as ordinary income
  },
  NY: {
    name: "New York",
    type: "progressive",
    // ── New York at the law, every year the statute fixes ── The row's own schedules are
    // TY2023–2025 (Tax Law §601(a)–(c), as printed in IT-201-I (2025) p. 33). New York does
    // NOT index its bands or its standard deduction: Ch. 59 L.2025 Part A cut the five lower
    // rates for 2026 and again for 2027–2032 on the SAME bands, and from 2033 the 9.65 / 10.3
    // / 10.9% brackets give way to 8.82% — each in `enactedSchedules`, read by year, never
    // CPI-rolled. The tax-table-benefit recapture is year-keyed the same way
    // (`NY_RECAPTURE_BY_YEAR`).
    indexed: false,
    brackets: onBands(NY_FLOORS.SINGLE, NY_RATES.TY2023),
    // Wider-but-NOT-flat-2× (the millionaire bands share single's thresholds) — explicit.
    mfjBrackets: onBands(NY_FLOORS.MFJ, NY_RATES.TY2023),

    hohBrackets: onBands(NY_FLOORS.HOH, NY_RATES.TY2023),
    enactedSchedules: [
      {
        fromYear: 2026,
        brackets: onBands(NY_FLOORS.SINGLE, NY_RATES.TY2026),
        mfjBrackets: onBands(NY_FLOORS.MFJ, NY_RATES.TY2026),
        hohBrackets: onBands(NY_FLOORS.HOH, NY_RATES.TY2026),
        source: "N.Y. Tax Law §601(a)-(c) (Ch. 59 L.2025 Part A); IT-2105-I (2026) p. 10",
      },
      {
        // §601(a)(1)(viii), (b)(1)(viii), (c)(1)(viii): "beginning after 2026 and before
        // 2033".
        fromYear: 2027,
        brackets: onBands(NY_FLOORS.SINGLE, NY_RATES.TY2027),
        mfjBrackets: onBands(NY_FLOORS.MFJ, NY_RATES.TY2027),
        hohBrackets: onBands(NY_FLOORS.HOH, NY_RATES.TY2027),
        source: "N.Y. Tax Law §601(a)(1)(viii), (b)(1)(viii), (c)(1)(viii)",
      },
      {
        // §601(a)(1)(ix), (b)(1)(ix), (c)(1)(ix): "beginning after 2032" — 8.82% above the
        // 6.85% band; the 5 / 25 million brackets end.
        fromYear: 2033,
        brackets: onBands(NY_FLOORS.SINGLE, NY_RATES.TY2033),
        mfjBrackets: onBands(NY_FLOORS.MFJ, NY_RATES.TY2033),
        hohBrackets: onBands(NY_FLOORS.HOH, NY_RATES.TY2033),
        source: "N.Y. Tax Law §601(a)(1)(ix), (b)(1)(ix), (c)(1)(ix)",
      },
    ],
    // IT-2105-I (2026) p. 2, standard deduction table — unchanged, unindexed (Tax Law §614).
    standardDeduction: 8000,
    mfjStandardDeduction: 16050,
    hohStandardDeduction: 11200,
    personalExemptions: {
      perFiler: 0,
      perDependent: 1000,
      // None for the filer or spouse (IT-2105-I (2026) p. 3).
      source: "IT-2105-I (2026) p. 9, line 4",
    },
    capGains: { mode: "ordinary" },
  },
  NJ: {
    name: "New Jersey",
    type: "progressive",

    indexed: false,
    // Table A — single / married filing separately, NJ-1040 instructions (2025) p. 63.
    brackets: NJ_TABLE_A,
    // Table B — married joint, head of household, qualifying widow(er), NJ-1040 p. 63.
    // Distinct from Table A (note the 2.45% $50k–$70k band). No recapture/flattening.
    mfjBrackets: NJ_TABLE_B,

    hohBrackets: NJ_TABLE_B,
    standardDeduction: 0, // NJ has no standard deduction
    personalExemptions: {
      perFiler: 1000,
      perDependent: 1500,
      source: "NJ-1040 instructions (2025) p. 7, lines 6, 10, 11; N.J.S.A. 54A:3-1",
    },
    capGains: { mode: "ordinary" },
  },
  VA: {
    name: "Virginia",
    type: "progressive",
    brackets: [
      { min: 0, max: 3000, rate: 0.02 },
      { min: 3000, max: 5000, rate: 0.03 },
      { min: 5000, max: 17000, rate: 0.05 },
      { min: 17000, max: Infinity, rate: 0.0575 },
    ],
    mfjMultiplier: 1,
    standardDeduction: 8000,
    mfjStandardDeduction: 16000,
    capGains: { mode: "ordinary" },
  },
  OH: {
    name: "Ohio",
    type: "progressive",
    brackets: [
      { min: 0, max: 26050, rate: 0.00 },
      { min: 26050, max: 100000, rate: 0.02765 },
      { min: 100000, max: Infinity, rate: 0.03688 },
    ],
    mfjMultiplier: 1,
    standardDeduction: 0,
    capGains: { mode: "ordinary" },
  },
  MN: {
    name: "Minnesota",
    type: "progressive",
    brackets: [
      { min: 0, max: 30070, rate: 0.0535 },
      { min: 30070, max: 98760, rate: 0.068 },
      { min: 98760, max: 183340, rate: 0.0785 },
      { min: 183340, max: Infinity, rate: 0.0985 },
    ],
    mfjMultiplier: 2,
    standardDeduction: 14575,
    mfjStandardDeduction: 29150,
    capGains: { mode: "ordinary" },
  },
  CT: {
    name: "Connecticut",
    type: "progressive",
    brackets: [
      { min: 0, max: 10000, rate: 0.02 },
      { min: 10000, max: 50000, rate: 0.045 },
      { min: 50000, max: 100000, rate: 0.055 },
      { min: 100000, max: 200000, rate: 0.06 },
      { min: 200000, max: 250000, rate: 0.065 },
      { min: 250000, max: 500000, rate: 0.069 },
      { min: 500000, max: Infinity, rate: 0.0699 },
    ],
    mfjMultiplier: 2,
    standardDeduction: 0, // CT uses a tax credit system instead
    capGains: { mode: "ordinary" },
  },
};

// ── NY tax-table-benefit RECAPTURE constants ──
//
// NY's plain rate schedule only matches published NY tax when NY AGI ≤ $107,650. Above that,
// NY law phases the lower-bracket benefit back in (the supplemental tax of Tax Law
// §601(d)–(d-7); the IT-201-I / IT-2105-I tax computation worksheets). The algorithm lives in
// `computeNyRecaptureTax` (tax-engine.ts); these are its constants.
//
// The constants are the statute's, by YEAR — they move with the rates.

export type NyRecaptureGroup = "MFJ" | "SINGLE" | "HOH";

export interface NyRecaptureBand {
  /** NY AGI floor for this incremental band (Form B `bandFloor`). */
  bandFloor: number;
  /** Sum of all fully-recaptured lower-band benefits (Form B add-back). */
  recaptureBase: number;
  /** This band's benefit, phased over its own $50k of AGI above `bandFloor`. */
  incrementalBenefit: number;
}

export interface NyRecaptureConstants {
  /** Form A flat rate the whole base is pushed toward (first applicable bracket rate). */
  firstRate: number;
  /** line-38 (taxable income) cap below which Form A applies. */
  firstBandCap: number;
  /** Form B incremental bands, ascending by `bandFloor`. */
  bands: NyRecaptureBand[];
}

/** One run of years' recapture law. */
export interface NyRecaptureYear {
  /** The first tax year this entry governs. */
  readonly fromYear: number;
  /**
   * Form C — above this NY AGI the whole base is taxed at one flat rate. `null` from 2033:
   * §601(d-7) has no $25 million clause (its top band is open-ended and phases in to 8.82%).
   */
  readonly formC: { readonly agiOver: number; readonly rate: number } | null;
  readonly groups: Readonly<Record<NyRecaptureGroup, NyRecaptureConstants>>;
  readonly source: string;
}

/** Recapture begins above this NY AGI; at/below → plain rate schedule. Every year (d-4)–(d-7). */
export const NY_RECAPTURE_AGI_FLOOR = 107650;
/** Form A hard-stop: at/above this NY AGI the whole base is taxed at `firstRate`. */
export const NY_RECAPTURE_FORM_A_STOP = 157650;
/** Shared $50k phase-in denominator (every band, both Form A and Form B). */
export const NY_RECAPTURE_PHASE_IN_DENOM = 50000;

const NY_FORM_C_THROUGH_2032 = { agiOver: 25_000_000, rate: 0.109 } as const;

export const NY_RECAPTURE_BY_YEAR: readonly NyRecaptureYear[] = [
  {
    // §601(d-4): "beginning on or after 2023 and before 2026" — IT-201-I (2025) pp. 33–39.
    fromYear: 2023,
    formC: NY_FORM_C_THROUGH_2032,
    groups: {
      MFJ: {
        firstRate: 0.055,
        firstBandCap: 161550,
        bands: [
          { bandFloor: 161550, recaptureBase: 333, incrementalBenefit: 807 },
          { bandFloor: 323200, recaptureBase: 1140, incrementalBenefit: 2747 },
          { bandFloor: 2155350, recaptureBase: 3887, incrementalBenefit: 60350 },
          { bandFloor: 5000000, recaptureBase: 64237, incrementalBenefit: 32500 },
        ],
      },
      SINGLE: {
        firstRate: 0.06,
        firstBandCap: 215400,
        bands: [
          { bandFloor: 215400, recaptureBase: 568, incrementalBenefit: 1831 },
          { bandFloor: 1077550, recaptureBase: 2399, incrementalBenefit: 30172 },
          { bandFloor: 5000000, recaptureBase: 32571, incrementalBenefit: 32500 },
        ],
      },
      HOH: {
        firstRate: 0.06,
        firstBandCap: 269300,
        bands: [
          { bandFloor: 269300, recaptureBase: 787, incrementalBenefit: 2289 },
          { bandFloor: 1616450, recaptureBase: 3076, incrementalBenefit: 45261 },
          { bandFloor: 5000000, recaptureBase: 48337, incrementalBenefit: 32500 },
        ],
      },
    },
    source: "N.Y. Tax Law §601(d-4); IT-201-I (2025) pp. 33-39",
  },
  {
    // §601(d-5): "beginning on or after 2026 and before 2027" — IT-2105-I (2026) worksheets
    // 1–16.
    fromYear: 2026,
    formC: NY_FORM_C_THROUGH_2032,
    groups: {
      MFJ: {
        firstRate: 0.054,
        firstBandCap: 161550,
        bands: [
          { bandFloor: 161550, recaptureBase: 333, incrementalBenefit: 807 },
          { bandFloor: 323200, recaptureBase: 1140, incrementalBenefit: 3071 },
          { bandFloor: 2155350, recaptureBase: 4211, incrementalBenefit: 60350 },
          { bandFloor: 5000000, recaptureBase: 64561, incrementalBenefit: 32500 },
        ],
      },
      SINGLE: {
        firstRate: 0.059,
        firstBandCap: 215400,
        bands: [
          { bandFloor: 215400, recaptureBase: 567, incrementalBenefit: 2047 },
          { bandFloor: 1077550, recaptureBase: 2614, incrementalBenefit: 30172 },
          { bandFloor: 5000000, recaptureBase: 32786, incrementalBenefit: 32500 },
        ],
      },
      HOH: {
        firstRate: 0.059,
        firstBandCap: 269300,
        bands: [
          { bandFloor: 269300, recaptureBase: 787, incrementalBenefit: 2559 },
          { bandFloor: 1616450, recaptureBase: 3346, incrementalBenefit: 45260 },
          { bandFloor: 5000000, recaptureBase: 48606, incrementalBenefit: 32500 },
        ],
      },
    },
    source: "N.Y. Tax Law §601(d-5); IT-2105-I (2026) pp. 3-7",
  },
  {
    // §601(d-6): "beginning on or after 2027 and before 2033".
    fromYear: 2027,
    formC: NY_FORM_C_THROUGH_2032,
    groups: {
      MFJ: {
        firstRate: 0.053,
        firstBandCap: 161550,
        bands: [
          { bandFloor: 161550, recaptureBase: 333, incrementalBenefit: 808 },
          { bandFloor: 323200, recaptureBase: 1141, incrementalBenefit: 3393 },
          { bandFloor: 2155350, recaptureBase: 4534, incrementalBenefit: 60350 },
          { bandFloor: 5000000, recaptureBase: 64884, incrementalBenefit: 32500 },
        ],
      },
      SINGLE: {
        firstRate: 0.058,
        firstBandCap: 215400,
        bands: [
          { bandFloor: 215400, recaptureBase: 568, incrementalBenefit: 2261 },
          { bandFloor: 1077550, recaptureBase: 2829, incrementalBenefit: 30172 },
          { bandFloor: 5000000, recaptureBase: 33001, incrementalBenefit: 32500 },
        ],
      },
      HOH: {
        firstRate: 0.058,
        firstBandCap: 269300,
        bands: [
          { bandFloor: 269300, recaptureBase: 787, incrementalBenefit: 2827 },
          { bandFloor: 1616450, recaptureBase: 3614, incrementalBenefit: 45260 },
          { bandFloor: 5000000, recaptureBase: 48874, incrementalBenefit: 32500 },
        ],
      },
    },
    source: "N.Y. Tax Law §601(d-6)",
  },
  {
    // §601(d-7): "beginning on or after 2033" — top band open-ended at the 8.82% schedule.
    fromYear: 2033,
    formC: null,
    groups: {
      MFJ: {
        firstRate: 0.053,
        firstBandCap: 161550,
        bands: [
          { bandFloor: 161550, recaptureBase: 333, incrementalBenefit: 808 },
          { bandFloor: 323200, recaptureBase: 1141, incrementalBenefit: 3393 },
          { bandFloor: 2155350, recaptureBase: 4534, incrementalBenefit: 42461 },
        ],
      },
      SINGLE: {
        firstRate: 0.058,
        firstBandCap: 215400,
        bands: [
          { bandFloor: 215400, recaptureBase: 568, incrementalBenefit: 2261 },
          { bandFloor: 1077550, recaptureBase: 2829, incrementalBenefit: 21228 },
        ],
      },
      HOH: {
        firstRate: 0.058,
        firstBandCap: 269300,
        bands: [
          { bandFloor: 269300, recaptureBase: 787, incrementalBenefit: 2827 },
          { bandFloor: 1616450, recaptureBase: 3614, incrementalBenefit: 31844 },
        ],
      },
    },
    source: "N.Y. Tax Law §601(d-7)",
  },
];

/**
 * The recapture law for a tax year — the latest entry whose `fromYear` ≤ it (the first for
 * earlier years).
 */
export function nyRecaptureFor(taxYear: number): NyRecaptureYear {
  let hit = NY_RECAPTURE_BY_YEAR[0]!;
  for (const y of NY_RECAPTURE_BY_YEAR) if (y.fromYear <= taxYear) hit = y;
  return hit;
}

// ── City Income Tax Rules ──

/** A resident city income tax. */
export interface CityTaxRule {
  name: string;
  type: "progressive";
  /**
   * The state whose TAXABLE INCOME is this city's base. The city tax is computed on that
   * state's resident taxable income (its own standard deduction applied) whatever state code
   * the caller passed — the resolver is what keeps a city paired with its state.
   */
  baseStateCode: string;
  /** One schedule per filing-status group. MFS uses SINGLE; QSS uses MFJ. */
  bracketsByGroup: Record<"SINGLE" | "MFJ" | "HOH", TaxBracket[]>;
  /**
   * Whether the brackets move with CPI past `TAX_DATA_LATEST_YEAR`. NYC's are statutory dollar
   * bands with no indexing provision (NYC Admin.
   */
  indexed: boolean;
}

/**
 * City tax rules. Currently NYC only.
 *
 * NYC resident income tax — NYC Admin. Code §11-1701; rate schedules as printed in NY IT-201-I
 * 2025 (NYC tax rate schedule), unchanged since TY2017.
 */
export const CITY_TAX_RULES: Record<string, CityTaxRule> = {
  NYC: {
    name: "New York City",
    type: "progressive",
    baseStateCode: "NY",
    bracketsByGroup: {
      SINGLE: [
        { min: 0, max: 12000, rate: 0.03078 },
        { min: 12000, max: 25000, rate: 0.03762 },
        { min: 25000, max: 50000, rate: 0.03819 },
        { min: 50000, max: Infinity, rate: 0.03876 },
      ],
      MFJ: [
        { min: 0, max: 21600, rate: 0.03078 },
        { min: 21600, max: 45000, rate: 0.03762 },
        { min: 45000, max: 90000, rate: 0.03819 },
        { min: 90000, max: Infinity, rate: 0.03876 },
      ],
      HOH: [
        { min: 0, max: 14400, rate: 0.03078 },
        { min: 14400, max: 30000, rate: 0.03762 },
        { min: 30000, max: 60000, rate: 0.03819 },
        { min: 60000, max: Infinity, rate: 0.03876 },
      ],
    },
    indexed: false,
  },
};

// ── SALT cap (§ 164(b)(6)) ──

/**
 * The SALT cap — IRC § 164(b)(6)–(7) as amended by P.L. 119-21 (OBBBA) §70120, enacted
 * 2025-07-04, effective for taxable years beginning after 2024 (§70120(c)). Statute text
 * re-read 2026-10-05.
 *
 * § 164(b)(7)(A), the applicable limitation amount:
 *   2025 $40,000 · 2026 $40,400 · 2027–2029 101% of the prior year · 2030+ $10,000.
 * § 164(b)(7)(B), the phasedown (years before 2030): reduced by 30% of modified
 *   AGI above the threshold — 2025 $500,000 · 2026 $505,000 · after 2026 101% of
 *   the prior year — never below $10,000 (cl. (iii)).
 * Years before 2025: the TCJA $10,000 ($5,000 MFS).
 *
 * The statute states the 101% steps with no rounding rule, so none is applied.
 *
 * Married filing separately is held at the TCJA $5,000 — Escalated to fin.
 */
export const SALT_CAP_TCJA_USD = 10000;
export const SALT_CAP_FLOOR_USD = 10000;
export const SALT_CAP_PHASEDOWN_RATE = 0.30;
/** § 164(b)(7)(A)(i)–(ii) and (B)(ii)(I)–(II): the two stated years. */
export const SALT_CAP_STATED: Record<number, { cap: number; threshold: number }> = {
  2025: { cap: 40000, threshold: 500000 },
  2026: { cap: 40400, threshold: 505000 },
};
/** § 164(b)(7)(A)(iii), (B)(ii)(III): 101% of the prior year, 2027 onward. */
export const SALT_CAP_ANNUAL_STEP = 1.01;
/** § 164(b)(7)(A)(iv), (B)(i): the OBBBA amounts end with 2029. */
export const SALT_CAP_LAST_OBBBA_YEAR = 2029;

/**
 * The SALT cap for a return — the ONE answer, read by both the itemized total and the AMT
 * add-back in `tax-engine.ts`.
 *
 * @param modifiedAgi AGI plus any § 911/931/933 exclusion (§ 164(b)(7)(B)(iv));
 *   the engine models no such exclusion, so callers pass AGI.
 */
export function saltCap(filingStatus: FilingStatus, taxYear: number, modifiedAgi: number): number {
  if (filingStatus === "MARRIED_FILING_SEPARATELY") return SALT_CAP_TCJA_USD / 2;
  if (taxYear < 2025 || taxYear > SALT_CAP_LAST_OBBBA_YEAR) return SALT_CAP_TCJA_USD;

  const steps = Math.max(0, taxYear - 2026);
  const stated = SALT_CAP_STATED[Math.min(taxYear, 2026)]!;
  const cap = stated.cap * Math.pow(SALT_CAP_ANNUAL_STEP, steps);
  const threshold = stated.threshold * Math.pow(SALT_CAP_ANNUAL_STEP, steps);

  const reduced = cap - SALT_CAP_PHASEDOWN_RATE * Math.max(0, modifiedAgi - threshold);
  return Math.max(SALT_CAP_FLOOR_USD, reduced);
}

// ── Child Tax Credit ──

/** Maximum child tax credit per qualifying child, by taxable year. */
export const CHILD_TAX_CREDIT_PER_CHILD_BY_YEAR: Record<number, number> = {
  2024: 2000,
  2025: 2200,
  2026: 2200,
};

export const CHILD_TAX_CREDIT = {
  /**
   * Refundable portion (Additional Child Tax Credit) per child — $1,700 for 2025 and 2026.
   * Later years: `getRefundableChildTaxCreditCap`.
   */
  refundablePerChild: 1700,
  /**
   * § 24(h)(4) — the other-dependent credit, per dependent the year counts who is not under
   * 17. Not indexed; never refundable.
   */
  otherDependentCredit: 500,
  /** § 24(d)(1)(B)(i) — the refundable part is 15% of earned income over $2,500. */
  refundableEarnedIncomeFloor: 2500,
  refundableEarnedIncomeRate: 0.15,
  /** Phase-out: credit reduces by $50 per $1,000 of AGI above threshold. */
  phaseOutRate: 50, // per $1,000 over threshold
  /** Phase-out AGI thresholds by filing status. */
  phaseOutThreshold: {
    SINGLE: 200000,
    MARRIED_FILING_JOINTLY: 400000,
    MARRIED_FILING_SEPARATELY: 200000,
    HEAD_OF_HOUSEHOLD: 200000,
    QUALIFYING_WIDOW: 400000,
  } as Record<FilingStatus, number>,
};

// ── Inflation Helpers ──

/** Default annual CPI inflation rate for projecting future bracket thresholds. */
export const DEFAULT_CPI_RATE = 0.025;

/**
 * The base year for all bracket data above. @deprecated Use TAX_DATA_LATEST_YEAR instead. Kept
 * for backward compatibility.
 */
export const TAX_DATA_BASE_YEAR = 2024;

/**
 * The latest year with IRS-published (known) bracket data. CPI inflation starts AFTER this
 * year.
 */
export const TAX_DATA_LATEST_YEAR = 2025;

/**
 * TCJA (Tax Cuts and Jobs Act) status. Originally set to expire end of 2025, but the "One Big
 * Beautiful Bill Act" (signed July 2025) made TCJA individual rates permanent.
 */
export const TCJA_STATUS = "permanent" as const;

// ── Multi-Year Data Maps ── Known data for each year we have actual IRS-published numbers.
// For any year beyond TAX_DATA_LATEST_YEAR, we CPI-inflate from the latest known year.

/** Federal income tax brackets by year. */
export const FEDERAL_BRACKETS_BY_YEAR: Record<number, Record<FilingStatus, TaxBracket[]>> = {
  2024: FEDERAL_BRACKETS,
  2025: FEDERAL_BRACKETS_2025,

  2026: FEDERAL_BRACKETS_2026,
};

/** Standard deductions by year. */
export const STANDARD_DEDUCTION_BY_YEAR: Record<number, Record<FilingStatus, number>> = {
  2024: STANDARD_DEDUCTION,

  2025: STANDARD_DEDUCTION_2025,

  2026: STANDARD_DEDUCTION_2026,
};

/** Capital gains brackets by year. */
export const CAPITAL_GAINS_BRACKETS_BY_YEAR: Record<number, Record<FilingStatus, TaxBracket[]>> = {
  2024: CAPITAL_GAINS_BRACKETS,
  2025: CAPITAL_GAINS_BRACKETS_2025,

  2026: CAPITAL_GAINS_BRACKETS_2026,
};

/** Social Security contribution and benefit base by year (42 U.S.C. § 430). */
export const SS_WAGE_BASE_BY_YEAR: Record<number, number> = {
  2024: 168600,
  2025: 176100,
  2026: 184500,
};

/** An income range a benefit phases out over: full below `lower`, none at or above `upper`. */
export interface PhaseOutRange {
  readonly lower: number;
  readonly upper: number;
}

/** The roth IRA contribution phase-out, §408A(c)(3). */
export const ROTH_IRA_PHASEOUT_BY_YEAR: Record<
  number,
  { readonly joint: PhaseOutRange; readonly single: PhaseOutRange }
> = {
  2025: { joint: { lower: 236000, upper: 246000 }, single: { lower: 150000, upper: 165000 } },
  2026: { joint: { lower: 242000, upper: 252000 }, single: { lower: 153000, upper: 168000 } },
};

/** §408A(c)(3)(B)(ii)(III) — married filing separately, statutory, not indexed. */
export const ROTH_IRA_PHASEOUT_MFS: PhaseOutRange = Object.freeze({ lower: 0, upper: 10000 });

/** The Roth IRA phase-out range for a filing status in a year. */
export function rothIraPhaseOut(
  status: FilingStatus,
  year: number,
  cpiRate = DEFAULT_CPI_RATE,
): PhaseOutRange {
  if (status === "MARRIED_FILING_SEPARATELY") return ROTH_IRA_PHASEOUT_MFS;
  const arm = status === "MARRIED_FILING_JOINTLY" || status === "QUALIFYING_WIDOW" ? "joint" : "single";
  const known = ROTH_IRA_PHASEOUT_BY_YEAR[year];
  if (known) return known[arm];
  const latest = latestKnownYear(ROTH_IRA_PHASEOUT_BY_YEAR);
  const first = Math.min(...Object.keys(ROTH_IRA_PHASEOUT_BY_YEAR).map(Number));
  const base = ROTH_IRA_PHASEOUT_BY_YEAR[year < first ? first : latest]![arm];
  if (year < first) return base;
  const width = base.upper - base.lower;
  const lower = Math.round(inflateFromYear(base.lower, latest, year, cpiRate) / 1000) * 1000;
  return { lower, upper: lower + width };
}

/**
 * §221(b)(1) — the most a year's student-loan interest deduction can be. Statutory, never
 * indexed.
 */
export const STUDENT_LOAN_INTEREST_DEDUCTION_MAX = 2500;

/** The student-loan interest deduction phase-out, §221(b)(2)(B). */
export const STUDENT_LOAN_INTEREST_PHASEOUT_BY_YEAR: Record<
  number,
  { readonly joint: PhaseOutRange; readonly single: PhaseOutRange }
> = {
  2026: { joint: { lower: 175000, upper: 205000 }, single: { lower: 85000, upper: 100000 } },
};

/**
 * The §221 phase-out range for a filing status in a year; `null` for married filing
 * separately, which §221(e)(2) excludes from the deduction outright.
 */
export function studentLoanInterestPhaseOut(
  status: FilingStatus,
  year: number,
  cpiRate = DEFAULT_CPI_RATE,
): PhaseOutRange | null {
  if (status === "MARRIED_FILING_SEPARATELY") return null;
  const arm = status === "MARRIED_FILING_JOINTLY" ? "joint" : "single";
  const known = STUDENT_LOAN_INTEREST_PHASEOUT_BY_YEAR[year];
  if (known) return known[arm];
  const latest = latestKnownYear(STUDENT_LOAN_INTEREST_PHASEOUT_BY_YEAR);
  const first = Math.min(...Object.keys(STUDENT_LOAN_INTEREST_PHASEOUT_BY_YEAR).map(Number));
  const base = STUDENT_LOAN_INTEREST_PHASEOUT_BY_YEAR[year < first ? first : latest]![arm];
  if (year < first) return base;
  const width = base.upper - base.lower;
  const lower = Math.floor(inflateFromYear(base.lower, latest, year, cpiRate) / 5000) * 5000;
  return { lower, upper: lower + width };
}

/**
 * Inflate a dollar amount from the latest known year to a target year using CPI. Returns the
 * amount unchanged for any year that has known data (≤ TAX_DATA_LATEST_YEAR). Used to project
 * bracket thresholds for future years in 40-year projections.
 */
export function inflateToYear(amount: number, targetYear: number, cpiRate = DEFAULT_CPI_RATE): number {
  return inflateFromYear(amount, TAX_DATA_LATEST_YEAR, targetYear, cpiRate);
}

/**
 * `inflateToYear`, but from an explicitly named base year.
 *
 * Why this exists.
 */
export function inflateFromYear(
  amount: number,
  baseYear: number,
  targetYear: number,
  cpiRate = DEFAULT_CPI_RATE,
): number {
  const years = targetYear - baseYear;
  if (years <= 0) return amount;
  return Math.round(amount * Math.pow(1 + cpiRate, years));
}

/**
 * The latest year a by-year table actually has data for. Read from the table itself so adding
 * a row is the whole change — there is no second constant to remember to bump, which is how
 * 2026 came to be CPI-derived in the first place.
 */
const LATEST_KNOWN_YEAR_MEMO = new WeakMap<object, number>();

export function latestKnownYear(byYear: Record<number, unknown>): number {
  const memo = LATEST_KNOWN_YEAR_MEMO.get(byYear);
  if (memo !== undefined) return memo;
  let latest = TAX_DATA_LATEST_YEAR;
  for (const key of Object.keys(byYear)) {
    const year = Number(key);
    if (Number.isFinite(year) && year > latest) latest = year;
  }
  LATEST_KNOWN_YEAR_MEMO.set(byYear, latest);
  return latest;
}

/**
 * Get federal income tax brackets for a given year. Uses actual IRS data for known years,
 * CPI-inflates from latest known year for future years.
 */
export function getFederalBrackets(filingStatus: FilingStatus, targetYear: number, cpiRate = DEFAULT_CPI_RATE): TaxBracket[] {
  // Use known data if available
  const knownData = FEDERAL_BRACKETS_BY_YEAR[targetYear];
  if (knownData) return knownData[filingStatus];

  // For years before our earliest data, use the earliest
  if (targetYear < 2024) return FEDERAL_BRACKETS[filingStatus];

  const baseYear = latestKnownYear(FEDERAL_BRACKETS_BY_YEAR);
  const latestBrackets = FEDERAL_BRACKETS_BY_YEAR[baseYear]![filingStatus];
  return inflateBracketsFrom(latestBrackets, "fed", baseYear, targetYear, cpiRate);
}

/**
 * Get standard deduction for a given year. Uses actual IRS data for known years, CPI-inflates
 * from latest known year for future years.
 */
export function getStandardDeduction(filingStatus: FilingStatus, targetYear: number, cpiRate = DEFAULT_CPI_RATE): number {
  const knownData = STANDARD_DEDUCTION_BY_YEAR[targetYear];
  if (knownData) return knownData[filingStatus];

  if (targetYear < 2024) return STANDARD_DEDUCTION[filingStatus];

  const baseYear = latestKnownYear(STANDARD_DEDUCTION_BY_YEAR);
  const latestAmount = STANDARD_DEDUCTION_BY_YEAR[baseYear]![filingStatus];
  return inflateFromYear(latestAmount, baseYear, targetYear, cpiRate);
}

/** Round DOWN to a multiple of $100 — § 24(i)(2)'s rounding for both indexed amounts. */
function floorToHundred(amount: number): number {
  return Math.floor(amount / 100) * 100;
}

/**
 * Maximum child tax credit per qualifying child for a year. Years before the table take its
 * first row; a year in it reads its row; a year after it is INDEXED by § 24(i): $2,200 × (1 +
 * π)^(Y − 2025), rounded down to $100 — the exponent counts the cost-of-living years since the
 * 2024 base, and π is the engine's own `cpiRate` (the rate that inflates the brackets). At
 * 2.5% it reproduces 2026's published $2,200 (2,255 → 2,200).
 */
export function getChildTaxCreditPerChild(targetYear: number, cpiRate: number = DEFAULT_CPI_RATE): number {
  const known = CHILD_TAX_CREDIT_PER_CHILD_BY_YEAR[targetYear];
  if (known !== undefined) return known;
  const years = Object.keys(CHILD_TAX_CREDIT_PER_CHILD_BY_YEAR).map(Number);
  if (targetYear < Math.min(...years)) return CHILD_TAX_CREDIT_PER_CHILD_BY_YEAR[Math.min(...years)]!;
  return floorToHundred(2200 * Math.pow(1 + cpiRate, targetYear - 2025));
}

/**
 * The refundable part's per-child cap for a year (§ 24(h)(5), indexed by § 24(i)). 2026 and
 * before: the published $1,700. After: The cautious anchor — $1,700 × (1 + π)^(Y − 2026),
 * rounded down to $100. The published $1,700 is itself rounded down, so this never overstates
 * the statute's path; it understates it by under $100 a child.
 */
export function getRefundableChildTaxCreditCap(targetYear: number, cpiRate: number = DEFAULT_CPI_RATE): number {
  if (targetYear <= 2026) return CHILD_TAX_CREDIT.refundablePerChild;
  return floorToHundred(CHILD_TAX_CREDIT.refundablePerChild * Math.pow(1 + cpiRate, targetYear - 2026));
}

/**
 * Get capital gains brackets for a given year. Uses actual IRS data for known years,
 * CPI-inflates from latest known year for future years.
 */
export function getCapitalGainsBrackets(filingStatus: FilingStatus, targetYear: number, cpiRate = DEFAULT_CPI_RATE): TaxBracket[] {
  const knownData = CAPITAL_GAINS_BRACKETS_BY_YEAR[targetYear];
  if (knownData) return knownData[filingStatus];

  if (targetYear < 2024) return CAPITAL_GAINS_BRACKETS[filingStatus];

  // From the latest year THIS map knows — 2026, since Rev. Proc. 2025-32 landed.
  const baseYear = latestKnownYear(CAPITAL_GAINS_BRACKETS_BY_YEAR);
  const latestBrackets = CAPITAL_GAINS_BRACKETS_BY_YEAR[baseYear]![filingStatus];
  return memoInflated(latestBrackets, `cg-from-${baseYear}`, yearCpiKey(targetYear, cpiRate), () =>
    latestBrackets.map((b) => ({
      min: inflateFromYear(b.min, baseYear, targetYear, cpiRate),
      max:
        b.max === Infinity
          ? Infinity
          : inflateFromYear(b.max, baseYear, targetYear, cpiRate),
      rate: b.rate,
    })),
  );
}

/**
 * Get SS wage base for a given year. Uses actual data for known years, CPI-inflates from
 * latest known year for future years.
 */
export function getAdjustedSSWageBase(targetYear: number, cpiRate = DEFAULT_CPI_RATE): number {
  const knownBase = SS_WAGE_BASE_BY_YEAR[targetYear];
  if (knownBase !== undefined) return knownBase;

  if (targetYear < 2024) return FICA.ssWageBase;

  const baseYear = latestKnownYear(SS_WAGE_BASE_BY_YEAR);
  const latestBase = SS_WAGE_BASE_BY_YEAR[baseYear]!;
  return inflateFromYear(latestBase, baseYear, targetYear, cpiRate);
}

/**
 * Get inflation-adjusted brackets for a target year. @deprecated Use getFederalBrackets() or
 * getCapitalGainsBrackets() instead for known-year awareness. Kept for backward compatibility
 * — now inflates from TAX_DATA_LATEST_YEAR instead of 2024.
 */
export function getAdjustedBrackets(brackets: TaxBracket[], targetYear: number, cpiRate = DEFAULT_CPI_RATE): TaxBracket[] {
  if (targetYear <= TAX_DATA_LATEST_YEAR) return brackets;
  return inflateBrackets(brackets, targetYear, cpiRate);
}

const INFLATED_BRACKETS = new WeakMap<readonly TaxBracket[], Map<string, Map<number, TaxBracket[]>>>();

/**
 * The memo itself — one entry per source table, per `tag` (a constant naming the
 * transformation), per numeric `key` (the year, or a year folded with the CPI rate by the
 * caller). Numeric keys, not built strings: this is on the hottest path in the engine.
 */
export function memoInflated(
  source: readonly TaxBracket[],
  tag: string,
  key: number,
  build: () => TaxBracket[],
): TaxBracket[] {
  let byTag = INFLATED_BRACKETS.get(source);
  if (byTag == null) {
    byTag = new Map();
    INFLATED_BRACKETS.set(source, byTag);
  }
  let byKey = byTag.get(tag);
  if (byKey == null) {
    byKey = new Map();
    byTag.set(tag, byKey);
  }
  let hit = byKey.get(key);
  if (hit == null) {
    hit = build();
    byKey.set(key, hit);
  }
  return hit;
}

function yearCpiKey(year: number, cpiRate: number): number {
  return year * 1e7 + Math.round(cpiRate * 1e6);
}

/** Internal helper: inflate bracket thresholds from a table's own latest year. */
function inflateBracketsFrom(
  brackets: TaxBracket[],
  tag: string,
  baseYear: number,
  targetYear: number,
  cpiRate: number,
): TaxBracket[] {
  return memoInflated(brackets, `${tag}-from-${baseYear}`, yearCpiKey(targetYear, cpiRate), () =>
    brackets.map((b) => ({
      min: inflateFromYear(b.min, baseYear, targetYear, cpiRate),
      max: b.max === Infinity ? Infinity : inflateFromYear(b.max, baseYear, targetYear, cpiRate),
      rate: b.rate,
    })),
  );
}

/** Internal helper: inflate bracket thresholds from TAX_DATA_LATEST_YEAR to target year. */
function inflateBrackets(brackets: TaxBracket[], targetYear: number, cpiRate: number): TaxBracket[] {
  return memoInflated(brackets, "cpi", yearCpiKey(targetYear, cpiRate), () =>
    brackets.map((b) => ({
      min: inflateToYear(b.min, targetYear, cpiRate),
      max: b.max === Infinity ? Infinity : inflateToYear(b.max, targetYear, cpiRate),
      rate: b.rate,
    })),
  );
}
