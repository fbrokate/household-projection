/** The engine's member-income arm, pinned branch by branch. */
import { describe, it, expect } from "vitest";
import {
  earnedIncomeForYear,
  earnedIncomeTotalForYear,
  type EarnedIncomeMember,
  type EarnedIncomeSource,
} from "../../planning/earned-income.js";

function source(over: Partial<EarnedIncomeSource> = {}): EarnedIncomeSource {
  return {
    label: "Example Corp Salary",
    type: "W2_SALARY",
    annualAmount: 100_000,
    growthRate: 0.03,
    annualBonus: 0,
    startYear: null,
    endYear: null,
    amountByYear: {},
    stopsAtRetirement: true,
    ...over,
  };
}

function member(over: Partial<EarnedIncomeMember> = {}): EarnedIncomeMember {
  return {
    currentAnnualSalary: 0,
    salaryGrowthRate: 0.03,
    annualBonusEstimate: 0,
    salaryByYear: {},
    incomeSources: [source()],
    ...over,
  };
}

const at = (over: Partial<Parameters<typeof earnedIncomeForYear>[1]> = {}) => ({
  year: 2026,
  yearIndex: 0,
  isRetired: false,
  shareOfEarned: 1,
  ...over,
});

describe("the multi-source arm", () => {
  it("compounds each source at its OWN rate — never at an average", () => {
    const m = member({
      incomeSources: [
        source({ label: "Globex", annualAmount: 129_600, growthRate: 0.03 }),
        source({ label: "Freelance", annualAmount: 12_000, growthRate: 0.02 }),
      ],
    });
    expect(earnedIncomeTotalForYear(m, at())).toBe(141_600);
    const ten = earnedIncomeTotalForYear(m, at({ year: 2036, yearIndex: 10 }));
    expect(ten).toBeCloseTo(129_600 * 1.03 ** 10 + 12_000 * 1.02 ** 10, 6);
    // A weighted average of 3.0% and 2.0% gives a DIFFERENT number, and it is the number no
    // engine computes.
    expect(ten).not.toBeCloseTo(141_600 * (1 + (0.03 * 129_600 + 0.02 * 12_000) / 141_600) ** 10, 2);
  });

  it("adds the bonus on the SAME curve, never flat", () => {
    const m = member({ incomeSources: [source({ annualAmount: 100_000, annualBonus: 20_000 })] });
    expect(earnedIncomeTotalForYear(m, at())).toBe(120_000);
    expect(earnedIncomeTotalForYear(m, at({ year: 2031, yearIndex: 5 }))).toBeCloseTo(
      120_000 * 1.03 ** 5,
      6,
    );
  });

  it("a `startYear` compounds FROM THAT YEAR — not from the start of the run", () => {
    const m = member({ incomeSources: [source({ startYear: 2030 })] });
    // Out of window before it starts…
    expect(earnedIncomeForYear(m, at({ year: 2029, yearIndex: 3 }))).toEqual([]);
    // …then `yearsActive = year − startYear`, which is 2 in 2032, not 6.
    expect(earnedIncomeTotalForYear(m, at({ year: 2032, yearIndex: 6 }))).toBeCloseTo(
      100_000 * 1.03 ** 2,
      6,
    );
  });

  it("stops at `endYear` — the year AFTER it is out, the year itself is in", () => {
    const m = member({ incomeSources: [source({ endYear: 2028 })] });
    expect(earnedIncomeForYear(m, at({ year: 2028, yearIndex: 2 }))).toHaveLength(1);
    expect(earnedIncomeForYear(m, at({ year: 2029, yearIndex: 3 }))).toEqual([]);
  });

  it("reads `amountByYear` where it names the year, and the curve where it does not", () => {
    const m = member({ incomeSources: [source({ amountByYear: { "2030": 150_000 } })] });
    expect(earnedIncomeTotalForYear(m, at({ year: 2030, yearIndex: 4 }))).toBe(150_000);
    expect(earnedIncomeTotalForYear(m, at({ year: 2031, yearIndex: 5 }))).toBeCloseTo(
      100_000 * 1.03 ** 5,
      6,
    );
  });

  it("a mapped year still takes the BONUS on the curve — the map is the base only", () => {
    const m = member({
      incomeSources: [source({ annualBonus: 10_000, amountByYear: { "2030": 150_000 } })],
    });
    expect(earnedIncomeTotalForYear(m, at({ year: 2030, yearIndex: 4 }))).toBeCloseTo(
      150_000 + 10_000 * 1.03 ** 4,
      6,
    );
  });

  it("`stopsAtRetirement` drops a W-2 salary and leaves everything else running", () => {
    const m = member({
      incomeSources: [
        source({ label: "Globex", stopsAtRetirement: true }),
        source({ label: "Rental", type: "RENTAL", annualAmount: 24_000, stopsAtRetirement: false }),
      ],
    });
    expect(earnedIncomeForYear(m, at({ isRetired: true })).map((e) => e.label)).toEqual(["Rental"]);
    expect(earnedIncomeForYear(m, at({ isRetired: false })).map((e) => e.label)).toEqual([
      "Globex",
      "Rental",
    ]);
  });

  it("the INCOME_SHARE factor multiplies the SOURCE — before any dollar line", () => {
    // `cost-lines.ts`'s ordering rule, and the one thing a second implementation gets wrong.
    // The caller adds the dollars on top of this.
    const m = member({ incomeSources: [source({ annualAmount: 100_000, annualBonus: 20_000 })] });
    expect(earnedIncomeTotalForYear(m, at({ shareOfEarned: 0.5 }))).toBe(60_000);
  });

  it("carries the source's own label and tax type out, for the caller to classify", () => {
    const m = member({
      incomeSources: [source({ label: "Freelance Design", type: "SELF_EMPLOYMENT" })],
    });
    expect(earnedIncomeForYear(m, at())).toEqual([
      { label: "Freelance Design", sourceType: "SELF_EMPLOYMENT", amount: 100_000 },
    ]);
  });
});

describe("the legacy single-source arm — read ONLY where there are no sources", () => {
  const legacy = member({
    incomeSources: [],
    currentAnnualSalary: 80_000,
    annualBonusEstimate: 5_000,
    salaryGrowthRate: 0.04,
  });

  it("compounds salary AND the bonus estimate at the member rate", () => {
    expect(earnedIncomeTotalForYear(legacy, at({ year: 2027, yearIndex: 1 }))).toBeCloseTo(
      85_000 * 1.04,
      6,
    );
  });

  it("reads `salaryByYear` where it names the year — and still adds the bonus", () => {
    const m = member({ ...legacy, salaryByYear: { "2027": 90_000 } });
    expect(earnedIncomeTotalForYear(m, at({ year: 2027, yearIndex: 1 }))).toBeCloseTo(
      90_000 + 5_000 * 1.04,
      6,
    );
  });

  it("IS SUPPRESSED ENTIRELY once the member has retired", () => {
    expect(earnedIncomeForYear(legacy, at({ isRetired: true }))).toEqual([]);
  });

  it("is labelled *W2 Salary* and carries NO tax type — it IS W-2 by definition", () => {
    expect(earnedIncomeForYear(legacy, at())).toEqual([
      { label: "W2 Salary", sourceType: null, amount: 85_000 },
    ]);
  });

  it("and it is not read at all where the member HAS a source", () => {
    const both = member({ ...legacy, incomeSources: [source()] });
    expect(earnedIncomeForYear(both, at()).map((e) => e.label)).toEqual(["Example Corp Salary"]);
  });
});
