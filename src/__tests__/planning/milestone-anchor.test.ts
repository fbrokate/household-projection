import { describe, it, expect } from "vitest";
import {
  anchorYearOf,
  anchorForTriggers,
  wholeYearsOld,
  type AnchorMember,
} from "../../planning/milestone-anchor.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";

const YEAR = 2026;
const ALEX: AnchorMember = { memberId: "alex", currentAge: 32, retirementAge: 63 };
const SAM: AnchorMember = { memberId: "sam", currentAge: 34, retirementAge: 60 };
const MEMBERS = [ALEX, SAM];

const row = (over: Partial<Parameters<typeof anchorYearOf>[0]>) => ({
  anchor: "YEAR" as const,
  type: "CUSTOM",
  triggerYear: null,
  triggerAge: null,
  memberId: null,
  ...over,
});

describe("anchorYearOf — the three anchors", () => {
  it("YEAR is the row's year, and a YEAR row with no year is unplaced", () => {
    expect(anchorYearOf(row({ triggerYear: 2031 }), MEMBERS, YEAR)).toBe(2031);
    expect(anchorYearOf(row({}), MEMBERS, YEAR)).toBeNull();
  });

  it("AGE follows the PRIMARY's age, never the row's member", () => {
    const r = row({ anchor: "AGE", triggerAge: 40, memberId: "sam" });
    expect(anchorYearOf(r, MEMBERS, YEAR)).toBe(2034); // Alex 32 → 40 in 2034
  });

  it("AGE with no known primary age is unplaced", () => {
    expect(anchorYearOf(row({ anchor: "AGE", triggerAge: 40 }), [{ ...ALEX, currentAge: null }], YEAR)).toBeNull();
  });

  it("a RETIREMENT row AT_RETIREMENT follows the PRIMARY (the household-level stage chain), even when it names a member", () => {
    const r = row({ anchor: "AT_RETIREMENT", type: "RETIREMENT", memberId: "sam" });
    expect(anchorYearOf(r, MEMBERS, YEAR)).toBe(2057); // Alex stops at 63
  });

  it("any other row AT_RETIREMENT follows its OWN member when that member is in the plan", () => {
    const r = row({ anchor: "AT_RETIREMENT", type: "HOME_PURCHASE", memberId: "sam" });
    expect(anchorYearOf(r, MEMBERS, YEAR)).toBe(2052);
  });

  it("…and the primary when its member is not in the plan, or it names none", () => {
    expect(anchorYearOf(row({ anchor: "AT_RETIREMENT", memberId: "gone" }), MEMBERS, YEAR)).toBe(2057);
    expect(anchorYearOf(row({ anchor: "AT_RETIREMENT" }), MEMBERS, YEAR)).toBe(2057);
  });
});

describe("anchorForTriggers — the goals_d3_expand rule, for a legacy body", () => {
  it("a stated year wins, over an age and over RETIREMENT", () => {
    expect(anchorForTriggers({ type: "RETIREMENT", triggerYear: 2050, triggerAge: 60 })).toBe("YEAR");
  });
  it("RETIREMENT with no year follows retirement; another row with an age follows the age", () => {
    expect(anchorForTriggers({ type: "RETIREMENT", triggerYear: null, triggerAge: 63 })).toBe("AT_RETIREMENT");
    expect(anchorForTriggers({ type: "CHILD_COLLEGE", triggerYear: null, triggerAge: 55 })).toBe("AGE");
  });
  it("neither is YEAR with no year — unplaced, no effect", () => {
    expect(anchorForTriggers({ type: "CUSTOM", triggerYear: null, triggerAge: null })).toBe("YEAR");
  });
});

describe("wholeYearsOld", () => {
  it("counts whole 365.25-day years to the instant", () => {
    expect(wholeYearsOld(new Date("1994-03-12T00:00:00Z"), new Date("2026-09-13T12:00:00Z"))).toBe(32);
    expect(wholeYearsOld(null, new Date())).toBeNull();
  });
});

function member(over: Partial<ProjectionMember>): ProjectionMember {
  return {
    memberId: "alex",
    name: "Alex",
    currentAge: 32,
    retirementAge: 63,
    currentAnnualSalary: 100_000,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    salaryByYear: {},
    incomeSources: [],
    ...over,
  };
}

function cost(name: string, anchor: ProjectionMilestone["anchor"], triggerAge: number | null): ProjectionMilestone {
  return {
    name,
    type: "CUSTOM",
    triggerYear: null,
    triggerAge,
    anchor,
    memberId: null,
    // A $10,000 one-off stored in its base year (2000 here, an offset — the re-basing rule
    // places it at the anchor).
    costLines: [
      { kind: "ONE_OFF_COST", label: name, amount: 10_000, share: null, startsAtYear: 2000, startsAtMonth: 1, runsForMonths: null },
    ],
  };
}

function input(retirementAge: number): ProjectionInput {
  return {
    assumptions: defaultProjectionAssumptions(),
    members: [member({ retirementAge })],
    milestones: [cost("At retirement", "AT_RETIREMENT", null), cost("At 50", "AGE", 50)],
    snapshot: {
      totalAssets: 500_000,
      totalLiabilities: 0,
      investmentAssets: 400_000,
      cashAssets: 100_000,
      currentAnnualIncome: 100_000,
      currentAnnualSpending: 60_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    },
    projectionYears: 50,
  } as ProjectionInput;
}

/** The years in which `oneTimeCost` carries a $10,000 line (the two rows). */
const costYears = (retirementAge: number): number[] =>
  runProjection(input(retirementAge), { currentYear: YEAR })
    .years.filter((y) => y.oneTimeCost >= 10_000 - 0.01)
    .map((y) => y.year);

describe("the retirement dial moves an AT_RETIREMENT row by the same years; an AGE row does not", () => {
  it("63 → 60 moves the AT_RETIREMENT cost 2057 → 2054 and leaves the age-50 cost in 2044", () => {
    expect(costYears(63)).toEqual([2044, 2057]);
    expect(costYears(60)).toEqual([2044, 2054]);
  });
});
