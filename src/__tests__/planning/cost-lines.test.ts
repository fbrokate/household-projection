/** The store change's own proof. */
import { describe, it, expect } from "vitest";
import {
  applyCostLinesForYear,
  costLinesFromImpact,
  monthlyNetPeak,
  summarizeCostLines,
  milestoneBaseYear,
  monthsActiveInYear,
  lineStartMonthIndex,
  type CostLine,
} from "../../planning/cost-lines.js";
import RAW from "./fixtures/sample-household-inputs-data.json" with { type: "json" };

// ── The reference implementation — `projection-engine.ts` at `178e2131` ──

interface LegacyMilestone {
  readonly triggerYear: number | null;
  readonly triggerAge: number | null;
  readonly oneTimeCost: number | null;
  readonly oneTimeWindfall: number | null;
  readonly monthlyIncomeChange: number | null;
  readonly monthlyExpenseChange: number | null;
  readonly durationMonths: number | null;
}

interface YearContribution {
  readonly oneTimeCost: number;
  readonly oneTimeWindfall: number;
  readonly ongoingIncome: number;
  readonly ongoingExpense: number;
}

function legacyContribution(
  ms: LegacyMilestone,
  anchorYear: number | null,
  year: number,
): YearContribution {
  if (anchorYear == null) {
    return { oneTimeCost: 0, oneTimeWindfall: 0, ongoingIncome: 0, ongoingExpense: 0 };
  }
  const oneTimeCost = year === anchorYear ? (ms.oneTimeCost ?? 0) : 0;
  const oneTimeWindfall = year === anchorYear ? (ms.oneTimeWindfall ?? 0) : 0;
  const endYear = ms.durationMonths
    ? anchorYear + Math.ceil(ms.durationMonths / 12)
    : Number.POSITIVE_INFINITY;
  const live =
    (ms.monthlyIncomeChange || ms.monthlyExpenseChange) && year >= anchorYear && year < endYear;
  return {
    oneTimeCost,
    oneTimeWindfall,
    ongoingIncome: live ? (ms.monthlyIncomeChange ?? 0) * 12 : 0,
    ongoingExpense: live ? (ms.monthlyExpenseChange ?? 0) * 12 : 0,
  };
}

interface FrozenHousehold {
  readonly input: {
    readonly projectionYears: number;
    readonly members: readonly { readonly currentAge: number | null }[];
    readonly milestones: readonly LegacyMilestone[] & readonly { name: string }[];
  };
}
const FROZEN = RAW as unknown as Record<string, FrozenHousehold>;
const CURRENT_YEAR = 2026;

describe("the lines say exactly what the six fields said — every household, every row, every year", () => {
  for (const [profile, household] of Object.entries(FROZEN)) {
    const { milestones, members, projectionYears } = household.input;
    const primaryAge = members[0]?.currentAge ?? null;

    it(`${profile} — ${milestones.length} row(s) × ${projectionYears} years, to the cent`, () => {
      let assertions = 0;
      for (const ms of milestones) {
        const lines = costLinesFromImpact(
          ms,
          ms.triggerYear ?? CURRENT_YEAR,
        );
        const anchorYear =
          ms.triggerYear ??
          (ms.triggerAge != null && primaryAge != null
            ? CURRENT_YEAR + (ms.triggerAge - primaryAge)
            : null);

        for (let i = 0; i < projectionYears; i++) {
          const year = CURRENT_YEAR + i;
          const legacy = legacyContribution(ms, anchorYear, year);
          const now = applyCostLinesForYear(lines, ms.triggerYear, anchorYear, year);
          const where = `${profile} · ${(ms as unknown as { name: string }).name} · ${year}`;
          expect(now.oneTimeCost, `${where} one-off cost`).toBeCloseTo(legacy.oneTimeCost, 6);
          expect(now.oneTimeWindfall, `${where} one-off inflow`).toBeCloseTo(legacy.oneTimeWindfall, 6);
          expect(now.ongoingIncome, `${where} monthly income`).toBeCloseTo(legacy.ongoingIncome, 6);
          expect(now.ongoingExpense, `${where} monthly expense`).toBeCloseTo(legacy.ongoingExpense, 6);
          // No frozen row carries a share, so neither factor may move.
          expect(now.incomeFactor, `${where} income factor`).toBe(1);
          expect(now.spendingFactor, `${where} spending factor`).toBe(1);
          assertions += 6;
        }
      }
      expect(assertions).toBe(milestones.length * projectionYears * 6);
    });
  }

  it("the fixture covers at least one household's real rows — the suite is not vacuous", () => {
    const rows = Object.values(FROZEN).reduce((n, p) => n + p.input.milestones.length, 0);
    expect(rows).toBeGreaterThan(0);
  });

  it("every SHAPE a household's goal takes is covered, whatever the fixture holds", () => {
    const SHAPES: readonly [string, LegacyMilestone][] = [
      ["a one-off from the target", {
        triggerYear: 2029, triggerAge: null,
        oneTimeCost: 28_000, oneTimeWindfall: null,
        monthlyIncomeChange: null, monthlyExpenseChange: null, durationMonths: null,
      }],
      ["education, 48 months", {
        triggerYear: 2036, triggerAge: null,
        oneTimeCost: null, oneTimeWindfall: null,
        monthlyIncomeChange: null, monthlyExpenseChange: 2_500, durationMonths: 48,
      }],
      ["a mark — nothing moves", {
        triggerYear: 2027, triggerAge: null,
        oneTimeCost: null, oneTimeWindfall: null,
        monthlyIncomeChange: null, monthlyExpenseChange: null, durationMonths: null,
      }],
      ["age-anchored, ongoing income", {
        triggerYear: null, triggerAge: 67,
        oneTimeCost: null, oneTimeWindfall: null,
        monthlyIncomeChange: 5_200, monthlyExpenseChange: null, durationMonths: null,
      }],
      ["a one-off inflow", {
        triggerYear: 2032, triggerAge: null,
        oneTimeCost: null, oneTimeWindfall: 120_000,
        monthlyIncomeChange: null, monthlyExpenseChange: null, durationMonths: null,
      }],
    ];
    const PRIMARY_AGE = 32;
    for (const [what, ms] of SHAPES) {
      const lines = costLinesFromImpact(ms, ms.triggerYear ?? CURRENT_YEAR);
      const anchorYear =
        ms.triggerYear ??
        (ms.triggerAge != null ? CURRENT_YEAR + (ms.triggerAge - PRIMARY_AGE) : null);
      for (let year = CURRENT_YEAR; year < CURRENT_YEAR + 70; year++) {
        const legacy = legacyContribution(ms, anchorYear, year);
        const now = applyCostLinesForYear(lines, ms.triggerYear, anchorYear, year);
        expect(now.oneTimeCost, `${what} · ${year}`).toBeCloseTo(legacy.oneTimeCost, 6);
        expect(now.oneTimeWindfall, `${what} · ${year}`).toBeCloseTo(legacy.oneTimeWindfall, 6);
        expect(now.ongoingIncome, `${what} · ${year}`).toBeCloseTo(legacy.ongoingIncome, 6);
        expect(now.ongoingExpense, `${what} · ${year}`).toBeCloseTo(legacy.ongoingExpense, 6);
      }
    }
  });

  it("the frozen fixture is the original truth — no row in it states cost lines", () => {
    // The identity above is worth nothing if the fixture is re-captured with lines already in
    // it: the comparison would be the converter against itself.
    for (const household of Object.values(FROZEN)) {
      for (const ms of household.input.milestones) {
        expect(ms).not.toHaveProperty("costLines");
      }
    }
  });
});

// ── 2 · The rules the six fields could not state ──

function line(over: Partial<CostLine> & Pick<CostLine, "kind">): CostLine {
  return {
    label: "x",
    amount: null,
    share: null,
    startsAtYear: 2030,
    startsAtMonth: 1,
    runsForMonths: null,
    ...over,
  };
}

describe("months in a year", () => {
  it("a January line with no duration is twelve months of every year from its own", () => {
    const start = 2030 * 12;
    expect(monthsActiveInYear(start, null, 2029)).toBe(0);
    expect(monthsActiveInYear(start, null, 2030)).toBe(12);
    expect(monthsActiveInYear(start, null, 2040)).toBe(12);
  });

  it("eighteen months from July is 6 + 12, not two whole years", () => {
    const july2030 = 2030 * 12 + 6;
    expect(monthsActiveInYear(july2030, 18, 2030)).toBe(6);
    expect(monthsActiveInYear(july2030, 18, 2031)).toBe(12);
    expect(monthsActiveInYear(july2030, 18, 2032)).toBe(0);
  });

  it("48 months from January is four whole years — which is why the identity holds", () => {
    const jan = 2045 * 12;
    expect([2045, 2046, 2047, 2048].map((y) => monthsActiveInYear(jan, 48, y))).toEqual([12, 12, 12, 12]);
    expect(monthsActiveInYear(jan, 48, 2049)).toBe(0);
  });
});

describe("the re-basing rule", () => {
  it("a milestone that states a year places its lines exactly where they say", () => {
    const l = line({ kind: "ONE_OFF_COST", amount: 100, startsAtYear: 2031, startsAtMonth: 4 });
    expect(lineStartMonthIndex(l, 2030, 2030)).toBe(2031 * 12 + 3);
  });

  it("an age-anchored row travels: the same offset, replayed from the resolved year", () => {
    const l = line({ kind: "MONTHLY_INCOME", amount: 500, startsAtYear: 2026, startsAtMonth: 1 });
    // Base year 2026 (the only year its lines name), resolved anchor 2061.
    expect(milestoneBaseYear(null, [l])).toBe(2026);
    expect(lineStartMonthIndex(l, 2026, 2061)).toBe(2061 * 12);
    // …and one that starts a year into the event keeps its year of offset.
    const later = line({ kind: "MONTHLY_INCOME", amount: 500, startsAtYear: 2027, startsAtMonth: 7 });
    expect(lineStartMonthIndex(later, 2026, 2061)).toBe(2062 * 12 + 6);
  });

  it("a row with no year and no lines cannot be placed, and contributes nothing", () => {
    expect(milestoneBaseYear(null, [])).toBeNull();
    const e = applyCostLinesForYear([], null, 2030, 2030);
    expect(e.oneTimeCost).toBe(0);
    expect(e.incomeFactor).toBe(1);
  });
});

describe("the ordering rule — shares multiply the base, dollars are added after", () => {
  it("a full-year share is the share; a half-year share is the blend", () => {
    const full = applyCostLinesForYear(
      [line({ kind: "INCOME_SHARE", share: 0.5, startsAtYear: 2030, runsForMonths: 12 })],
      2030, 2030, 2030,
    );
    expect(full.incomeFactor).toBe(0.5);

    const half = applyCostLinesForYear(
      [line({ kind: "INCOME_SHARE", share: 0.5, startsAtYear: 2030, startsAtMonth: 7, runsForMonths: 6 })],
      2030, 2030, 2030,
    );
    // Six months at 0.5 and six at 1.0 → 0.75.
    expect(half.incomeFactor).toBeCloseTo(0.75, 10);
  });

  it("overlapping shares MULTIPLY inside the month, before the year is averaged", () => {
    // Two half-year rows that overlap for those six months: 0.5 × 0.8 = 0.4 for six months,
    // 1.0 for the rest ⇒ (6×0.4 + 6×1)/12 = 0.7.
    //
    // Averaging each row first and multiplying the averages would give 0.75 × 0.9 = 0.675 — a
    // different number, and the reason the rule is stated as *multiply per month, then
    // average*.
    const e = applyCostLinesForYear(
      [
        line({ kind: "INCOME_SHARE", share: 0.5, startsAtYear: 2030, startsAtMonth: 7, runsForMonths: 6 }),
        line({ kind: "INCOME_SHARE", share: 0.8, startsAtYear: 2030, startsAtMonth: 7, runsForMonths: 6 }),
      ],
      2030, 2030, 2030,
    );
    expect(e.incomeFactor).toBeCloseTo(0.7, 10);
    expect(0.75 * 0.9).not.toBeCloseTo(0.7, 3); // the control on the claim
  });

  it("a spending share and an income share do not touch each other", () => {
    const e = applyCostLinesForYear(
      [
        line({ kind: "INCOME_SHARE", share: 0.5, startsAtYear: 2030, runsForMonths: 12 }),
        line({ kind: "SPENDING_SHARE", share: 0.8, startsAtYear: 2030, runsForMonths: 12 }),
      ],
      2030, 2030, 2030,
    );
    expect(e.incomeFactor).toBe(0.5);
    expect(e.spendingFactor).toBeCloseTo(0.8, 10);
  });

  it("a dollar line and a share line in the same row are both reported, unmixed", () => {
    const e = applyCostLinesForYear(
      [
        line({ kind: "INCOME_SHARE", share: 0.5, startsAtYear: 2030, runsForMonths: 12 }),
        line({ kind: "MONTHLY_EXPENSE", amount: 100, startsAtYear: 2030, runsForMonths: 12 }),
      ],
      2030, 2030, 2030,
    );
    // The share does NOT touch the dollars — the engine applies the factor to the BASE and
    // adds this afterwards.
    expect(e.ongoingExpense).toBe(1_200);
    expect(e.incomeFactor).toBe(0.5);
  });
});

describe("the derived six fields", () => {
  it("round-trips a legacy impact: impact → lines → impact", () => {
    const impact = {
      oneTimeCost: 8_000,
      oneTimeWindfall: null,
      monthlyExpenseChange: 1_200,
      monthlyIncomeChange: null,
      durationMonths: null,
    };
    expect(summarizeCostLines(costLinesFromImpact(impact, 2027))).toEqual(impact);
  });

  it("the row total SUBTRACTS an observed-spend offset: $1,500 of ownership less $2,450 of rent = −$950/mo", () => {
    const derived = summarizeCostLines([
      line({ kind: "MONTHLY_EXPENSE", amount: 1_500, runsForMonths: null }),
      line({ kind: "OBSERVED_SPEND_OFFSET", amount: 2_450, runsForMonths: null }),
    ]);
    expect(derived.monthlyExpenseChange).toBe(-950);
    expect(derived.monthlyIncomeChange).toBeNull();
  });

  it("sums several lines of a kind into one column, and takes the longest window", () => {
    const derived = summarizeCostLines([
      line({ kind: "ONE_OFF_COST", amount: 100 }),
      line({ kind: "ONE_OFF_COST", amount: 250 }),
      line({ kind: "MONTHLY_EXPENSE", amount: 50, runsForMonths: 12 }),
      line({ kind: "MONTHLY_EXPENSE", amount: 25, runsForMonths: 36 }),
    ]);
    expect(derived.oneTimeCost).toBe(350);
    expect(derived.monthlyExpenseChange).toBe(75);
    expect(derived.durationMonths).toBe(36);
  });

  it("a line that runs FOR GOOD makes the window null, whatever else is there", () => {
    const derived = summarizeCostLines([
      line({ kind: "MONTHLY_EXPENSE", amount: 50, runsForMonths: 36 }),
      line({ kind: "MONTHLY_EXPENSE", amount: 25, runsForMonths: null }),
    ]);
    expect(derived.durationMonths).toBeNull();
  });

  // G-sum-stepped: lines that never run together are never added up. tight-budget's banded
  // baby from April 2027 with 12 weeks of leave: the three stepped childcare lines + the rest.
  // The old sum read $3,166 ($400 + 1,082.25 + 901.89 + 781.65); the peak month is care + the
  // rest in force together, $1,482.25. Red: sum every monthly line again.
  it("a stepped row reads its PEAK month, never its lines added up", () => {
    const at = (y: number, m: number) => ({ startsAtYear: y, startsAtMonth: m });
    const lines = [
      line({ kind: "MONTHLY_EXPENSE", label: "Childcare", amount: 1082.25, runsForMonths: 21, ...at(2027, 7) }),
      line({ kind: "MONTHLY_EXPENSE", label: "Childcare", amount: 901.89, runsForMonths: 12, ...at(2029, 4) }),
      line({ kind: "MONTHLY_EXPENSE", label: "Childcare", amount: 781.65, runsForMonths: 24, ...at(2030, 4) }),
      line({ kind: "MONTHLY_EXPENSE", label: "Health cover and the basics", amount: 400, runsForMonths: 216, ...at(2027, 4) }),
      line({ kind: "MONTHLY_INCOME", label: "Parental leave", amount: -2600, runsForMonths: 3, ...at(2027, 4) }),
    ];
    const derived = summarizeCostLines(lines);
    expect(derived.monthlyExpenseChange).toBe(1482.25);
    expect(derived.monthlyIncomeChange).toBe(-2600);
    expect(derived.durationMonths).toBe(216);

    expect(monthlyNetPeak(lines)).toBe(-3000);
  });

  it("a SHARE has no column to be derived into — the lossiness, stated", () => {
    // This is the honest limit of the legacy shape and the reason the store moved: a scalar
    // cannot say "half of what you earn".
    const derived = summarizeCostLines([line({ kind: "INCOME_SHARE", share: 0.5 })]);
    expect(derived).toEqual({
      oneTimeCost: null,
      oneTimeWindfall: null,
      monthlyExpenseChange: null,
      monthlyIncomeChange: null,
      durationMonths: null,
    });
  });
});
