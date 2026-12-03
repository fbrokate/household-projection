/** When a planned row happens — ONE RESOLVER. */

/** The three answers to *what does this row's year follow*. */
export type MilestoneAnchor = "YEAR" | "AGE" | "AT_RETIREMENT";

/** A member, as far as anchoring needs one. `ProjectionMember` satisfies it. */
export interface AnchorMember {
  readonly memberId: string;
  /** Whole years old in the plan's first year; `null` when no DOB is on file. */
  readonly currentAge: number | null;
  /** The age this member stops working in the plan. */
  readonly retirementAge: number;
}

/** A row, as far as anchoring needs one. `ProjectionMilestone` satisfies it. */
export interface AnchoredRow {
  readonly anchor: MilestoneAnchor;
  readonly type: string;
  readonly triggerYear: number | null;
  readonly triggerAge: number | null;
  readonly memberId?: string | null;
}

/**
 * The YEAR a row resolves to, or `null` when it cannot be placed.
 *
 * `members` in primary order; `currentYear` is the plan's first year (the engine's
 * `currentYear`).
 */
export function anchorYearOf(
  ms: AnchoredRow,
  members: readonly AnchorMember[],
  currentYear: number,
): number | null {
  switch (ms.anchor) {
    case "YEAR":
      return ms.triggerYear;
    case "AGE": {
      const primaryAge = members[0]?.currentAge ?? null;
      if (ms.triggerAge == null || primaryAge == null) return null;
      return currentYear + (ms.triggerAge - primaryAge);
    }
    case "AT_RETIREMENT": {
      const own =
        ms.type !== "RETIREMENT" && ms.memberId != null
          ? members.find((m) => m.memberId === ms.memberId)
          : undefined;
      const who = own ?? members[0];
      if (who == null || who.currentAge == null) return null;
      return currentYear + (who.retirementAge - who.currentAge);
    }
    default:

      throw new Error(
        `anchorYearOf: row ${JSON.stringify((ms as { name?: unknown }).name ?? ms.type)} has no valid anchor ` +
          `(got ${String((ms as { anchor?: unknown }).anchor)}). Every writer and producer states one.`,
      );
  }
}

export function anchorForTriggers(row: {
  readonly type: string;
  readonly triggerYear: number | null | undefined;
  readonly triggerAge: number | null | undefined;
}): MilestoneAnchor {
  if (row.triggerYear != null) return "YEAR";
  if (row.type === "RETIREMENT") return "AT_RETIREMENT";
  if (row.triggerAge != null) return "AGE";
  return "YEAR";
}

/** Whole years between `dob` and `now` (365.25-day years), `null` without a DOB. */
export function wholeYearsOld(dob: Date | null, now: Date): number | null {
  if (!dob) return null;
  return Math.floor((now.getTime() - dob.getTime()) / (365.25 * 24 * 60 * 60 * 1000));
}

/** The retirement age a member without a stored one is planned at. */
export const DEFAULT_RETIREMENT_AGE = 65;
