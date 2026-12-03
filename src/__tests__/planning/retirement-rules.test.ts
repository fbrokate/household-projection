/** The engine's two retirement rules — THE KATs. */
import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import type { CostLine } from "../../planning/cost-lines.js";

const CURRENT_YEAR = 2026;
const INFLATION = 0.025;
const SPENDING_GROWTH = 0.005;

/** A W-2 source with an id a raise can fold into. */
function salary(memberId: string, annualAmount: number) {
  return {
    id: `${memberId}-salary`,
    label: `${memberId} salary`,
    type: "W2_SALARY",
    annualAmount,
    growthRate: 0,
    annualBonus: 0,
    startYear: null,
    endYear: null,
    amountByYear: {},
    stopsAtRetirement: true,
  };
}

function member(over: Partial<ProjectionMember> & { memberId: string }): ProjectionMember {
  return {
    name: over.memberId,
    currentAge: 40,
    retirementAge: 65,
    currentAnnualSalary: 100_000,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    // No benefit and a late claim: `grossIncome` is pay and milestone dollars only.
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    salaryByYear: {},
    incomeSources: [],
    ...over,
  };
}

function monthlyIncome(amount: number, startsAtYear = CURRENT_YEAR, incomeSourceId: string | null = null): CostLine {
  return {
    kind: "MONTHLY_INCOME",
    label: "Each month",
    amount,
    share: null,
    startsAtYear,
    startsAtMonth: 1,
    runsForMonths: null,
    incomeSourceId,
  };
}

function milestone(
  over: Partial<ProjectionMilestone> & { name: string; type: string; costLines: readonly CostLine[] },
): ProjectionMilestone {
  return {
    triggerYear: CURRENT_YEAR,
    triggerAge: null,
    anchor: "YEAR",
    memberId: null,
    ...over,
  };
}

function input(over: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: {
      inflationRate: INFLATION,
      ssBenefitReduction: 0,
      returnUsLargeCap: 0.07,
      returnUsSmallCap: 0.08,
      returnIntlDeveloped: 0.06,
      returnEmergingMarkets: 0.065,
      returnUsAggregateBonds: 0.04,
      returnRealEstate: 0.06,
      returnCash: 0.02,
      returnListedReits: 0.06,
      retirementSpendingPct: 0.8,
      spendingGrowthRate: SPENDING_GROWTH,
      savingsToInvestmentsPct: 0.6,
    },
    members: [],
    milestones: [],
    snapshot: {
      totalAssets: 600_000,
      totalLiabilities: 0,
      investmentAssets: 500_000,
      cashAssets: 50_000,
      currentAnnualSpending: 96_000,
      currentAnnualIncome: 180_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.3, realEstate: 0, cash: 0.1, other: 0 },
    },
    projectionYears: 20,
    ...over,
  };
}

const run = (i: ProjectionInput) => runProjection(i, { currentYear: CURRENT_YEAR });

const entries = (i: ProjectionInput, yearIndex: number, label: string) =>
  run(i).years[yearIndex]!.incomeBySource.filter((e) => e.label === label);

// ── Rule 1 — a raise rides the earner's retirement ──

/** Alice retires at year index 5 (60 → 65); Bob at index 10 (55 → 65). */
const alice = member({ memberId: "alice", currentAge: 60, currentAnnualSalary: 100_000, incomeSources: [salary("alice", 100_000)] });
const bob = member({ memberId: "bob", currentAge: 55, currentAnnualSalary: 80_000, incomeSources: [salary("bob", 80_000)] });
const ALICE_RETIRES = 5;
const BOB_RETIRES = 10;

const aliceRaise = milestone({
  name: "Alice's raise",
  milestoneId: "ms-alice-raise",
  type: "SALARY_CHANGE",
  memberId: "alice",
  costLines: [monthlyIncome(500, CURRENT_YEAR, "alice-salary")],
});

describe("rule 1 — a work change's dollars cease in the first year its owner is retired", () => {
  const withRaise = input({ members: [alice, bob], milestones: [aliceRaise] });
  const without = input({ members: [alice, bob], milestones: [] });

  it("the year BEFORE the owner retires carries the raise, under the row's name — earned, the owner's, with the row's id", () => {
    const y = run(withRaise).years[ALICE_RETIRES - 1]!;
    const raise = y.incomeBySource.filter((e) => e.label === "Alice's raise");
    expect(raise).toEqual([
      { label: "Alice's raise", memberId: "alice", amount: 6_000, kind: "earned", milestoneId: "ms-alice-raise" },
    ]);
    // …and it is in `grossIncome`: both pays plus the raise.
    expect(y.grossIncome).toBeCloseTo(100_000 + 80_000 + 6_000, 6);
  });

  it("the owner's retirement year carries NO raise entry and no raise dollars — and every year after", () => {
    const years = run(withRaise).years;
    for (let i = ALICE_RETIRES; i < years.length; i++) {
      expect(years[i]!.incomeBySource.some((e) => e.label === "Alice's raise"), `year ${i}`).toBe(
        false,
      );
    }

    expect(years[ALICE_RETIRES]!.incomeBySource.some((e) => e.memberId === "alice")).toBe(false);
    // Bob still works: his pay, and nothing else.
    expect(years[ALICE_RETIRES]!.grossIncome).toBeCloseTo(80_000, 6);
  });

  it("the other earner's pay is untouched in every year, and the plan with the raise equals the plan without it from the owner's retirement on", () => {
    const a = run(withRaise).years;
    const b = run(without).years;
    for (let i = 0; i < a.length; i++) {
      const bobA = a[i]!.incomeBySource.filter((e) => e.memberId === "bob");
      const bobB = b[i]!.incomeBySource.filter((e) => e.memberId === "bob");
      expect(bobA, `bob, year ${i}`).toEqual(bobB);
      if (i >= ALICE_RETIRES) {
        expect(a[i]!.grossIncome, `grossIncome, year ${i}`).toBe(b[i]!.grossIncome);
        expect(a[i]!.incomeBySource, `incomeBySource, year ${i}`).toEqual(b[i]!.incomeBySource);
      } else {
        expect(a[i]!.grossIncome - b[i]!.grossIncome, `the raise, year ${i}`).toBeCloseTo(6_000, 6);
      }
    }
  });

  it("a pay CUT (a negative monthly line) ends with the pay it cut — the signed ongoingIncome ceases", () => {
    const cut = milestone({
      name: "Alice goes to four days",
      type: "SALARY_CHANGE",
      memberId: "alice",
      costLines: [monthlyIncome(-1_000, CURRENT_YEAR, "alice-salary")],
    });
    const years = run(input({ members: [alice, bob], milestones: [cut] })).years;
    expect(years[ALICE_RETIRES - 1]!.grossIncome).toBeCloseTo(180_000 - 12_000, 6);
    expect(years[ALICE_RETIRES]!.grossIncome).toBeCloseTo(80_000, 6);
    expect(years[ALICE_RETIRES]!.incomeBySource.some((e) => e.label === cut.name)).toBe(false);
  });

  it("only the DOLLARS OF PAY cease: a JOB_CHANGE's monthly expense line runs for its window past the owner's retirement", () => {
    const cobra: CostLine = {
      kind: "MONTHLY_EXPENSE",
      label: "COBRA",
      amount: 700,
      share: null,
      startsAtYear: CURRENT_YEAR,
      startsAtMonth: 1,
      runsForMonths: null,
    };
    const job = milestone({
      name: "Alice's new job",
      type: "JOB_CHANGE",
      memberId: "alice",
      costLines: [monthlyIncome(1_000, CURRENT_YEAR, "alice-salary"), cobra],
    });
    const withJob = run(input({ members: [alice, bob], milestones: [job] })).years;
    const bare = run(input({ members: [alice, bob], milestones: [] })).years;
    // Before: pay up by $12,000, expenses up by $8,400.
    const cobraIn = (i: number) => 8_400 * Math.pow(1 + INFLATION, i);
    expect(withJob[ALICE_RETIRES - 1]!.grossIncome - bare[ALICE_RETIRES - 1]!.grossIncome).toBeCloseTo(12_000, 6);
    expect(withJob[ALICE_RETIRES - 1]!.totalExpenses - bare[ALICE_RETIRES - 1]!.totalExpenses).toBeCloseTo(cobraIn(ALICE_RETIRES - 1), 6);

    expect(withJob[ALICE_RETIRES]!.grossIncome).toBe(bare[ALICE_RETIRES]!.grossIncome);
    expect(withJob[ALICE_RETIRES]!.totalExpenses - bare[ALICE_RETIRES]!.totalExpenses).toBeCloseTo(cobraIn(ALICE_RETIRES), 6);
  });

  it("THE TYPE GATE: an OWNED non-work row (a pension) with a monthly line keeps paying past the owner's retirement", () => {
    const pension = milestone({
      name: "Alice's pension",
      type: "PENSION",
      memberId: "alice",
      triggerYear: CURRENT_YEAR + ALICE_RETIRES,
      costLines: [monthlyIncome(1_500, CURRENT_YEAR + ALICE_RETIRES)],
    });
    const years = run(input({ members: [alice, bob], milestones: [pension] })).years;
    for (let i = ALICE_RETIRES; i < years.length; i++) {
      const got = entries(input({ members: [alice, bob], milestones: [pension] }), i, "Alice's pension");
      expect(got, `year ${i}`).toHaveLength(1);
      expect(got[0]).toMatchObject({ label: "Alice's pension", memberId: null, kind: "effect" });
      expect(got[0]!.amount, `year ${i}`).toBeCloseTo(18_000 * Math.pow(1 + INFLATION, i), 6);
    }
    // Bob retires at 10; the pension is Alice's and still pays with everyone retired.
    expect(years[BOB_RETIRES + 2]!.grossIncome).toBeCloseTo(18_000 * Math.pow(1 + INFLATION, BOB_RETIRES + 2), 6);
  });

  it("a work raise with NO owner contributes NOTHING: it has no source to fold into", () => {
    const ownerless = milestone({
      name: "Legacy raise",
      type: "SALARY_CHANGE",
      memberId: null,
      costLines: [monthlyIncome(500)],
    });
    const withIt = run(input({ members: [alice, bob], milestones: [ownerless] })).years;
    const bare = run(input({ members: [alice, bob], milestones: [] })).years;
    expect(entries(input({ members: [alice, bob], milestones: [ownerless] }), 0, "Legacy raise")).toHaveLength(0);
    for (let i = 0; i < withIt.length; i++) expect(withIt[i]!.grossIncome, `year ${i}`).toBe(bare[i]!.grossIncome);
  });

  it("a raise whose SOURCE is gone (the FK is SetNull) contributes nothing, and is never re-attached", () => {
    const orphaned = milestone({
      name: "Alice's raise",
      type: "SALARY_CHANGE",
      memberId: "alice",
      costLines: [monthlyIncome(500, CURRENT_YEAR, "a-deleted-source")],
    });
    const withIt = run(input({ members: [alice, bob], milestones: [orphaned] })).years;
    const bare = run(input({ members: [alice, bob], milestones: [] })).years;
    expect(withIt[0]!.grossIncome).toBe(bare[0]!.grossIncome);
    expect(withIt[0]!.incomeBySource.some((e) => e.label === "Alice's raise")).toBe(false);
  });

  it("an owner the engine does not know (a filtered dependent) pays nothing: no member, no source", () => {
    const orphan = milestone({
      name: "Someone's raise",
      type: "SALARY_CHANGE",
      memberId: "dependent-not-in-plan",
      costLines: [monthlyIncome(500, CURRENT_YEAR, "alice-salary")],
    });
    const withIt = run(input({ members: [alice, bob], milestones: [orphan] })).years;
    const bare = run(input({ members: [alice, bob], milestones: [] })).years;
    expect(withIt[0]!.grossIncome).toBe(bare[0]!.grossIncome);
    expect(withIt[BOB_RETIRES + 1]!.grossIncome).toBe(bare[BOB_RETIRES + 1]!.grossIncome);
  });
});

// ── Rule 2 — a household already retired is living the answer ──

const growth = (i: number) => Math.pow((1 + INFLATION) * (1 + SPENDING_GROWTH), i);

describe("rule 2 — no step-down on a household fully retired at year 0", () => {
  /** AT the stop age, not past it: the boundary the one predicate draws with `>=`. */
  const ada = member({ memberId: "ada", currentAge: 65, retirementAge: 65, currentAnnualSalary: 0 });
  const chidi = member({ memberId: "chidi", currentAge: 75, retirementAge: 66, currentAnnualSalary: 0 });

  for (const pct of [0.8, 0.5]) {
    it(`retirementSpendingPct ${pct}: living in year 1 is currentAnnualSpending exactly, and every later year is the base × compounding`, () => {
      const years = run(
        input({
          members: [ada, chidi],
          assumptions: { ...input().assumptions, retirementSpendingPct: pct },
        }),
      ).years;
      expect(years[0]!.totalExpenses).toBe(96_000);
      for (let i = 1; i < years.length; i++) {
        expect(years[i]!.totalExpenses, `year ${i}`).toBeCloseTo(96_000 * growth(i), 6);
      }
    });
  }

  it("the two percents produce the SAME expenses — the dial does not reach a retired household's plan", () => {
    const at80 = run(input({ members: [ada, chidi] })).years.map((y) => y.totalExpenses);
    const at50 = run(
      input({ members: [ada, chidi], assumptions: { ...input().assumptions, retirementSpendingPct: 0.5 } }),
    ).years.map((y) => y.totalExpenses);
    expect(at50).toEqual(at80);
  });

  it("a single retiree at year 0 is the same rule", () => {
    const years = run(input({ members: [chidi] })).years;
    expect(years[0]!.totalExpenses).toBe(96_000);
    expect(years[7]!.totalExpenses).toBeCloseTo(96_000 * growth(7), 6);
  });

  it("THE TRANSITION IS UNCHANGED: one earner still working at year 0 → the step-down applies the year the LAST earner retires, and not before", () => {
    const working = member({ memberId: "wei", currentAge: 60, retirementAge: 65, currentAnnualSalary: 90_000 });
    const years = run(input({ members: [chidi, working] })).years;
    for (let i = 0; i < 5; i++) {
      expect(years[i]!.totalExpenses, `year ${i}`).toBeCloseTo(96_000 * growth(i), 6);
    }
    for (let i = 5; i < years.length; i++) {
      expect(years[i]!.totalExpenses, `year ${i}`).toBeCloseTo(96_000 * 0.8 * growth(i), 6);
    }
  });
});
