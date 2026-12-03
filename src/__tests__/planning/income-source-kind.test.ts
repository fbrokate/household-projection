/** Every income entry says what kind of money it is — And a windfall is one OF THEM. */

import { describe, it, expect } from "vitest";
import { applyCostLinesForYear, linePricingFor } from "../../planning/cost-lines.js";
import { milestoneFromImpact } from "../../planning/cost-lines.js";
import {
  runProjection,
  type IncomeSourceKind,
  type ProjectionInput,
  type ProjectionYear,
} from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const CURRENT_YEAR = 2026;
const CENT = 0.01;

// The sixth kind, the delivered-vest withholding credit (no household here
// carries one).
const KINDS: readonly IncomeSourceKind[] = ["earned", "benefit", "rmd", "effect", "windfall", "withholding_credit"];

function input(over: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: defaultProjectionAssumptions(),
    members: [
      {
        memberId: "m1",
        name: "Alex",
        currentAge: 58,
        retirementAge: 65,
        currentAnnualSalary: 0,
        salaryGrowthRate: 0,
        ssBenefitMonthly: 2_400,
        ssClaimingAge: 67,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [
          {
            label: "Alex · Salary",
            type: "W2_SALARY",
            annualAmount: 180_000,
            growthRate: 0.03,
            annualBonus: 12_000,
            startYear: null,
            endYear: null,
            amountByYear: {},
            stopsAtRetirement: true,
          },
          {
            label: "Alex · Rental",
            type: "RENTAL",
            annualAmount: 24_000,
            growthRate: 0.02,
            annualBonus: 0,
            startYear: null,
            endYear: null,
            amountByYear: {},
            stopsAtRetirement: false,
          },
        ],
      },
    ],
    snapshot: {
      totalAssets: 2_000_000,
      totalLiabilities: 0,
      investmentAssets: 1_600_000,
      taxableAssets: 400_000,
      taxDeferredAssets: 1_000_000,
      taxExemptAssets: 200_000,
      cashAssets: 100_000,
      currentAnnualIncome: 204_000,
      currentAnnualSpending: 140_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    },
    projectionYears: 40,
    milestones: [],
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "CA"),
    ...over,
  } as ProjectionInput;
}

const WINDFALL = milestoneFromImpact({
  name: "Inheritance",
  type: "WINDFALL",
  triggerYear: 2031,
  triggerAge: null,
  oneTimeCost: null,
  oneTimeWindfall: 120_000,
  monthlyIncomeChange: null,
  monthlyExpenseChange: null,
  durationMonths: null,
});

const RAISE = milestoneFromImpact({
  name: "Alex Raise",
  type: "CAREER",
  triggerYear: 2028,
  triggerAge: null,
  oneTimeCost: null,
  oneTimeWindfall: null,
  monthlyIncomeChange: 650,
  monthlyExpenseChange: null,
  durationMonths: null,
});

/** `Σ ms.oneTimeWindfall` the engine fires in `year`. */
function windfallFor(inp: ProjectionInput, year: number): number {
  const age0 = inp.members[0]?.currentAge ?? null;
  let total = 0;
  for (const ms of inp.milestones) {
    const msYear =
      ms.triggerYear ??
      (ms.triggerAge != null && age0 != null ? CURRENT_YEAR + (ms.triggerAge - age0) : null);
    // Read from the lines — see the note in `expenses-by-kind`.
    total += applyCostLinesForYear(
      ms.costLines,
      ms.triggerYear,
      msYear,
      year,
      undefined,
      linePricingFor(ms.type, inp.assumptions.inflationRate, CURRENT_YEAR),
    ).oneTimeWindfall;
  }
  return total;
}

const sumOf = (y: ProjectionYear, pred: (k: IncomeSourceKind) => boolean): number =>
  y.incomeBySource.filter((e) => pred(e.kind)).reduce((s, e) => s + e.amount, 0);

describe("IncomeBySourceEntry.kind", () => {
  it("Σ incomeBySource = grossIncome + the year's windfalls, in EVERY year", () => {
    const inp = input({ milestones: [RAISE, WINDFALL] });
    const { years } = runProjection(inp, { currentYear: CURRENT_YEAR });
    expect(years).toHaveLength(40);
    for (const y of years) {
      const total = y.incomeBySource.reduce((s, e) => s + e.amount, 0);
      expect(Math.abs(total - (y.grossIncome + windfallFor(inp, y.year)))).toBeLessThan(CENT);
    }
  });

  it("every entry carries a kind, and only the five", () => {
    const { years } = runProjection(input({ milestones: [RAISE, WINDFALL] }), {
      currentYear: CURRENT_YEAR,
    });
    const seen = new Set<IncomeSourceKind>();
    for (const y of years) {
      for (const e of y.incomeBySource) {
        expect(KINDS).toContain(e.kind);
        seen.add(e.kind);
      }
    }
    // This household exercises four of the five on its own; `effect` arrives through the raise
    // milestone and `rmd` at the statutory age.
    expect([...seen].sort()).toEqual(["benefit", "earned", "effect", "rmd", "windfall"]);
  });

  it("the RMD is found by KIND, and the kind and the label agree — but only one of them is the contract", () => {
    const { years } = runProjection(input(), { currentYear: CURRENT_YEAR });
    const rmdYears = years.filter((y) => y.rmdAmount > 0);
    expect(rmdYears.length).toBeGreaterThan(5);
    for (const y of years) {
      const byKind = y.incomeBySource.filter((e) => e.kind === "rmd");
      expect(byKind).toHaveLength(y.rmdAmount > 0 ? 1 : 0);
      if (y.rmdAmount > 0) {
        expect(byKind[0]!.amount).toBeCloseTo(y.rmdAmount, 6);

        expect(byKind[0]!.label).toBe("RMD Distribution");
      }
    }
    // What the Income lens actually draws: everything that is not a transfer.
    for (const y of rmdYears) {
      const drawn = sumOf(y, (k) => k !== "rmd");
      expect(drawn).toBeCloseTo(y.grossIncome - y.rmdAmount + windfallFor(input(), y.year), 4);
    }
  });

  it("a windfall is a NAMED source in its year, and in no other year", () => {
    const inp = input({ milestones: [WINDFALL] });
    const { years } = runProjection(inp, { currentYear: CURRENT_YEAR });
    for (const y of years) {
      const wf = y.incomeBySource.filter((e) => e.kind === "windfall");
      if (y.year === 2031) {
        expect(wf).toHaveLength(1);
        // The milestone's own name — a $120,000 inheritance folded into an unnamed band is the
        // one thing on the lens a household looks for.
        expect(wf[0]!.label).toBe("Inheritance");

        expect(wf[0]!.amount).toBeCloseTo(120_000 * Math.pow(1 + input().assumptions.inflationRate, 5), 6);
        expect(wf[0]!.memberId).toBeNull();

        expect(y.grossIncome).toBeLessThan(500_000);
      } else {
        expect(wf).toHaveLength(0);
      }
    }
  });

  it("a member's own sources are `earned`; Social Security is `benefit`; a milestone's ongoing income is `effect`", () => {
    const { years } = runProjection(input({ milestones: [RAISE] }), { currentYear: CURRENT_YEAR });
    const at = (yr: number) => years.find((y) => y.year === yr)!;

    const first = at(2026).incomeBySource;
    expect(first.filter((e) => e.kind === "earned").map((e) => e.label).sort()).toEqual([
      "Alex · Rental",
      "Alex · Salary",
    ]);
    for (const e of first.filter((e) => e.kind === "earned")) expect(e.memberId).toBe("m1");

    // The raise fires in 2028 as an ongoing effect: $650 × 12, in 2026's money grown two years
    // at the plan's inflation.
    const raise = at(2028).incomeBySource.filter((e) => e.kind === "effect");
    expect(raise).toHaveLength(1);
    expect(raise[0]!.label).toBe("Alex Raise");
    expect(raise[0]!.amount).toBeCloseTo(7_800 * Math.pow(1 + input().assumptions.inflationRate, 2), 6);

    // Social Security starts at the claiming age (67 ⇒ 2035) and is a benefit.
    expect(at(2034).incomeBySource.some((e) => e.kind === "benefit")).toBe(false);
    const ss = at(2035).incomeBySource.filter((e) => e.kind === "benefit");
    expect(ss).toHaveLength(1);
    expect(ss[0]!.label).toBe("Social Security");
  });

  it("an INCOME_SHARE scales the entries and leaves the sum equal to gross income", () => {
    const { years } = runProjection(
      input({
        projectionYears: 6,
        milestones: [
          {
            name: "Part time",
            type: "PART_TIME_WORK",
            triggerYear: 2028,
            triggerAge: null,
            anchor: "YEAR",
            memberId: null,
            costLines: [
              {
                kind: "INCOME_SHARE",
                label: "Income",
                amount: null,
                share: 0.5,
                startsAtYear: 2028,
                startsAtMonth: 1,
                runsForMonths: 24,
              },
            ],
          },
        ],
      }),
      { currentYear: CURRENT_YEAR },
    );
    for (const y of years) {
      expect(y.incomeBySource.reduce((s, e) => s + e.amount, 0)).toBeCloseTo(y.grossIncome, 4);
      for (const e of y.incomeBySource) expect(KINDS).toContain(e.kind);
    }
    // Measured against the same plan without the row, not against the year
    // before: salaries grow, so `2028 == 2027 × 0.5` would be pinning the
    // growth rate as well as the share and would fail for the wrong reason.
    const plain = runProjection(input({ projectionYears: 6 }), { currentYear: CURRENT_YEAR });
    const at = (ys: typeof years, yr: number) => ys.find((x) => x.year === yr)!;
    // Halved inside the window, to the dollar…
    expect(at(years, 2028).grossIncome).toBeCloseTo(at(plain.years, 2028).grossIncome * 0.5, 6);
    expect(at(years, 2029).grossIncome).toBeCloseTo(at(plain.years, 2029).grossIncome * 0.5, 6);
    // …and untouched on either side of it.
    expect(at(years, 2027).grossIncome).toBeCloseTo(at(plain.years, 2027).grossIncome, 6);
    expect(at(years, 2030).grossIncome).toBeCloseTo(at(plain.years, 2030).grossIncome, 6);
  });

  it("the legacy single-source fallback is `earned` too", () => {
    const { years } = runProjection(
      input({
        projectionYears: 3,
        members: [
          {
            memberId: "m1",
            name: "Alex",
            currentAge: 40,
            retirementAge: 65,
            currentAnnualSalary: 200_000,
            salaryGrowthRate: 0.03,
            ssBenefitMonthly: 0,
            ssClaimingAge: 67,
            annualBonusEstimate: 0,
            salaryByYear: {},
            incomeSources: [],
          },
        ],
      }),
      { currentYear: CURRENT_YEAR },
    );
    const e = years[0]!.incomeBySource;
    expect(e).toHaveLength(1);
    expect(e[0]!.label).toBe("W2 Salary");
    expect(e[0]!.kind).toBe("earned");
  });
});

/**
 * AN INCOME_SHARE Is a share of what you earn — Social security is never In its base.
 *
 * The retired `PlanningPhase` zeroed each earner's own benefit through `incomeMultiplier: 0`.
 * A share line the household writes — *I stop working at 62, income × 0, for good* — must not
 * be able to say the same wrong thing.
 */
describe("an INCOME_SHARE never touches the `benefit` entry", () => {
  const CLAIM_YEAR = CURRENT_YEAR + (67 - 58); // Alex claims at 67 ⇒ 2035

  function shareRow(share: number, memberId: string | null) {
    return {
      name: memberId ? "Alex stops working" : "Household stops working",
      type: "CUSTOM",
      triggerYear: 2030,
      triggerAge: null,
      anchor: "YEAR" as const,
      memberId,
      costLines: [
        { label: "Income", kind: "INCOME_SHARE" as const, amount: null, share, startsAtYear: 2030, startsAtMonth: 1, runsForMonths: null },
      ],
    };
  }

  function benefitIn(years: readonly ProjectionYear[], year: number): number {
    const y = years.find((r) => r.year === year)!;
    return y.incomeBySource.filter((e) => e.kind === "benefit").reduce((s, e) => s + e.amount, 0);
  }
  function earnedIn(years: readonly ProjectionYear[], year: number): number {
    const y = years.find((r) => r.year === year)!;
    return y.incomeBySource.filter((e) => e.kind === "earned").reduce((s, e) => s + e.amount, 0);
  }

  for (const [label, memberId] of [["a member-scoped share", "m1"], ["a household-wide share", null]] as const) {
    it(`${label} of 0 for good zeroes the paycheque and leaves Social Security whole`, () => {
      const base = runProjection(input({ projectionYears: 20 }), { currentYear: CURRENT_YEAR }).years;
      const withShare = runProjection(
        input({ projectionYears: 20, milestones: [shareRow(0, memberId)] }),
        { currentYear: CURRENT_YEAR },
      ).years;

      // Before the share: nothing differs.
      expect(earnedIn(withShare, 2029)).toBeCloseTo(earnedIn(base, 2029), 6);
      // From the share: the member's own sources are gone …
      expect(earnedIn(base, 2031)).toBeGreaterThan(0);
      expect(earnedIn(withShare, 2031)).toBe(0);

      expect(benefitIn(base, CLAIM_YEAR)).toBeGreaterThan(0);
      for (const year of [CLAIM_YEAR, CLAIM_YEAR + 5, CLAIM_YEAR + 10]) {
        expect(benefitIn(withShare, year)).toBeCloseTo(benefitIn(base, year), 6);
      }
    });
  }

  it("a share of 0.5 halves every earned source exactly, and the tax bucket follows the source", () => {
    const base = runProjection(input({ projectionYears: 8 }), { currentYear: CURRENT_YEAR }).years;
    const half = runProjection(
      input({ projectionYears: 8, milestones: [shareRow(0.5, "m1")] }),
      { currentYear: CURRENT_YEAR },
    ).years;
    const b = base.find((r) => r.year === 2031)!;
    const h = half.find((r) => r.year === 2031)!;
    for (const e of b.incomeBySource.filter((x) => x.kind === "earned")) {
      const twin = h.incomeBySource.find((x) => x.label === e.label)!;
      expect(twin.amount).toBeCloseTo(e.amount * 0.5, 6);
    }
    expect(h.grossIncome).toBeCloseTo(b.grossIncome * 0.5, 6);
    // Half the wages is less tax, not the same tax.
    expect(h.totalTax).toBeLessThan(b.totalTax);
  });
});
