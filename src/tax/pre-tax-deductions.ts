/**
 * What comes out of box 1 — The one key set, and the one full-YEAR pace.
 *
 * A paystub's `EMPLOYEE_DEDUCTION` lines are a mixed bag: some leave income-tax wages, some
 * leave the FICA wage base as well, and several leave neither. Three places in this code
 * already grouped those lines for their OWN purpose and not one of them means "reduces
 * income-tax wages".
 */
import { electiveDeferralCap } from "../planning/elective-deferrals.js";

/** Which bases a pre-tax payroll deduction leaves. */
export type PreTaxChannel = "AGI_ONLY" | "AGI_AND_FICA";

/** The one set that means "Not in box 1". */
export const PRE_TAX_DEDUCTION_CHANNELS: ReadonlyMap<string, PreTaxChannel> = new Map([
  // §402(g) elective deferrals — income tax only, FICA-taxable.
  ["401k_employee", "AGI_ONLY"],
  ["403b_employee", "AGI_ONLY"],
  ["457b_employee", "AGI_ONLY"],
  // §125 cafeteria plan + §132(f) transportation — income tax AND FICA.
  ["hsa_employee", "AGI_AND_FICA"],
  ["fsa_employee", "AGI_AND_FICA"],
  ["medical_employee", "AGI_AND_FICA"],
  ["dental_employee", "AGI_AND_FICA"],
  ["vision_employee", "AGI_AND_FICA"],
  ["commuter_employee", "AGI_AND_FICA"],
]);

/**
 * A payroll retirement deferral the parser has no key for — `403(B) TSA`, `457(B) DEF COMP`,
 * `TAX SHELTERED ANNUITY`. Deliberately narrow: it matches the PLAN SECTION of the tax code,
 * not a provider name (a `TIAA` line may be a 403(b), a 401(a) or an annuity purchase) and not
 * `TSP`, which is its own §401(k)-treated animal. A false positive here costs a log line; a
 * false negative costs a household its deduction, which is the asymmetry the pattern is tuned
 * for.
 */
const UNRECOGNISED_DEFERRAL_LABEL =
  /(403\s*\(?\s*b\s*\)?|457\s*\(?\s*b?\s*\)?|\btsa\b|tax[\s-]*sheltered\s*annuity)/i;

/** A payroll line as the 403(b)/457(b) detector reads it — it needs the LABEL. */
export interface PayrollDeductionLabel {
  readonly section: string;
  readonly canonicalKey: string;
  readonly label: string | null;
}

/**
 * THE 403(b) / 457(b) Carry's active trigger.
 *
 * The exemption in this module's header carries `403b_employee` and `457b_employee` as keys
 * the parser cannot emit.
 */
export function unrecognisedRetirementDeferralLines(
  lines: readonly PayrollDeductionLabel[],
): readonly PayrollDeductionLabel[] {
  return lines.filter(
    (l) =>
      l.section === "EMPLOYEE_DEDUCTION" &&
      !PRE_TAX_DEDUCTION_CHANNELS.has(l.canonicalKey) &&
      l.label != null &&
      UNRECOGNISED_DEFERRAL_LABEL.test(l.label),
  );
}

/** One `EMPLOYEE_DEDUCTION` line, as this module reads it. */
export interface PreTaxDeductionLine {
  readonly section: string;
  readonly canonicalKey: string;
  /** This period's amount. */
  readonly currentAmount: number | null;
  /** Year-to-date amount. */
  readonly ytdAmount: number | null;
}

/** One job's projected full-year pre-tax deductions, split by channel. */
export interface PreTaxDeductionProjection {
  /** §402(g) deferrals — `TaxableIncome.electiveDeferrals`. */
  readonly agiOnly: number;
  /** §125 / §132(f) — `TaxableIncome.section125Deductions`. */
  readonly agiAndFica: number;
  /** `agiOnly + agiAndFica`. */
  readonly total: number;

  readonly keys: readonly string[];
  /** Which rule paced each key to the full year. */
  readonly pacedBy: "elapsed-fraction" | "cadence" | "ytd-only" | null;
}

const EMPTY: PreTaxDeductionProjection = {
  agiOnly: 0,
  agiAndFica: 0,
  total: 0,
  keys: [],
  pacedBy: null,
};

/** One job's pre-tax deductions, projected to the full YEAR. */
export function projectPreTaxDeductions(
  lines: readonly PreTaxDeductionLine[],
  opts: {
    readonly elapsedFraction: number | null;
    readonly periodsPerYear: number | null;
  },
): PreTaxDeductionProjection {
  let agiOnly = 0;
  let agiAndFica = 0;
  const keys: string[] = [];
  let pacedBy: PreTaxDeductionProjection["pacedBy"] = null;

  for (const line of lines) {
    // SECTION-FILTERED. `401k_employer` and `hsa_employer` carry keys a substring match would
    // catch and they are employer money — never in Box 1, never a deduction.
    if (line.section !== "EMPLOYEE_DEDUCTION") continue;
    const channel = PRE_TAX_DEDUCTION_CHANNELS.get(line.canonicalKey);
    if (channel == null) continue;

    const ytd = line.ytdAmount != null && line.ytdAmount > 0 ? line.ytdAmount : 0;
    const current = line.currentAmount != null && line.currentAmount > 0 ? line.currentAmount : 0;

    let annual: number;
    let rule: NonNullable<PreTaxDeductionProjection["pacedBy"]>;
    if (ytd > 0 && opts.elapsedFraction != null && opts.elapsedFraction > 0) {
      // The stub's own place in the year — the withholding's mechanism.
      annual = ytd / opts.elapsedFraction;
      rule = "elapsed-fraction";
    } else if (current > 0 && opts.periodsPerYear != null) {
      // No YTD on the line: this period × the cadence.
      annual = current * opts.periodsPerYear;
      rule = "cadence";
    } else if (ytd > 0) {
      // Neither a pace nor a cadence: the YTD is a FLOOR, said so on the result. Under-stating
      // a deduction over-states tax, which is the safe direction.
      annual = ytd;
      rule = "ytd-only";
    } else {
      continue;
    }
    if (!Number.isFinite(annual) || annual <= 0) continue;

    if (channel === "AGI_ONLY") agiOnly += annual;
    else agiAndFica += annual;
    keys.push(line.canonicalKey);
    // The weakest rule that ran is the one the result reports.
    if (pacedBy == null) pacedBy = rule;
    else if (rule === "ytd-only") pacedBy = rule;
    else if (rule === "cadence" && pacedBy === "elapsed-fraction") pacedBy = rule;
  }

  if (keys.length === 0) return EMPTY;

  return {
    agiOnly,
    agiAndFica,
    total: agiOnly + agiAndFica,
    keys: [...keys].sort(),
    pacedBy,
  };
}

/**
 * The focus YEAR is always a YEAR the IRS has announced, so this rate never runs:
 * `getLimitsForYear` extrapolates only past `LATEST_KNOWN_YEAR` and returns the announced
 * table verbatim otherwise (2026 = IRS Notice 2025-67).
 */
const ANNOUNCED_YEAR_RATE_IMMATERIAL = 0.025;

/** One earner's capped full-year pre-tax deductions, and which caps bit. */
export interface EarnerPreTaxDeductions {
  /** §402(g) deferrals after the dollar cap — `TaxableIncome.electiveDeferrals`. */
  readonly agiOnly: number;
  /** §125 / §132(f) — `TaxableIncome.section125Deductions`. */
  readonly agiAndFica: number;
  /** `agiOnly + agiAndFica`. */
  readonly total: number;
  /** Whether §402(g)'s DOLLAR limit cut the deferral. */
  readonly cappedAtElectiveDeferralLimit: boolean;
  /** Whether the earner's own annual wages cut the total. */
  readonly cappedAtWages: boolean;

  readonly electiveDeferralLimitUsd: number;
}

export function capPreTaxDeductionsForEarner(
  summed: { readonly agiOnly: number; readonly agiAndFica: number },
  opts: {
    readonly annualWages: number | null;
    readonly age: number | null;
    readonly taxYear: number;
  },
): EarnerPreTaxDeductions {
  const limit = electiveDeferralCap(
    "EMPLOYER_PLAN",
    opts.age,
    opts.taxYear,
    ANNOUNCED_YEAR_RATE_IMMATERIAL,
  );

  // Cap 1 — §402(g), on the deferral channel only. §125 money is not a deferral.
  let agiOnly = Math.max(0, summed.agiOnly);
  let agiAndFica = Math.max(0, summed.agiAndFica);
  const cappedAtElectiveDeferralLimit = agiOnly > limit;
  if (cappedAtElectiveDeferralLimit) agiOnly = limit;

  // Cap 2 — the earner's own wages, on the total, shared pro rata.
  let total = agiOnly + agiAndFica;
  let cappedAtWages = false;
  if (opts.annualWages != null && total > opts.annualWages) {
    cappedAtWages = true;
    const scale = opts.annualWages > 0 && total > 0 ? opts.annualWages / total : 0;
    agiOnly *= scale;
    agiAndFica *= scale;
    total = agiOnly + agiAndFica;
  }

  return {
    agiOnly,
    agiAndFica,
    total,
    cappedAtElectiveDeferralLimit,
    cappedAtWages,
    electiveDeferralLimitUsd: limit,
  };
}

export type StateWageRow =
  | {
      readonly kind: "noWageTax";
      readonly source: string;
      readonly verifiedOn: string;
    }
  | {
      readonly kind: "read";
      /**
       * The keys of `PRE_TAX_DEDUCTION_CHANNELS` the state's wages leave out; every other key
       * stays in.
       */
      readonly excludes: readonly string[];
      /**
       * Whether the state follows §223 for an HSA (contributions out, earnings untaxed) — the
       * HSA rung's state half.
       */
      readonly hsa: "followsFederal" | "notWorkedIn";
      readonly source: string;
      readonly verifiedOn: string;
    };

const ALL_PRE_TAX_KEYS: readonly string[] = [...PRE_TAX_DEDUCTION_CHANNELS.keys()];

export const STATE_WAGE_CONFORMITY: Readonly<Record<string, StateWageRow>> = {
  NY: {
    kind: "read",
    excludes: ALL_PRE_TAX_KEYS,
    hsa: "followsFederal",
    source: "N.Y. Tax Law §612(a), §671; IT-201-I (2025) line 21; IT-225-I (2025)",
    verifiedOn: "2026-10-27",
  },
  NJ: {
    kind: "read",
    excludes: ["401k_employee"],
    hsa: "notWorkedIn",
    source: "N.J.S.A. 54A:6-21, 54A:6-24; TB-39(R); NJ-1040 instructions (2025) pp. 8–9",
    verifiedOn: "2026-10-27",
  },
  CA: {
    kind: "read",
    excludes: ALL_PRE_TAX_KEYS.filter((k) => k !== "hsa_employee"),
    hsa: "notWorkedIn",
    source: "FTB Publication 1001 (2025), page 9",
    verifiedOn: "2026-10-27",
  },
  FL: { kind: "noWageTax", source: "Florida Constitution, article VII §5(a)", verifiedOn: "2026-10-27" },
};

/** The state's row, or `null` where its wages are not read. */
export function stateWageRow(
  stateCode: string | null,
  table: Readonly<Record<string, StateWageRow>> = STATE_WAGE_CONFORMITY,
): StateWageRow | null {
  const s = stateCode?.trim().toUpperCase();
  return s ? (table[s] ?? null) : null;
}

/**
 * The HSA rung's state half. The rung's claim — no tax going in, growing or
 * coming out for medical costs — is FEDERAL (§223). For the household's state:
 *   · `followsFederal` — the state follows it too (NY): the claim holds as said;
 *   · `noStateTax` — the state taxes no income (FL): nothing to add;
 *   · `notWorkedIn` — the state taxes the HSA (CA, NJ): the rung SAYS the state's treatment is
 *     not worked in (said, not computed);
 *   · `notRead` — no row: the state's treatment has not been read.
 */
export type HsaStateTreatment = "followsFederal" | "noStateTax" | "notWorkedIn" | "notRead";

export function hsaStateTreatment(
  stateCode: string | null,
  table: Readonly<Record<string, StateWageRow>> = STATE_WAGE_CONFORMITY,
): HsaStateTreatment {
  const row = stateWageRow(stateCode, table);
  if (row == null) return "notRead";
  return row.kind === "noWageTax" ? "noStateTax" : row.hsa;
}

/**
 * Whether a pre-tax payroll deduction leaves the STATE's wages: `true` / `false` on the
 * state's row; `null` where it cannot be told — no row, or no key and the channel's keys part
 * ways in that state (New Jersey's `AGI_ONLY`: a 401(k) leaves, a 403(b) does not;
 * California's `AGI_AND_FICA`: the health premium leaves, the HSA does not). A key the one set
 * does not hold, or holds on another channel, is `null` too — never a guess.
 */
export function stateWagesExclude(
  stateCode: string | null,
  channel: PreTaxChannel,
  key: string | null | undefined,
  table: Readonly<Record<string, StateWageRow>> = STATE_WAGE_CONFORMITY,
): boolean | null {
  const row = stateWageRow(stateCode, table);
  if (row == null) return null;
  if (row.kind === "noWageTax") return true;
  if (key != null) {
    if (PRE_TAX_DEDUCTION_CHANNELS.get(key) !== channel) return null;
    return row.excludes.includes(key);
  }
  const keys = ALL_PRE_TAX_KEYS.filter((k) => PRE_TAX_DEDUCTION_CHANNELS.get(k) === channel);
  const out = keys.filter((k) => row.excludes.includes(k)).length;
  return out === keys.length ? true : out === 0 ? false : null;
}

/**
 * What the state takes back of the year's pre-tax payroll deductions — the state half of the
 * year's tax.
 *
 * Federal AGI has already left out both channels (`electiveDeferrals`, `section125Deductions`
 * on `TaxableIncome`). Every state row starts from it, so a channel the state's wages keep IN
 * must come back. The engine holds one figure per channel, not per key, so a channel adds back
 * only where `stateWagesExclude` says, for the channel as a whole, that the state keeps
 * every one of its keys (`false`):
 *   · NJ, `AGI_AND_FICA` — the whole stored §125 / §132(f) figure, a commuter reduction
 *     included (TB-39(R); TB-24(R), N.J.S.A. 54A:6-23.c; NJ-1040-I (2025) p. 8).
 *   · NJ, `AGI_ONLY` — `null` (a 401(k) leaves, a 403(b) / 457 stays): nothing comes back.
 *     A New Jersey 403(b) / 457 deferral is therefore under-taxed by the state — OWED.
 *   · NY / FL — `true`: nothing. CA, `AGI_AND_FICA` — `null` (the HSA stays, the rest
 *     leaves): nothing — California's HSA add-back is its own row (R-4S-1). A state with no row
 *     — `null`: nothing, today's figure.
 * `null` never adds back: an amount the table cannot place is never guessed into the base.
 */
export function stateWageAddBack(
  stateCode: string | null,
  amounts: { readonly electiveDeferrals: number; readonly section125Deductions: number },
  table: Readonly<Record<string, StateWageRow>> = STATE_WAGE_CONFORMITY,
): number {
  const back = (channel: PreTaxChannel, amount: number): number =>
    amount > 0 && stateWagesExclude(stateCode, channel, null, table) === false ? amount : 0;
  return back("AGI_ONLY", amounts.electiveDeferrals) + back("AGI_AND_FICA", amounts.section125Deductions);
}
