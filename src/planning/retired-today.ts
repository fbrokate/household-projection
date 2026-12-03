/** One rule for "This household is retired today". */

export function memberRetiredInYear(
  member: { readonly currentAge: number | null; readonly retirementAge: number },
  yearIndex: number,
): boolean {
  return member.currentAge != null && member.currentAge + yearIndex >= member.retirementAge;
}

export interface RetiredTodayInput {
  /** The engine's `summary.retirementYear` — the primary's, under `PRIMARY_MEMBER_ORDER`. */
  readonly retirementYear: number | null;
  /** The plan's first projected year (`years[0].year`), or `null` when nothing ran. */
  readonly firstYear: number | null;
  /** The engine's members, each with the age the plan opened at and its stop age. */
  readonly members: ReadonlyArray<{
    readonly currentAge: number | null;
    readonly retirementAge: number;
  }>;
}

/** `true` when the household is living its retirement in the plan's base year. */
export function isRetiredToday(input: RetiredTodayInput): boolean {
  const { retirementYear, firstYear, members } = input;
  if (retirementYear != null && firstYear != null && retirementYear <= firstYear) {
    return true;
  }
  const withAges = members.filter((m) => m.currentAge != null);
  if (withAges.length === 0) return false;
  return withAges.every((m) => (m.currentAge as number) >= m.retirementAge);
}
