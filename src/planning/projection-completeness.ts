import type { ProjectionInput } from "./projection-engine.js";
import { taxFactPresent } from "../tax/tax-basis.js";

/**
 * How much of the household we actually know, and therefore what the result is entitled to
 * claim.
 */
export type ProjectionCompletenessBasis = "COMPLETE" | "PARTIAL" | "CANNOT_PROJECT";

export interface ProjectionCompleteness {
  readonly basis: ProjectionCompletenessBasis;
  /**
   * Fact ids the `projection_curve` capability REQUIRES and the household does
   * not have. Non-empty exactly when `basis === "CANNOT_PROJECT"`.
   */
  readonly missingRequired: readonly string[];
  /** Fact ids that would improve the answer and are absent. */
  readonly missingImproving: readonly string[];

  readonly licence: ProjectionLicence;
}

export type ProjectionLicence = "WITHHELD" | "STATED" | "OBSERVED";

export type PrerequisiteBasis = "STATED" | "OBSERVED" | "ABSENT";

/** The five prerequisites, as the gate reads them. */
export interface ProjectionPrerequisites {
  readonly earnersWithoutIncome: readonly string[];

  readonly adultsWithoutBirthDate: readonly string[];

  readonly earnersWithoutRetirementAge: readonly string[];

  readonly spending: PrerequisiteBasis;

  readonly savings: PrerequisiteBasis;

  readonly earnersOnEstimatedPay: readonly string[];

  readonly earnersOnObservedPay?: readonly string[];

  readonly earnersOnPayOfRecord?: readonly string[];

  readonly statementAccountOnFile: boolean;

  readonly selfMemberId?: string | null;
}

/**
 * The registry fact id each prerequisite is reported under. `projection_curve` REQUIRES
 * exactly these.
 */
export const PREREQUISITE_FACT_IDS = Object.freeze({
  P1: "earner_income",
  P2: "member_date_of_birth",
  P3: "stated_retirement_age",
  P4: "stated_spending",
  P5: "stated_savings",
} as const);

export function licenceBasisOf(
  fact: "spending" | "savings",
  basis: "STATED" | "OBSERVED" | "YIELDED" | "ABSENT",
  carriedBy: string | null,
): PrerequisiteBasis {
  if (basis === "ABSENT" || carriedBy == null) return "ABSENT";

  if (fact === "savings") return carriedBy === "STATED_ESTIMATE" ? "STATED" : "OBSERVED";

  return basis === "STATED" ? "STATED" : "OBSERVED";
}

/** The minimum of the fact bases the gate reads. */
export interface PrerequisiteSource {
  readonly pay: Readonly<Record<string, { readonly basis: string }>>;
  readonly dateOfBirth: Readonly<Record<string, { readonly basis: string }>>;
  readonly retirementAge: Readonly<Record<string, { readonly basis: string }>>;
  readonly spending: { readonly basis: "STATED" | "OBSERVED" | "YIELDED" | "ABSENT"; readonly carriedBy: string | null };
  readonly savings: { readonly basis: "STATED" | "OBSERVED" | "YIELDED" | "ABSENT"; readonly carriedBy: string | null };
}

const NOT_AN_EARNER: ReadonlySet<string> = new Set(["RETIRED", "NOT_EMPLOYED"]);

export function isEarner(employmentStatus: string | null): boolean {
  return employmentStatus == null || !NOT_AN_EARNER.has(employmentStatus);
}

/**
 * The presence source → the gate's five prerequisites. `adults` are the household's
 * non-dependent members with their stated work status (null = not stated, which is an earner:
 * nothing says they are not working).
 */
export function projectionPrerequisites(
  source: PrerequisiteSource,
  adults: readonly {
    readonly id: string;
    readonly employmentStatus: string | null;
    /** The member's own stated annual income on the plan, or null. */
    readonly statedIncome: number | null;
    /** `payCarriesAnEstimate` for this member. */
    readonly payByEstimate: boolean;

    readonly payByObserved?: boolean;

    readonly payOfRecord?: boolean;

    readonly isSelf?: boolean;
  }[],
  statementAccountOnFile: boolean,
): ProjectionPrerequisites {
  const earners = adults.filter((a) => isEarner(a.employmentStatus));
  const held = (r: { readonly basis: string } | undefined) => r != null && r.basis !== "ABSENT";

  return {
    earnersWithoutIncome: earners
      .filter((e) => !held(source.pay[e.id]) && e.statedIncome == null)
      .map((e) => e.id),
    adultsWithoutBirthDate: adults.filter((a) => !held(source.dateOfBirth[a.id])).map((a) => a.id),
    earnersWithoutRetirementAge: earners.filter((e) => !held(source.retirementAge[e.id])).map((e) => e.id),
    spending: licenceBasisOf("spending", source.spending.basis, source.spending.carriedBy),
    savings: licenceBasisOf("savings", source.savings.basis, source.savings.carriedBy),
    earnersOnEstimatedPay: earners.filter((e) => e.payByEstimate).map((e) => e.id),
    earnersOnObservedPay: earners.filter((e) => e.payByEstimate && e.payByObserved === true).map((e) => e.id),
    earnersOnPayOfRecord: earners.filter((e) => e.payOfRecord === true).map((e) => e.id),
    statementAccountOnFile,
    selfMemberId: adults.find((a) => a.isSelf === true)?.id ?? null,
  };
}

export function earnerPayObserved(p: ProjectionPrerequisites, memberId: string): boolean {
  return (p.earnersOnPayOfRecord ?? []).includes(memberId);
}

export interface ProjectionGate {
  readonly licence: ProjectionLicence;

  readonly missing: readonly string[];
  /** The money prerequisites held only on an estimate (what *on what you told me* rests on). */
  readonly statedOn: readonly string[];

  readonly assumed: readonly string[];

  readonly waitsOn: string | null;
}

export const DRAW_ASSUMES: ReadonlySet<string> = new Set([PREREQUISITE_FACT_IDS.P3]);

export const DRAW_ORDER: readonly string[] = Object.freeze([
  PREREQUISITE_FACT_IDS.P2,
  PREREQUISITE_FACT_IDS.P1,
  PREREQUISITE_FACT_IDS.P4,
  PREREQUISITE_FACT_IDS.P5,
]);

export function resolveProjectionGate(p: ProjectionPrerequisites): ProjectionGate {
  const ids = PREREQUISITE_FACT_IDS;
  const absent: string[] = [];
  if (p.earnersWithoutIncome.length > 0) absent.push(ids.P1);
  if (p.adultsWithoutBirthDate.length > 0) absent.push(ids.P2);
  if (p.earnersWithoutRetirementAge.length > 0) absent.push(ids.P3);
  if (p.spending === "ABSENT") absent.push(ids.P4);
  if (p.savings === "ABSENT") absent.push(ids.P5);
  const missing = absent.filter((f) => !DRAW_ASSUMES.has(f));
  const assumed = absent.filter((f) => DRAW_ASSUMES.has(f));
  const statedOn = [

    ...(p.earnersOnEstimatedPay.length > 0 ? [ids.P1] : []),
    ...(p.spending === "STATED" ? [ids.P4] : []),
    ...(p.savings === "STATED" ? [ids.P5] : []),
  ];
  const licence: ProjectionLicence = missing.length > 0 ? "WITHHELD" : statedOn.length > 0 ? "STATED" : "OBSERVED";
  const waitsOn = DRAW_ORDER.find((f) => missing.includes(f)) ?? null;
  return { licence, missing, statedOn, assumed, waitsOn };
}

/**
 * The registry facts decidable from a `ProjectionInput`, with the predicate that decides each.
 * Anything not in this map is reported by neither list — see the module header for why that is
 * the honest position rather than a gap.
 *
 * A predicate answers "should this fact be reported as MISSING?", not "is it present". This
 * resolver only ever emits missing-lists, so `false` here means *report it* and `true` means
 * *do not* — which covers both "the household has it" and "this input cannot tell". Those two
 * are genuinely different, and today they are UNOBSERVABLE, which is why they share a return
 * value.
 *
 * That is a measured statement, not an assumption.
 */
export const DETERMINABLE_FACTS: Readonly<
  Record<string, (input: ProjectionInput) => boolean>
> = Object.freeze({
  earner_income: (i) => i.prerequisites == null || i.prerequisites.earnersWithoutIncome.length === 0,

  member_date_of_birth: (i) =>
    i.prerequisites != null
      ? i.prerequisites.adultsWithoutBirthDate.length === 0
      : i.members.some((m) => m.currentAge != null),

  stated_retirement_age: (i) =>
    i.prerequisites == null || i.prerequisites.earnersWithoutRetirementAge.length === 0,

  stated_spending: (i) =>
    i.prerequisites != null
      ? i.prerequisites.spending !== "ABSENT"
      : i.snapshot.currentAnnualSpending > 0 || i.snapshot.currentAnnualIncome > 0,

  stated_savings: (i) =>
    i.prerequisites != null
      ? i.prerequisites.savings !== "ABSENT"
      : i.snapshot.totalAssets > 0 ||
        i.snapshot.totalLiabilities > 0 ||
        i.snapshot.currentAnnualSpending > 0 ||
        i.snapshot.currentAnnualIncome > 0,

  connected_accounts: (i) =>
    i.prerequisites != null
      ? i.prerequisites.statementAccountOnFile
      : i.snapshot.totalAssets > 0 || i.snapshot.totalLiabilities > 0,

  transaction_history: (i) =>
    i.prerequisites != null
      ? i.prerequisites.spending === "OBSERVED"
      : i.snapshot.currentAnnualSpending > 0 || i.snapshot.currentAnnualIncome > 0,
  /** Present iff the HOUSEHOLD stated how it files. */
  tax_filing_status: (i) => i.taxConfig != null && taxFactPresent(i.taxConfig, "tax_filing_status"),
  /** Present iff a state is on file (its tax may still be UNSUPPORTED — the label says so). */
  tax_state: (i) => i.taxConfig != null && taxFactPresent(i.taxConfig, "tax_state"),
  /**
   * A $0 Social Security default understates retirement income by the whole benefit — a
   * silent, large, one-directional error.
   */
  ss_benefit_estimate: (i) => i.members.some((m) => m.ssBenefitMonthly > 0),

  income_sources: (i) => i.members.some((m) => m.incomeSources.length > 0),

  retirement_account_tax_type: (i) => (i.snapshot.assumedTaxPoolAccountCount ?? 0) === 0,
  /**
   * What the household is actually invested in.
   *
   * Present only when the allocation was DERIVED from their own holdings.
   */
  holdings_detail: (i) =>
    i.snapshot.assetAllocationBasis == null ||
    i.snapshot.assetAllocationBasis === "HOLDINGS",
  /**
   * What the household PAID for the investments they already hold.
   *
   * Present only when every dollar of the taxable pool sits behind a position whose basis we
   * actually know. `"PARTIAL"` is reported MISSING alongside `"ASSUMED"`, and deliberately:
   * part of that pool entered at a basis ratio of 1.0, so part of the household's real gains
   * tax is still not modelled, and a half-answered fact stated as answered is the substitution
   * this registry exists to end.
   */
  // No taxable pool → nothing bought, nothing to know — the fact holds (never
  // the false sentence).
  taxable_cost_basis: (i) =>
    i.snapshot.taxableBasisSource == null ||
    i.snapshot.taxableBasisSource === "HOLDINGS" ||
    i.snapshot.taxableBasisSource === "NO_POOL",
});

/** The facts a projection requires, and the facts that sharpen one. */
export const PROJECTION_REQUIREMENTS: {
  readonly requires: readonly string[];
  readonly improvedBy: readonly string[];
} = Object.freeze({
  requires: Object.freeze(["earner_income", "member_date_of_birth", "stated_spending", "stated_savings"]),
  improvedBy: Object.freeze([
    "stated_retirement_age",
    "connected_accounts",
    "transaction_history",
    "tax_filing_status",
    "tax_state",
    "holdings_detail",
    "debt_terms",
    "retirement_account_tax_type",
    "taxable_cost_basis",
  ]),
});

/**
 * The basis for a household with no `ProjectionInput` at all — one with no non-dependent
 * members. It reports the required facts as missing.
 */
export function cannotProjectWithoutInput(): ProjectionCompleteness {
  const capability = PROJECTION_REQUIREMENTS;
  return {
    basis: "CANNOT_PROJECT",
    missingRequired: capability.requires,
    missingImproving: [],
    licence: "WITHHELD",
  };
}

/** Fact ids this input reports as MISSING, restricted to the decidable set. */
function missingFacts(input: ProjectionInput): Set<string> {
  const missing = new Set<string>();
  for (const [id, holds] of Object.entries(DETERMINABLE_FACTS)) {
    if (!holds(input)) missing.add(id);
  }
  return missing;
}

/**
 * On what basis can this input be projected, and what is missing.
 *
 * Reads the requirement lists from `PROJECTION_REQUIREMENTS`, the single declaration.
 */
export function resolveProjectionCompleteness(
  input: ProjectionInput,
): ProjectionCompleteness {
  const capability = PROJECTION_REQUIREMENTS;
  const absent = missingFacts(input);

  const missing = (id: string): boolean => absent.has(id);

  const missingRequired = capability.requires.filter(missing);
  const missingImproving = capability.improvedBy.filter(missing);

  const basis: ProjectionCompletenessBasis =
    missingRequired.length > 0
      ? "CANNOT_PROJECT"
      : missingImproving.length > 0
        ? "PARTIAL"
        : "COMPLETE";

  const licence: ProjectionLicence =
    basis === "CANNOT_PROJECT"
      ? "WITHHELD"
      : input.prerequisites != null
        ? resolveProjectionGate(input.prerequisites).licence
        : "OBSERVED";

  return { basis, missingRequired, missingImproving, licence };
}
