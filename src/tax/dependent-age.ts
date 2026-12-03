/** A dependent's age on December 31 of `taxYear`, or `null` when undated. */
export function dependentAgeAtYearEnd(
  dateOfBirth: Date | null | undefined,
  taxYear: number,
): number | null {
  if (dateOfBirth == null || Number.isNaN(dateOfBirth.getTime())) return null;

  const birthYear = dateOfBirth.getUTCFullYear();
  const birthMonth = dateOfBirth.getUTCMonth();
  const birthDay = dateOfBirth.getUTCDate();

  // December 31 of the tax year, in UTC. A birthday on or before that date has happened;
  // December 31 itself counts (a child born that day is 0, not −1).
  const hadBirthday = birthMonth < 11 || (birthMonth === 11 && birthDay <= 31);
  const age = taxYear - birthYear - (hadBirthday ? 0 : 1);
  return age;
}

/**
 * Was this dependent alive at any point in `taxYear`?
 *
 * The missing half of the rule. `false` for a child born in a LATER year — and a dependent
 * that fails this counts for NOTHING: not the $2,000 child credit, not the $500
 * other-dependent credit, not the dependent count.
 */
export function bornByEndOf(
  dateOfBirth: Date | null | undefined,
  taxYear: number,
): boolean {
  if (dateOfBirth == null || Number.isNaN(dateOfBirth.getTime())) return false;
  return dateOfBirth.getUTCFullYear() <= taxYear;
}

export type DependentBucket =

  | "UNDER_17"
  /** 17 or older — the §24(h)(4) other-dependent credit. */
  | "AGE_17_PLUS"
  /**
   * Counts for nothing: not yet born by the end of the tax year, or undated.
   *
   * An UNDATED dependent also lands here, and that is the conservative direction: claiming a
   * credit for a dependent whose age we do not know is asserting a fact about them, and the
   * household can correct a missing DOB.
   */
  | "NOT_COUNTED";

/** The one rule. Which bucket a dependent falls in for `taxYear`. */
export function dependentBucket(
  dateOfBirth: Date | null | undefined,
  taxYear: number,
): DependentBucket {
  if (!bornByEndOf(dateOfBirth, taxYear)) return "NOT_COUNTED";
  const age = dependentAgeAtYearEnd(dateOfBirth, taxYear);
  if (age == null || age < 0) return "NOT_COUNTED";
  return age < 17 ? "UNDER_17" : "AGE_17_PLUS";
}

/** One dependent as the year's tax reads them: a date of birth and the relationship on file. */
export interface TaxDependentFacts {
  /** UTC midnight of the date of birth; `null` = on file, undated (counts for nothing). */
  readonly dateOfBirth: Date | null | undefined;
  /** `HouseholdMember.relationship` — only `"CHILD"` is a qualifying child here. */
  readonly relationship: string | null | undefined;
}

/**
 * The year's qualifying children, by the two ages the tax engine reads (`TaxDependents`'
 * shape).
 */
export interface QualifyingChildren {
  readonly childrenUnder17: number;
  /** 17 or more at 31 December, counted (see the rule) — the $500 other-dependent credit. */
  readonly childrenAge17Plus: number;
}

/** The year's qualifying children — The one function every tax figure calls. */
export function qualifyingChildrenOfYear(
  dependents: readonly TaxDependentFacts[],
  taxYear: number,
  firstYear: number,
): QualifyingChildren {
  let childrenUnder17 = 0;
  let childrenAge17Plus = 0;
  for (const d of dependents) {
    if (d.relationship !== "CHILD") continue;
    if (dependentBucket(d.dateOfBirth, taxYear) === "NOT_COUNTED") continue;
    const age = dependentAgeAtYearEnd(d.dateOfBirth, taxYear)!;
    if (age < 17) childrenUnder17++;
    else if (taxYear === firstYear || age < 19) childrenAge17Plus++;
  }
  return { childrenUnder17, childrenAge17Plus };
}

export const PLANNED_CHILD_SAME_CHILD_MONTHS = 6;

/**
 * A goal row as this rule reads it: the type and its due month ("YYYY-MM"), read from the
 * stored params by `plannedChildDueMonth` — the engine's milestone carries the same field.
 */
export interface PlannedChildGoalFacts {
  readonly type: string;
  readonly dueMonth?: string | null;
}

/**
 * The one reader of a Baby goal's due month: `paramsJson.when` of a valid CHILD_BIRTH goal, or
 * `null` (another type, or no valid params — undated).
 */
export function plannedChildDueMonth(type: string, params: unknown): string | null {
  if (type !== "CHILD_BIRTH" || typeof params !== "object" || params === null) return null;
  const when = (params as { readonly when?: unknown }).when;
  return typeof when === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(when) ? when : null;
}

/**
 * The engine milestone's `dueMonth` field for a row, to spread: `{ dueMonth }` on a dated
 * Baby, `{}` on every other row, so no other row's shape (or Monte Carlo key) moves. Every
 * place that lays a goal into a run spreads this, so a Baby carries its child wherever it is
 * priced.
 */
export function plannedChildDueField(type: string, params: unknown): { readonly dueMonth?: string } {
  const due = plannedChildDueMonth(type, params);
  return due != null ? { dueMonth: due } : {};
}

/** A planned child as it joins the list: dated, and a CHILD. */
export interface PlannedChild {
  readonly dateOfBirth: Date;
  readonly relationship: "CHILD";
}

export function withPlannedChildren<T extends TaxDependentFacts>(
  dependents: readonly T[],
  countedGoals: readonly PlannedChildGoalFacts[],
): (T | PlannedChild)[] {
  const out: (T | PlannedChild)[] = [...dependents];
  const monthIndex = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
  const taken = new Set<number>();
  for (const g of countedGoals) {
    if (g.type !== "CHILD_BIRTH" || g.dueMonth == null) continue;
    const [y, m] = g.dueMonth.split("-").map(Number) as [number, number];
    if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) continue;
    const due = new Date(Date.UTC(y, m - 1, 1));
    const same = dependents.findIndex(
      (d, i) =>
        !taken.has(i) &&
        d.relationship === "CHILD" &&
        d.dateOfBirth != null &&
        Math.abs(monthIndex(d.dateOfBirth) - monthIndex(due)) <= PLANNED_CHILD_SAME_CHILD_MONTHS,
    );
    if (same >= 0) {
      taken.add(same);
      continue;
    }
    out.push({ dateOfBirth: due, relationship: "CHILD" });
  }
  return out;
}

/**
 * Does a dependent on file make a filer head of household in `taxYear`? — the ONE predicate.
 * Read by the filing default and by the divorce arm's filing step.
 *
 * A qualifying child for §2(b) is under 19 on 31 December (§152(c)(3)(A)) and born by then.
 * Student status (under 24) and permanent disability are not on file, so they never qualify a
 * child here — the conservative direction.
 *
 * `undated` says what a dependent with NO date of birth does, and it is the one
 * place the two callers differ, for a stated reason:
 *   · `"qualifies"` — the filing DEFAULT, read for the plan's own year: the
 *     household told us a child is at home, so the child is assumed to qualify, and the default is
 *     labelled assumed;
 *   · `"does-not-qualify"` — a FUTURE year's step (the divorce arm): whether an
 *     undated child is still under 19 years from now is unknowable, and
 *     over-claiming head of household understates tax.
 */
export function qualifiesHeadOfHousehold(
  dependentBirthDates: readonly (Date | null | undefined)[],
  taxYear: number,
  undated: "qualifies" | "does-not-qualify",
): boolean {
  return dependentBirthDates.some((dob) => {
    if (dob == null || Number.isNaN(dob.getTime())) return undated === "qualifies";
    if (!bornByEndOf(dob, taxYear)) return false;
    const age = dependentAgeAtYearEnd(dob, taxYear);
    return age != null && age < 19;
  });
}
