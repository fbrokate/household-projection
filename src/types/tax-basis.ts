export type TaxBasisFilingStatus =
  | "SINGLE"
  | "MARRIED_FILING_JOINTLY"
  | "MARRIED_FILING_SEPARATELY"
  | "HEAD_OF_HOUSEHOLD"
  | "QUALIFYING_WIDOW";

/** `STATED` — the household told us. `DEFAULTED` — derived from who is in the plan. */
export type FilingBasis = "STATED" | "DEFAULTED";

/**
 * `STATED` — a state is on file and its tax is computed. `NOT_INCLUDED` — no state is on file,
 * and state tax is left out.
 */
export type StateBasis = "STATED" | "NOT_INCLUDED" | "UNSUPPORTED";

/**
 * `STATED` — a city we tax, paired with its state. `NONE` — no city on file (not disclosed:
 * city tax is the exception). `UNRECOGNIZED` — a city is on file that we do not tax (an
 * unknown name, or a city whose state is not the one on file), and it IS disclosed: it is a
 * stated fact we are ignoring.
 */
export type CityBasis = "STATED" | "NONE" | "UNRECOGNIZED";

/** What decided who claims the children. */
export type ClaimantArm = "knownPay" | "takeHome" | "firstAdult";

/**
 * One of a household's returns. Who is on it (member ids) and the status it files — the status
 * it files when it does NOT claim the household's dependents; the claimant's status is
 * `FilingUnit.claimant`.
 */
export interface FilingReturn {
  readonly status: TaxBasisFilingStatus;
  /** The adults on this return, by `HouseholdMember.id`, in member order. */
  readonly filers: readonly string[];
}

/**
 * A household that files more than one return.
 *
 * An unmarried couple files two returns; a married couple filing separately files two; every
 * other adult who is not on a marriage's return files their own. The household's tax is the
 * SUM of each return's tax — never one return on the pooled income.
 */
export interface FilingUnit {
  /** Two or more returns, in member order. */
  readonly returns: readonly FilingReturn[];
  /**
   * Who claims the household's dependents, when it is not already fixed by a single return —
   * DECIDED ONCE, before any tax runs, and carried here. `memberId` — the adult whose return
   * claims them and files `status` (head of household when a dependent qualifies); every
   * reader (the split, the gross-up, the projection) reads it here and none re-picks. `arm` —
   * what decided it (`knownPay` · `takeHome` · `firstAdult`); only the first two may say "the
   * higher earner". It is an ASSUMPTION, labelled wherever a figure is. `null` — no dependents
   * on file.
   */
  readonly claimant: { readonly memberId: string; readonly arm: ClaimantArm; readonly status: TaxBasisFilingStatus } | null;
}

export interface TaxBasis {
  /** The status every tax figure was computed on — stated, or the default. */
  readonly filingStatus: TaxBasisFilingStatus;
  /** The state tax was computed for; `null` when none is on file. */
  readonly stateCode: string | null;
  /** The city tax was computed for (a `CITY_TAX_RULES` key); `null` when none applies. */
  readonly cityCode: string | null;
  readonly filing: FilingBasis;
  readonly state: StateBasis;
  readonly city: CityBasis;
  /**
   * The city text on file when `city` is `UNRECOGNIZED` — so the disclosure can name what we
   * ignored. `null` otherwise.
   */
  readonly unrecognizedCity: string | null;

  readonly openingMinimumTaxCredit?: number;
  /**
   * The household's returns when it files More than one. ABSENT for a
   * household that files one return (on `filingStatus`), so every such household keeps its
   * basis — and its Monte Carlo key — byte for byte. When present, `filingStatus` is NOT a
   * status any figure may be taxed on alone: tax goes through `computeHouseholdTax`, and the
   * figures whose meaning is per return are withheld (`statusDependentFiguresWithheld`).
   */
  readonly filingUnit?: FilingUnit;
}
