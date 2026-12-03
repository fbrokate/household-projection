/**
 * THE tax-basis resolver — the one answer to "what filing status, state and city are this
 * household's tax figures computed on, and did the household tell us?"
 *
 * ── Why this module exists ──────────────────────────────────── At `172c7fc7` one question
 * had two answers.
 */
import { isSpouse } from "../common/household-members.js";
import type { FilingUnit, StateBasis, TaxBasis, TaxBasisFilingStatus } from "../types/tax-basis.js";
import { claimantOf, type ClaimantPay } from "./claimant.js";
import { qualifiesHeadOfHousehold } from "./dependent-age.js";
import type { ResidencyOutcome, ResidencySay } from "./part-year-residency.js";
import { wholeYearsOld } from "../planning/milestone-anchor.js";
import { CITY_TAX_RULES, STATE_TAX_RULES } from "./tax-data.js";
import { findUsJurisdiction } from "./us-jurisdictions.js";

const FILING_STATUSES: readonly TaxBasisFilingStatus[] = [
  "SINGLE",
  "MARRIED_FILING_JOINTLY",
  "MARRIED_FILING_SEPARATELY",
  "HEAD_OF_HOUSEHOLD",
  "QUALIFYING_WIDOW",
];

/** One household member, as the derivation reads them. */
export interface TaxBasisMember {
  /** `HouseholdMember.id` — names the filers on each return. Absent in a fixture → its index. */
  readonly id?: string;
  readonly isDependent: boolean;

  readonly relationship: string | null;
  readonly dateOfBirth: Date | null;
}

export interface TaxBasisInput {
  readonly taxFilingStatus: string | null;
  readonly taxState: string | null;
  readonly taxCity: string | null;
  readonly members: readonly TaxBasisMember[];
  /**
   * The plan carries a MARRIAGE event that has not happened (a committed or hypothetical row,
   * not archived, not completed). In-plan evidence that the adults are NOT married today — the
   * marriage model owns the switch.
   */
  readonly plansMarriage: boolean;

  readonly statedMarriage?: boolean | null;

  readonly marriedOnFile?: boolean;

  readonly now: Date;

  readonly claimantPay?: ReadonlyMap<string, ClaimantPay>;
}

/** Relationships that can be on a joint return: the filer, the STATED spouse, or unstated. */
const FILING_UNIT_RELATIONSHIPS = new Set<string | null>(["SELF", "SPOUSE", null]);

/**
 * The filing-unit candidates: not a dependent, a relationship that can file jointly (`SELF`,
 * `SPOUSE`, or unstated — every seeded adult is unstated), and not KNOWN to be under 18 at
 * `now`. A member with no date of birth counts.
 */
export function filingUnitCandidates(
  members: readonly TaxBasisMember[],
  now: Date,
): TaxBasisMember[] {
  return members.filter((m) => {
    if (m.isDependent) return false;
    if (!FILING_UNIT_RELATIONSHIPS.has(m.relationship)) return false;
    const age = wholeYearsOld(m.dateOfBirth, now);
    return age == null || age >= 18;
  });
}

/**
 * The adults who file: not a dependent, a relationship that files a return — the self, a
 * spouse, an unmarried PARTNER (who files their own), or unstated — and not KNOWN to be under
 * 18 at `now`. Unlike `filingUnitCandidates` (who can be on a JOINT return), a partner is
 * here.
 */
export function filingAdults(members: readonly TaxBasisMember[], now: Date): TaxBasisMember[] {
  return members.filter((m) => {
    if (m.isDependent) return false;
    if (!FILING_ADULT_RELATIONSHIPS.has(m.relationship)) return false;
    const age = wholeYearsOld(m.dateOfBirth, now);
    return age == null || age >= 18;
  });
}

const FILING_ADULT_RELATIONSHIPS = new Set<string | null>(["SELF", "SPOUSE", "PARTNER", null]);

/**
 * The dependents a return can claim: every member on file AS a dependent — the same set the
 * projection's year-keyed step reads, so the plan's first year and the basis never disagree on
 * who makes head of household.
 */
function claimableDependents(members: readonly TaxBasisMember[], _now: Date): TaxBasisMember[] {
  return members.filter((m) => m.isDependent);
}

/**
 * Whether the plan's default reads a MARRIAGE: a joint
 * return needs a stated spouse — a `SPOUSE` row the household has not said is
 * NOT a spouse (`statedMarriage !== false`) — and no marriage still to come.
 * Two adults are not a marriage: an unmarried couple files two returns.
 */
function defaultsToMarriage(
  input: Pick<TaxBasisInput, "members" | "plansMarriage" | "statedMarriage" | "marriedOnFile" | "now">,
): boolean {
  if (input.plansMarriage) return false;
  if (input.statedMarriage === false) return false;
  const candidates = filingUnitCandidates(input.members, input.now);
  if (candidates.some(isSpouse)) return true;

  return input.marriedOnFile === true && candidates.length >= 2;
}

/**
 * The default filing status for a household that has not stated one. For a household that
 * files more than one return it is the status the dependents' claimant files (see
 * `resolveFilingUnit`); no figure is taxed on it alone.
 *
 *   · a stated spouse (and no marriage still to come) → MARRIED_FILING_JOINTLY;
 *   · otherwise, a child at home that qualifies (`qualifiesHeadOfHousehold`, an
 *     undated child assumed to) → HEAD_OF_HOUSEHOLD — one adult's, or the
 *     higher earner's when two adults each file;
 *   · otherwise SINGLE.
 *
 * Every default is labelled assumed and correctable.
 */
export function defaultFilingStatus(
  members: readonly TaxBasisMember[],
  plansMarriage: boolean,
  now: Date,
  statedMarriage: boolean | null = null,
  marriedOnFile = false,
): TaxBasisFilingStatus {
  if (defaultsToMarriage({ members, plansMarriage, statedMarriage, marriedOnFile, now })) return "MARRIED_FILING_JOINTLY";
  return headOfHouseholdQualifies(members, now) ? "HEAD_OF_HOUSEHOLD" : "SINGLE";
}

function headOfHouseholdQualifies(members: readonly TaxBasisMember[], now: Date): boolean {
  const dobs = claimableDependents(members, now).map((m) => m.dateOfBirth);
  return qualifiesHeadOfHousehold(dobs, now.getUTCFullYear(), "qualifies");
}

/** How many returns, and who is on each. */
export function resolveFilingUnit(
  filingStatus: TaxBasisFilingStatus,
  members: readonly TaxBasisMember[],
  now: Date,
  claimantPay: ReadonlyMap<string, ClaimantPay> = new Map(),
): FilingUnit | null {
  const adults = filingAdults(members, now);
  const ids = adults.map((m) => m.id ?? `member-${members.indexOf(m)}`);
  const hasDependents = claimableDependents(members, now).length > 0;

  const claims = (status: TaxBasisFilingStatus) => ({ ...claimantOf(ids, claimantPay), status });
  if (filingStatus === "MARRIED_FILING_SEPARATELY") {
    if (adults.length !== 2) return null;
    return {
      returns: ids.map((id) => ({ status: "MARRIED_FILING_SEPARATELY", filers: [id] })),
      claimant: hasDependents ? claims("MARRIED_FILING_SEPARATELY") : null,
    };
  }
  if (filingStatus !== "SINGLE" && filingStatus !== "HEAD_OF_HOUSEHOLD") return null;
  if (adults.length < 2) return null;
  return {
    returns: ids.map((id) => ({ status: "SINGLE", filers: [id] })),
    claimant: filingStatus === "HEAD_OF_HOUSEHOLD" || hasDependents ? claims(filingStatus) : null,
  };
}

/** Normalise free-text city input to a `CITY_TAX_RULES` key. */
export function normalizeCityCode(city: string): string | null {
  const t = city.trim().toUpperCase().replace(/[.,]/g, "").replace(/\s+/g, " ");
  if (t === "") return null;
  const aliases: Record<string, string> = {
    NYC: "NYC",
    "NEW YORK CITY": "NYC",
    "NEW YORK": "NYC",
    "CITY OF NEW YORK": "NYC",
  };
  const key = aliases[t] ?? t;
  return CITY_TAX_RULES[key] ? key : null;
}

/** THE resolver. Stated always wins; only a missing status is derived. */
export function resolveTaxBasis(input: TaxBasisInput): TaxBasis {
  const stated = normalizeFilingStatus(input.taxFilingStatus);
  const filingStatus =
    stated ??
    defaultFilingStatus(input.members, input.plansMarriage, input.now, input.statedMarriage ?? null, input.marriedOnFile ?? false);
  const filingUnit = resolveFilingUnit(filingStatus, input.members, input.now, input.claimantPay);

  const stateText = input.taxState?.trim() ?? "";
  const stateCode =
    stateText === "" ? null : (findUsJurisdiction(stateText)?.code ?? stateText.toUpperCase());

  const cityText = input.taxCity?.trim() ?? "";
  let cityCode: string | null = null;
  let city: TaxBasis["city"] = "NONE";
  if (cityText !== "") {
    const key = normalizeCityCode(cityText);
    // A city is taxed only beside ITS state: NYC tax on a household filing in New Jersey, or
    // with no state on file, is a city we are ignoring — said out loud.
    if (key != null && stateCode != null && CITY_TAX_RULES[key].baseStateCode === stateCode) {
      cityCode = key;
      city = "STATED";
    } else {
      city = "UNRECOGNIZED";
    }
  }

  return {
    filingStatus,
    stateCode,
    cityCode,
    filing: stated != null ? "STATED" : "DEFAULTED",
    state: stateCode == null ? "NOT_INCLUDED" : STATE_TAX_RULES[stateCode] ? "STATED" : "UNSUPPORTED",
    city,
    unrecognizedCity: city === "UNRECOGNIZED" ? cityText : null,

    ...(filingUnit != null ? { filingUnit } : {}),
  };
}

/**
 * The status a pooled-income reader may tax on. A handful of readers tax the household's
 * POOLED income on the STATED status and withhold when none is stated. A household on more
 * than one return has no one return to tax pooled income on, so they withhold for it too: this
 * is the stated status, or `null` when nothing is stated OR the stated status files more than
 * one return over these members (`resolveFilingUnit` — the resolver's own rule, so no second
 * engine). Never a default. `relationship` is REQUIRED: a caller that did not read it cannot
 * call this, so a stated-single couple can never be taxed on its pooled income because a
 * select forgot it.
 */
export function pooledFilingStatusOf(
  stated: string | null | undefined,
  members: readonly {
    readonly id?: string;
    readonly isDependent?: boolean | null;
    readonly relationship: string | null;
    readonly dateOfBirth?: Date | null;
  }[],
  now: Date,
): TaxBasisFilingStatus | null {
  const status = normalizeFilingStatus(stated ?? null);
  if (status == null) return null;
  const read: TaxBasisMember[] = members.map((m) => ({
    id: m.id,
    isDependent: m.isDependent ?? false,
    relationship: m.relationship,
    dateOfBirth: m.dateOfBirth ?? null,
  }));
  return resolveFilingUnit(status, read, now) == null ? status : null;
}

function normalizeFilingStatus(value: string | null): TaxBasisFilingStatus | null {
  if (value == null) return null;

  const v = value === "QUALIFYING_SURVIVING_SPOUSE" ? "QUALIFYING_WIDOW" : value;
  return (FILING_STATUSES as readonly string[]).includes(v) ? (v as TaxBasisFilingStatus) : null;
}

export function statusDependentFiguresWithheld(basis: Pick<TaxBasis, "filing" | "filingUnit">): boolean {
  return basis.filing !== "STATED" || basis.filingUnit != null;
}

/**
 * Which `TaxBasis` field answers each household-data-registry fact the `after_tax_figures`
 * capability requires.
 */
export const TAX_BASIS_FIELD_BY_FACT = {
  tax_filing_status: "filing",
  tax_state: "state",
} as const satisfies Record<string, keyof TaxBasis>;

export type TaxBasisFactId = keyof typeof TAX_BASIS_FIELD_BY_FACT;

/**
 * Whether a registry fact reads PRESENT on this basis — the completeness predicate. A fact is
 * present when the HOUSEHOLD supplied it: a defaulted filing status is missing (so its unlock
 * survives); a stated state is present even when its tax is `UNSUPPORTED` — asking again would
 * not help, and the label discloses the gap instead.
 */
export function taxFactPresent(
  basis: Pick<TaxBasis, "filing" | "state">,
  factId: TaxBasisFactId,
): boolean {
  switch (factId) {
    case "tax_filing_status":
      return basis.filing === "STATED";
    case "tax_state":
      return basis.state !== "NOT_INCLUDED";
  }
}

/**
 * The state a year's tax was computed on. Without a move it is the household's own basis,
 * exactly. With one, it reads the tax engine's own outcome for that year
 * (`ProjectionYear.residency` / `TaxResult.residency`) — never recomputed — and carries the
 * placeholder sentences the year owes.
 */
export interface YearStateBasis {
  /** The states the year's state tax was computed in, in date order (none on file → empty). */
  readonly stateCodes: readonly string[];
  /** As `TaxBasis.state`, for the year: a state in it with no rules → `UNSUPPORTED`. */
  readonly state: StateBasis;
  readonly says: readonly ResidencySay[];
}

export function stateBasisForYear(basis: TaxBasis, residency?: ResidencyOutcome | null): YearStateBasis {
  if (residency == null) {
    return { stateCodes: basis.stateCode == null ? [] : [basis.stateCode], state: basis.state, says: [] };
  }
  const codes = residency.periods.map((p) => p.stateCode);
  const stateCodes = codes.filter((c): c is string => c != null);
  const state: StateBasis = codes.some((c) => c != null && STATE_TAX_RULES[c] == null)
    ? "UNSUPPORTED"
    : stateCodes.length === 0
      ? "NOT_INCLUDED"
      : "STATED";
  return { stateCodes, state, says: residency.says };
}
