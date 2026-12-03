/** A minimal household for the wage-only tax KATs: plain data, no clock, no randomness. */

export interface HouseholdMemberFacts {
  readonly ref: string;
  readonly name: string;
  readonly annualSalary: number;
}

export interface HouseholdFacts {
  readonly seed: string;
  readonly spec: {
    readonly filingStatus: string | null;
    readonly taxState: string | null;
    readonly members: readonly HouseholdMemberFacts[];
  };
}

export function member(
  fields: Partial<HouseholdMemberFacts> & Pick<HouseholdMemberFacts, "ref">,
): HouseholdMemberFacts {
  return { name: "Alex", annualSalary: 90_000, ...fields };
}

export function buildHouseholdFacts(input: {
  readonly seed: string;
  readonly name?: string;
  readonly filingStatus?: string | null;
  readonly taxState?: string | null;
  readonly members?: readonly HouseholdMemberFacts[];
}): HouseholdFacts {
  return {
    seed: input.seed,
    spec: {
      filingStatus: input.filingStatus === undefined ? "SINGLE" : input.filingStatus,
      taxState: input.taxState === undefined ? "TX" : input.taxState,
      members: input.members ?? [member({ ref: "self" })],
    },
  };
}
