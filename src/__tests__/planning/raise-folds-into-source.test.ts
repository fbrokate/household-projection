/**
 * A raise folds into its source. KATs through `runProjection`.
 *
 *   · a $500/mo raise on a 3% source in year 10 = $6,000 × 1.03¹⁰ — the raise
 *     compounds at the SOURCE's growth from its start year (its dollar year)
 *   · months are apportioned in its first year
 *   · it is taxed as the source (a plan with a filing status pays more tax)
 *   · it stops with the source at retirement; on a source that runs past
 *     retirement it still stops at the owner's retirement (the earlier rule)
 *   · an INCOME_SHARE halves the source and NOT the raise (the ordering rule)
 *   · a year the source maps in `amountByYear` carries no raise
 *   · leave-one-out: the plan without the row is the plan without the raise
 */
import { describe, it, expect } from "vitest";
import type { CostLine } from "../../planning/cost-lines.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const YEAR = 2026;

function source(over: Record<string, unknown> = {}) {
  return {
    id: "src",
    label: "Salary",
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

function alex(over: Partial<ProjectionMember> = {}): ProjectionMember {
  return {
    memberId: "alex",
    name: "Alex",
    currentAge: 40,
    retirementAge: 65,
    currentAnnualSalary: 0,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    salaryByYear: {},
    incomeSources: [source()],
    ...over,
  };
}

const payLine = (amount: number, startsAtYear = YEAR, startsAtMonth = 1): CostLine => ({
  kind: "MONTHLY_INCOME",
  label: "Each month",
  amount,
  share: null,
  startsAtYear,
  startsAtMonth,
  runsForMonths: null,
  incomeSourceId: "src",
});

function raise(lines: CostLine[], over: Partial<ProjectionMilestone> = {}): ProjectionMilestone {
  return {
    name: "Alex Raise",
    milestoneId: "ms-raise",
    type: "SALARY_CHANGE",
    triggerYear: lines[0]?.startsAtYear ?? YEAR,
    triggerAge: null,
    anchor: "YEAR",
    memberId: "alex",
    costLines: lines,
    ...over,
  };
}

function input(members: ProjectionMember[], milestones: ProjectionMilestone[], over: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: {
      inflationRate: 0.025,
      ssBenefitReduction: 0,
      returnUsLargeCap: 0.07,
      returnUsSmallCap: 0.07,
      returnIntlDeveloped: 0.06,
      returnEmergingMarkets: 0.06,
      returnUsAggregateBonds: 0.04,
      returnRealEstate: 0.05,
      returnCash: 0.02,
      returnListedReits: 0.05,
      retirementSpendingPct: 0.8,
      spendingGrowthRate: 0,
      savingsToInvestmentsPct: 0.6,
    },
    members,
    milestones,
    snapshot: {
      totalAssets: 500_000,
      totalLiabilities: 0,
      investmentAssets: 400_000,
      cashAssets: 100_000,
      currentAnnualIncome: 100_000,
      currentAnnualSpending: 60_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    },
    projectionYears: 40,
    ...over,
  } as ProjectionInput;
}

const years = (i: ProjectionInput) => runProjection(i, { currentYear: YEAR }).years;
const raiseIn = (ys: ReturnType<typeof years>, year: number) =>
  ys.find((y) => y.year === year)!.incomeBySource.filter((e) => e.milestoneId === "ms-raise");

describe("the raise compounds with its source, from its own start year", () => {
  it("a $500/mo raise on a 3% source in year 10 is $6,000 × 1.03¹⁰, beside the source's own base × 1.03¹⁰", () => {
    const ys = years(input([alex()], [raise([payLine(500)])]));
    const [entry] = raiseIn(ys, 2036);
    expect(entry!.amount).toBeCloseTo(6_000 * Math.pow(1.03, 10), 6);
    expect(entry).toMatchObject({ label: "Alex Raise", memberId: "alex", kind: "earned" });
    const salaryEntry = ys.find((y) => y.year === 2036)!.incomeBySource.find((e) => e.label === "Salary")!;
    expect(salaryEntry.amount + entry!.amount).toBeCloseTo((100_000 + 6_000) * Math.pow(1.03, 10), 4);
  });

  it("its dollar year is its START year: a 2030 raise is $6,000 in 2030 and × 1.03 in 2031 (not × 1.03⁴)", () => {
    const ys = years(input([alex()], [raise([payLine(500, 2030)])]));
    expect(raiseIn(ys, 2029)).toEqual([]);
    expect(raiseIn(ys, 2030)[0]!.amount).toBeCloseTo(6_000, 6);
    expect(raiseIn(ys, 2031)[0]!.amount).toBeCloseTo(6_000 * 1.03, 6);
  });

  it("months are apportioned in its first year — a July start pays six months", () => {
    const ys = years(input([alex()], [raise([payLine(500, 2027, 7)])]));
    expect(raiseIn(ys, 2027)[0]!.amount).toBeCloseTo(3_000, 6);
    expect(raiseIn(ys, 2028)[0]!.amount).toBeCloseTo(6_000 * 1.03, 6);
  });
});

describe("it is part of the source — taxed, stopped, and ordered with it", () => {
  it("taxed as the source: with a filing status the plan pays MORE tax with the raise", () => {
    const tax = { taxConfig: statedTaxBasis("SINGLE", "TX") } as Partial<ProjectionInput>;
    const withIt = years(input([alex()], [raise([payLine(2_000)])], tax)).find((y) => y.year === 2027)!;
    const without = years(input([alex()], [], tax)).find((y) => y.year === 2027)!;
    expect(withIt.totalTax).toBeGreaterThan(without.totalTax + 1_000);
  });

  it("stops with a W-2 source at the owner's retirement (2051, age 65)", () => {
    const ys = years(input([alex()], [raise([payLine(500)])]));
    expect(raiseIn(ys, 2050)).toHaveLength(1);
    expect(raiseIn(ys, 2051)).toEqual([]);
  });

  it("on a source that runs past retirement, the raise STILL stops at the owner's retirement — the earlier of the two", () => {
    const business = alex({ incomeSources: [source({ type: "SELF_EMPLOYMENT", stopsAtRetirement: false })] });
    const ys = years(input([business], [raise([payLine(500)], { type: "BUSINESS_START" })]));
    // The business itself keeps paying…
    expect(ys.find((y) => y.year === 2055)!.incomeBySource.some((e) => e.label === "Salary")).toBe(true);
    // …the raise does not.
    expect(raiseIn(ys, 2050)).toHaveLength(1);
    expect(raiseIn(ys, 2051)).toEqual([]);
  });

  it("stops when the source ends (its endYear)", () => {
    const ys = years(input([alex({ incomeSources: [source({ endYear: 2032 })] })], [raise([payLine(500)])]));
    expect(raiseIn(ys, 2032)).toHaveLength(1);
    expect(raiseIn(ys, 2033)).toEqual([]);
  });

  // Reversed on the substance: a raise folded into its source IS that source's pay, so it
  // joins the base BEFORE the share.
  it("an INCOME_SHARE of 0.5 halves the RAISED pay — the source and the raise folded into it", () => {
    const share: CostLine = { kind: "INCOME_SHARE", label: "Income", amount: null, share: 0.5, startsAtYear: YEAR, startsAtMonth: 1, runsForMonths: null };
    const partTime: ProjectionMilestone = { name: "Part time", type: "PART_TIME_WORK", triggerYear: YEAR, triggerAge: null, anchor: "YEAR", memberId: "alex", costLines: [share] };
    const y = years(input([alex({ incomeSources: [source({ growthRate: 0 })] })], [raise([payLine(500)]), partTime])).find((r) => r.year === 2027)!;
    expect(y.incomeBySource.find((e) => e.label === "Salary")!.amount).toBeCloseTo(50_000, 6);
    expect(y.incomeBySource.find((e) => e.milestoneId === "ms-raise")!.amount).toBeCloseTo(3_000, 6);
  });

  it("a SABBATICAL (income × 0) pays no raise for the months off", () => {
    const off: CostLine = { kind: "INCOME_SHARE", label: "Income", amount: null, share: 0, startsAtYear: YEAR, startsAtMonth: 1, runsForMonths: 12 };
    const sabbatical: ProjectionMilestone = { name: "Sabbatical", type: "SABBATICAL", triggerYear: YEAR, triggerAge: null, anchor: "YEAR", memberId: "alex", costLines: [off] };
    const ys = years(input([alex({ incomeSources: [source({ growthRate: 0 })] })], [raise([payLine(500)]), sabbatical]));
    // The sabbatical runs all of 2026 (its twelve months); the raise is back in 2027.
    expect(ys.find((r) => r.year === 2026)!.incomeBySource.find((e) => e.milestoneId === "ms-raise")!.amount).toBeCloseTo(0, 6);
    expect(ys.find((r) => r.year === 2027)!.incomeBySource.find((e) => e.milestoneId === "ms-raise")!.amount).toBeCloseTo(6_000, 6);
  });

  it("a year the source states in amountByYear carries no raise — that year's pay is the household's statement", () => {
    const ys = years(input([alex({ incomeSources: [source({ amountByYear: { "2028": 90_000 } })] })], [raise([payLine(500)])]));
    expect(raiseIn(ys, 2027)).toHaveLength(1);
    expect(raiseIn(ys, 2028)).toEqual([]);
    expect(raiseIn(ys, 2029)).toHaveLength(1);
  });

  it("leave-one-out: the plan without the row is exactly the plan without the raise", () => {
    const a = years(input([alex()], []));
    const b = years(input([alex()], [raise([payLine(500)])].filter((m) => m.milestoneId !== "ms-raise")));
    for (let i = 0; i < a.length; i++) expect(b[i]!.grossIncome).toBe(a[i]!.grossIncome);
  });
});
