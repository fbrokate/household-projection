/**
 * The divorce arm's household rules — Who can divorce, who leaves, what the Remaining
 * household spends, how it files.
 *
 * Four rules, each read off a fact the rest of the engine already reads — none is a second
 * predicate.
 *
 * 1. A divorce needs a marriage. `no_partner_on_file` fires unless the
 *    household Files as married — `resolveTaxBasis(…).filingStatus`, the stated
 *    status or `defaultFilingStatus`, is `MARRIED_FILING_JOINTLY` or
 *    `MARRIED_FILING_SEPARATELY` — and `filingUnitCandidates` holds two or
 *    more. Two adults are not a marriage: three unstated adults (parents and a
 *    grown child) default to `SINGLE` and are refused; a `PARTNER` is not a
 *    filing-unit candidate, so an unmarried couple's separation is not this arm.
 * 2. The departing member is one of the married pair. The stated
 *    `SPOUSE` or the self (`resolveSelfMember`) when a spouse is stated;
 *    otherwise one of the filing-unit candidates. Anyone else, or no one →
 *    `departing_member_invalid`. The flow's default and its *who is leaving*
 *    question are the flow's; no default is guessed here.
 * 3. The remaining household's spending: the square-root
 *    equivalence scale — `((n − 1) ÷ n) ^ 0.5`, `n` the household members in the
 *    projection in the divorce month, dependents included (they stay with the
 *    remaining household). The exponent is a REGISTER entry, not a literal here
 *    (`SOURCED_GOAL_DEFAULTS.separationSpendingScaleExponent`).
 * 4. Filing after: status is fixed on 31 December (§7703(a)(1)),
 *    so the divorce year and every later year file `HEAD_OF_HOUSEHOLD` while a
 *    dependent on file is under 19 on 31 December (§2(b), §152(c)(3)), else
 *    `SINGLE`. Under 19 only: student status is not on file, and over-claiming
 *    head of household understates tax. A dependent with no birth year on file
 *    does not qualify — the same direction.
 *
 * The refusal words are typed codes; the `code` is the contract, as in
 * `moment-write-refusals.ts`.
 */
import { isSpouse, resolveSelfMember } from "../common/household-members.js";
import { filingUnitCandidates, type TaxBasisMember } from "../tax/tax-basis.js";
import type { TaxBasisFilingStatus } from "../types/tax-basis.js";
import { qualifiesHeadOfHousehold } from "../tax/dependent-age.js";

/** The two typed refusals of the divorce arm. Every writer maps each to HTTP 422. */
export type DivorceWriteRefusalCode =
  | "no_partner_on_file"
  | "departing_member_invalid"

  | "asset_split_without_divorce";

export interface DivorceWriteRefusal {
  readonly code: DivorceWriteRefusalCode;

  readonly error: DivorceWriteRefusalCode;
  readonly lineIndex: null;
}

/** A household member, as these rules read one. */
export interface DivorceRuleMember extends TaxBasisMember {
  readonly id: string;
}

export interface DivorceWriteInput {
  /** `resolveTaxBasis(…).filingStatus` — the stated status, else the default. */
  readonly filingStatus: TaxBasisFilingStatus;
  readonly members: readonly DivorceRuleMember[];
  /** The row's `memberId` — who leaves. */
  readonly departingMemberId: string | null;
  /** The instant ages are read at (the writer's `now`). */
  readonly now: Date;
}

const MARRIED: ReadonlySet<TaxBasisFilingStatus> = new Set<TaxBasisFilingStatus>([
  "MARRIED_FILING_JOINTLY",
  "MARRIED_FILING_SEPARATELY",
]);

function refusal(code: DivorceWriteRefusalCode): DivorceWriteRefusal {
  return { code, error: code, lineIndex: null };
}

/**
 * The married pair a departing member must come from: the stated spouse(s), plus the self when
 * a spouse is stated; otherwise every filing-unit candidate.
 */
export function marriedPair<M extends DivorceRuleMember>(members: readonly M[], now: Date): readonly M[] {
  const candidates = filingUnitCandidates(members, now) as M[];
  const spouses = candidates.filter(isSpouse);
  if (spouses.length === 0) return candidates;
  const self = resolveSelfMember(members, now)?.member;
  return self == null || spouses.some((s) => s.id === self.id) ? spouses : [...spouses, self];
}

/** The milestone type a divorce row is written as. */
export const DIVORCE_MILESTONE_TYPE = "DIVORCE";

/**
 * Whether a row of `type` with these lines is the divorce arm's to judge, and the
 * refusal a NON-divorce row earns for carrying a split. `"divorce"` → call
 * `divorceWriteRefusal`; `null` → nothing to refuse.
 */
export function rowAsksDivorceRefusal(
  type: string,
  lines: readonly { readonly kind: string }[],
): "divorce" | DivorceWriteRefusal | null {
  if (type === DIVORCE_MILESTONE_TYPE) return "divorce";
  return lines.some((l) => l.kind === "ASSET_SPLIT") ? refusal("asset_split_without_divorce") : null;
}

/** The refusal a divorce row earns, or `null` when it may be written. */
export function divorceWriteRefusal(input: DivorceWriteInput): DivorceWriteRefusal | null {
  const candidates = filingUnitCandidates(input.members, input.now);
  if (!MARRIED.has(input.filingStatus) || candidates.length < 2) {
    return refusal("no_partner_on_file");
  }
  const pair = marriedPair(input.members, input.now);
  if (input.departingMemberId == null || !pair.some((m) => m.id === input.departingMemberId)) {
    return refusal("departing_member_invalid");
  }
  return null;
}

/** A household member as the head count reads one: a dependent counts from birth. */
export interface HeadCountMember {
  readonly isDependent: boolean;
  /** `"Yyyy-mm-dd"` (or longer ISO); `null` = on file, birth unknown — counted. */
  readonly dateOfBirth: string | null;
}

/**
 * `n` for the equivalence scale: the household members in the projection in month `monthIndex`
 * (`year × 12 + month − 1`) — every adult on file, and every dependent on file born by that
 * month. A dependent with no date of birth on file counts: they are on file.
 */
export function householdHeadCountAt(members: readonly HeadCountMember[], monthIndex: number): number {
  let n = 0;
  for (const m of members) {
    if (!m.isDependent || m.dateOfBirth == null) {
      n += 1;
      continue;
    }
    const y = Number(m.dateOfBirth.slice(0, 4));
    const mo = Number(m.dateOfBirth.slice(5, 7));
    if (!Number.isFinite(y) || !Number.isFinite(mo) || y * 12 + (mo - 1) <= monthIndex) n += 1;
  }
  return n;
}

/**
 * The remaining household's spending, as a share of the household's: `((n − 1) ÷ n) ^
 * exponent`, the exponent the register's (0.5, the OECD square-root scale). `null` when there
 * is no one left to scale (`n < 2`) — a one-person household cannot divorce (rule 1), and the
 * writer refuses it first.
 */
export function separationSpendingShare(n: number, exponent: number): number | null {
  if (!Number.isFinite(n) || n < 2 || !Number.isFinite(exponent)) return null;
  return Math.pow((n - 1) / n, exponent);
}

/**
 * The filing status from the divorce year on, for calendar `year`: `HEAD_OF_HOUSEHOLD` while a
 * dependent on file is under 19 on 31 December of `year` — born by then (`bornByEndOf`) and
 * aged under 19 at year end (`dependentAgeAtYearEnd`, the tax engine's one dependent-age rule)
 * — else `SINGLE`. An undated dependent does not qualify.
 */
export function filingStatusAfterDivorce(
  year: number,
  dependentBirthDates: readonly (Date | null)[],
): TaxBasisFilingStatus {
  // The ONE head-of-household predicate — a future year, so an undated dependent does not
  // qualify.
  return qualifiesHeadOfHousehold(dependentBirthDates, year, "does-not-qualify") ? "HEAD_OF_HOUSEHOLD" : "SINGLE";
}
