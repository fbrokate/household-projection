/**
 * Projection Engine — Authority Tests
 *
 * Mathematical verification of compound growth, accumulation, drawdown, multi-phase
 * transitions, inflation adjustment, and edge cases.
 */

import { describe, it, expect } from "vitest";
import { milestoneFromImpact } from "../../planning/cost-lines.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionAssumptions,
  type ProjectionSnapshot,
  type ProjectionMember,
} from "../../planning/projection-engine.js";
import { computeBlendedReturn } from "../../planning/asset-allocation.js";

// ── Helpers ──

/** Assumptions with all return categories set to the same value for predictability. */
function flatAssumptions(rate: number, inflation = 0): ProjectionAssumptions {
  return {
    inflationRate: inflation,
    ssBenefitReduction: 0,
    returnUsLargeCap: rate,
    returnUsSmallCap: rate,
    returnIntlDeveloped: rate,
    returnEmergingMarkets: rate,
    returnUsAggregateBonds: rate,
    returnRealEstate: rate,
    returnCash: rate,
    returnListedReits: rate,
    retirementSpendingPct: 1.0, // no spending reduction at retirement unless overridden
    spendingGrowthRate: 0,
    savingsToInvestmentsPct: 0.6,
  };
}

/** 100% equities allocation so blended return = the equity blend = the flat rate. */
const ALL_EQUITIES: ProjectionSnapshot["assetAllocation"] = {
  equities: 1,
  fixedIncome: 0,
  realEstate: 0,
  cash: 0,
  other: 0,
};

/** A single member who is far from retirement and Social Security. */
function simpleMember(overrides: Partial<ProjectionMember> = {}): ProjectionMember {
  return {
    memberId: "m1",
    name: "Test",
    currentAge: 30,
    retirementAge: 95, // far away — stays employed the whole projection
    currentAnnualSalary: 0,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 99,
    salaryByYear: {},
    incomeSources: [],
    ...overrides,
  };
}

function simpleSnapshot(overrides: Partial<ProjectionSnapshot> = {}): ProjectionSnapshot {
  return {
    totalAssets: 0,
    totalLiabilities: 0,
    investmentAssets: 0,
    cashAssets: 0,
    currentAnnualSpending: 0,
    // Not read by the engine's arithmetic — `currentAnnualIncome` appears nowhere in the year
    // loop, so this value cannot move a single number below. It IS read by
    // `resolveProjectionCompleteness`: a snapshot reporting zero income AND zero spending is
    // the shape of a household with no transactions on file, and the engine now declines to
    // project one.
    currentAnnualIncome: 90_000,
    assetAllocation: ALL_EQUITIES,
    ...overrides,
  };
}

function makeInput(overrides: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: flatAssumptions(0.07),
    members: [simpleMember()],
    milestones: [],
    snapshot: simpleSnapshot(),
    projectionYears: 10,
    ...overrides,
  };
}

describe("computeBlendedReturn", () => {
  it("returns the flat rate when all return assumptions are identical", () => {
    const assumptions = flatAssumptions(0.07);
    // With all returns = 7%, any allocation should produce 7%
    const result = computeBlendedReturn(assumptions, ALL_EQUITIES);
    expect(result).toBeCloseTo(0.07, 8);
  });

  it("blends correctly with mixed allocation", () => {
    const assumptions = flatAssumptions(0.07);
    // When all returns are equal, allocation doesn't matter
    const mixed = { equities: 0.6, fixedIncome: 0.3, realEstate: 0, cash: 0.1, other: 0 };
    expect(computeBlendedReturn(assumptions, mixed)).toBeCloseTo(0.07, 8);
  });

  it("weights different return rates by allocation", () => {
    // Only equities (7%) and cash (2%), 50/50
    const assumptions: ProjectionAssumptions = {
      ...flatAssumptions(0),
      returnUsLargeCap: 0.10,
      returnUsSmallCap: 0.10,
      returnIntlDeveloped: 0.10,
      returnEmergingMarkets: 0.10,
      returnCash: 0.02,
    };
    const alloc = { equities: 0.5, fixedIncome: 0, realEstate: 0, cash: 0.5, other: 0 };
    // Equity blend = 0.10*0.5 + 0.10*0.1 + 0.10*0.25 + 0.10*0.15 = 0.10 Result = 0.5 * 0.10 +
    // 0.5 * 0.02 = 0.06
    expect(computeBlendedReturn(assumptions, alloc)).toBeCloseTo(0.06, 8);
  });
});

describe("Simple compound growth", () => {
  it("grows $100K at 7% for 30 years with no income or spending", () => {
    // Engine logic (no-tax path):
    //   Year 0: investmentAssets = 100K, growth = 100K * 0.07 = 7K
    //     netSavings = 0, investmentAssets += 0*0.6 + 7K = 107K
    //     totalAssets = 100K + 0 + 7K = 107K
    //   Year 1: investmentAssets = 107K, growth = 107K * 0.07 = 7.49K
    //     totalAssets = 107K + 7.49K = 114.49K
    //   ...pattern: investmentAssets(n) = 100K * 1.07^n (exactly, since savings=0)
    //
    // After 30 years: 100K * 1.07^30 = $761,225.50
    const result = runProjection(
      makeInput({
        assumptions: flatAssumptions(0.07),
        snapshot: simpleSnapshot({
          totalAssets: 100_000,
          investmentAssets: 100_000,
        }),
        projectionYears: 30,
      }),
    );

    expect(result.years).toHaveLength(30);

    const last = result.years[29];
    // $100K * 1.07^30 = $761,225.50
    const expected = 100_000 * Math.pow(1.07, 30);
    expect(last.investmentAssets).toBeCloseTo(expected, -1);
    expect(last.totalAssets).toBeCloseTo(expected, -1);
    expect(last.netWorth).toBeCloseTo(expected, -1);
  });

  it("grows $100K at 7% for 1 year correctly", () => {
    const result = runProjection(
      makeInput({
        assumptions: flatAssumptions(0.07),
        snapshot: simpleSnapshot({
          totalAssets: 100_000,
          investmentAssets: 100_000,
        }),
        projectionYears: 1,
      }),
    );

    const y0 = result.years[0];
    // Year 0: growth = 100K * 0.07 = 7K
    expect(y0.investmentGrowth).toBeCloseTo(7_000, 0);
    expect(y0.investmentAssets).toBeCloseTo(107_000, 0);
    expect(y0.totalAssets).toBeCloseTo(107_000, 0);
  });
});

describe("Zero real return (nominal = inflation)", () => {
  it("investment value grows nominally but real value stays flat", () => {
    // Nominal return = 3%, inflation = 3% → real return ≈ 0
    const rate = 0.03;
    const result = runProjection(
      makeInput({
        assumptions: flatAssumptions(rate, rate),
        snapshot: simpleSnapshot({
          totalAssets: 500_000,
          investmentAssets: 500_000,
        }),
        projectionYears: 20,
      }),
    );

    const last = result.years[19];
    // Nominal: 500K * 1.03^20 = $903,055.63
    const nominalExpected = 500_000 * Math.pow(1.03, 20);
    expect(last.investmentAssets).toBeCloseTo(nominalExpected, -1);

    // Real value: nominal / cumulativeInflation ≈ 500K Small deviations can occur due to
    // interaction between growth timing and the engine's annual compounding sequence. Accept
    // within 5%.
    const realValue = last.investmentAssets / last.cumulativeInflation;
    expect(Math.abs(realValue - 500_000) / 500_000).toBeLessThan(0.05);
  });
});

describe("Savings accumulation (no starting balance)", () => {
  it("accumulates annual savings with compound growth", () => {
    // $12,000/yr saved ($1K/mo), 6% return, 20 years, no spending.
    //
    // Engine (non-tax path): each year
    //   grossIncome = salary, totalExpenses = 0
    //   netSavings = grossIncome (since no tax config)
    //   investmentAssets += netSavings * 0.6 + investmentGrowth
    //
    // Because the engine only directs 60% of positive savings to investments, we can't
    // directly match the FV-annuity formula. Instead we simulate the engine's actual logic and
    // verify consistency.
    const annualSalary = 12_000;
    const rate = 0.06;

    const result = runProjection(
      makeInput({
        assumptions: flatAssumptions(rate, 0),
        members: [
          simpleMember({
            currentAnnualSalary: annualSalary,
          }),
        ],
        snapshot: simpleSnapshot({
          currentAnnualIncome: annualSalary,
        }),
        projectionYears: 20,
      }),
    );

    // Simulate the engine's non-tax accumulation: investmentAssets(n) = investmentAssets(n-1)
    // * (1 + rate) + annualSalary * 0.6 This is a future-value-of-annuity with annual
    // contribution = 12K * 0.6 = 7,200 FV = 7200 * [(1.06^20 - 1) / 0.06] = 7200 * 36.786 =
    // $264,858
    const annualContribution = annualSalary * 0.6;
    const fvAnnuity = annualContribution * ((Math.pow(1 + rate, 20) - 1) / rate);

    const last = result.years[19];
    expect(last.investmentAssets).toBeCloseTo(fvAnnuity, -2);

    // Total assets should be higher (gets full netSavings, not just 60%) totalAssets gets
    // netSavings + investmentGrowth each year So totalAssets = annualSalary * 20 + sum of all
    // investmentGrowth
    expect(last.totalAssets).toBeGreaterThan(last.investmentAssets);
  });

  it("year-over-year investment assets follow recurrence relation", () => {
    const annualSalary = 50_000;
    const rate = 0.05;

    const result = runProjection(
      makeInput({
        assumptions: flatAssumptions(rate, 0),
        members: [simpleMember({ currentAnnualSalary: annualSalary })],
        snapshot: simpleSnapshot({ currentAnnualIncome: annualSalary }),
        projectionYears: 5,
      }),
    );

    // Verify the recurrence: inv(n) = inv(n-1) * (1+r) + salary * 0.6
    let expectedInv = 0;
    for (let i = 0; i < 5; i++) {
      const growth = expectedInv * rate;
      expectedInv = expectedInv + growth + annualSalary * 0.6;
      expect(result.years[i].investmentAssets).toBeCloseTo(expectedInv, -1);
    }
  });
});

describe("Drawdown phase", () => {
  it("$1M portfolio with $50K/yr withdrawal at 5% lasts 30+ years", () => {
    // Start with $1M, spend $50K/yr, 5% return, no income, no inflation. The member is already
    // retired (age >= retirementAge).
    //
    // Classic withdrawal: portfolio grows at 5% but withdrawals erode it. At 5% withdrawal
    // rate on $1M, the math is tight but should last ~30+ years if spending stays flat
    // (inflation=0, retirementSpendingPct=1).
    const result = runProjection(
      makeInput({
        assumptions: {
          ...flatAssumptions(0.05, 0),
          retirementSpendingPct: 1.0,
        },
        members: [
          simpleMember({
            currentAge: 65,
            retirementAge: 65, // already retired
          }),
        ],
        snapshot: simpleSnapshot({
          totalAssets: 1_000_000,
          investmentAssets: 1_000_000,
          cashAssets: 0,
          currentAnnualSpending: 50_000,
        }),
        projectionYears: 40,
      }),
    );

    // At 5% return and 5% withdrawal, the portfolio should sustain for a very long time.
    // In fact with 5% growth and $50K withdrawal from $1M:
    //   Year 0: growth = 50K, netSavings = -50K → assets flat
    // But investmentAssets gets only 30% of negative savings hit.
    //
    // Check that after 30 years the portfolio is still positive.
    const year30 = result.years[29];
    expect(year30.netWorth).toBeGreaterThan(0);

    // The plan funds itself the whole way — no year the drawable assets could not cover.
    expect(result.summary.runwayYears).toBeNull();
    expect(result.summary.firstUnfundedYear).toBeNull();
    expect(result.years.every((y) => y.unfundedShortfall === 0)).toBe(true);
  });

  it("high withdrawal rate depletes portfolio", () => {
    // $500K portfolio, $100K/yr spending (20% withdrawal), 5% return. This should deplete
    // relatively quickly.
    const result = runProjection(
      makeInput({
        assumptions: {
          ...flatAssumptions(0.05, 0),
          retirementSpendingPct: 1.0,
        },
        members: [
          simpleMember({
            currentAge: 65,
            retirementAge: 65,
          }),
        ],
        snapshot: simpleSnapshot({
          totalAssets: 500_000,
          investmentAssets: 500_000,
          cashAssets: 0,
          currentAnnualSpending: 100_000,
        }),
        projectionYears: 30,
      }),
    );

    // With 20% withdrawal and 5% return, portfolio should eventually deplete. runwayYears
    // should be populated (not null).
    expect(result.summary.runwayYears).not.toBeNull();
    expect(result.summary.runwayYears!).toBeLessThan(30);
    expect(result.summary.firstUnfundedYear).not.toBeNull();
  });
});

describe("Multi-phase: accumulation then distribution", () => {
  it("transitions from saving to spending at retirement age", () => {
    // Age 55, retires at 65. Earns $120K/yr, spends $80K/yr. After retirement: no salary,
    // spending continues.
    const result = runProjection(
      makeInput({
        assumptions: {
          ...flatAssumptions(0.06, 0),
          retirementSpendingPct: 0.8, // spending drops 20% at retirement
        },
        members: [
          simpleMember({
            currentAge: 55,
            retirementAge: 65,
            currentAnnualSalary: 120_000,
          }),
        ],
        snapshot: simpleSnapshot({
          totalAssets: 800_000,
          investmentAssets: 600_000,
          cashAssets: 0,
          currentAnnualSpending: 80_000,
          currentAnnualIncome: 120_000,
        }),
        projectionYears: 25,
      }),
    );

    // Year index 0-9: age 55-64, working (has salary income) Year index 10+: age 65+, retired
    // (no salary income)

    // During accumulation: grossIncome should include salary
    const workingYear = result.years[5];
    expect(workingYear.grossIncome).toBeGreaterThan(100_000);

    // At retirement: salary stops
    const retiredYear = result.years[10];
    expect(retiredYear.grossIncome).toBe(0); // no SS yet, no salary

    // Spending should drop by retirementSpendingPct Pre-retirement spending at year 10 would
    // be 80K (no inflation) Post-retirement: 80K * 0.8 = 64K
    expect(retiredYear.totalExpenses).toBeCloseTo(64_000, -2);

    // Net worth should have grown during accumulation
    const preRetirement = result.years[9]; // last working year
    expect(preRetirement.netWorth).toBeGreaterThan(800_000);

    // After retirement, net savings should be negative (spending with no income)
    const lateRetired = result.years[15]; // age 70, 5 years into retirement
    expect(lateRetired.netSavings).toBeLessThan(0);
  });
});

describe("Inflation adjustment", () => {
  it("spending grows with inflation over time", () => {
    // $50K base spending, 3% inflation, no spending growth rate. Year n spending = 50K * (1 +
    // 0.03)^n
    const inflation = 0.03;
    const baseSpending = 50_000;

    const result = runProjection(
      makeInput({
        assumptions: {
          ...flatAssumptions(0.07, inflation),
          spendingGrowthRate: 0,
          savingsToInvestmentsPct: 0.6,
          retirementSpendingPct: 1.0,
        },
        members: [simpleMember()],
        snapshot: simpleSnapshot({
          totalAssets: 2_000_000,
          investmentAssets: 2_000_000,
          cashAssets: 0,
          currentAnnualSpending: baseSpending,
        }),
        projectionYears: 20,
      }),
    );

    // Year 0: spending = 50K * (1.03)^0 = 50K
    expect(result.years[0].totalExpenses).toBeCloseTo(baseSpending, 0);

    // Year 10: spending = 50K * (1.03)^10 = $67,195.82
    const expected10 = baseSpending * Math.pow(1 + inflation, 10);
    expect(result.years[10].totalExpenses).toBeCloseTo(expected10, -1);

    // Year 19: spending = 50K * (1.03)^19 = $87,675.14
    const expected19 = baseSpending * Math.pow(1 + inflation, 19);
    expect(result.years[19].totalExpenses).toBeCloseTo(expected19, -1);

    // Cumulative inflation factor should track (1+inf)^n
    expect(result.years[10].cumulativeInflation).toBeCloseTo(Math.pow(1.03, 10), 6);
    expect(result.years[19].cumulativeInflation).toBeCloseTo(Math.pow(1.03, 19), 6);
  });

  it("spending growth COMPOUNDS with inflation — (1+i)(1+g), not (1+i+g)", () => {
    const inflation = 0.025;
    const spendingGrowth = 0.005;
    const baseSpending = 60_000;
    const totalGrowth = (1 + inflation) * (1 + spendingGrowth) - 1;

    const result = runProjection(
      makeInput({
        assumptions: {
          ...flatAssumptions(0.07, inflation),
          spendingGrowthRate: spendingGrowth,
          savingsToInvestmentsPct: 0.6,
          retirementSpendingPct: 1.0,
        },
        members: [simpleMember()],
        snapshot: simpleSnapshot({
          totalAssets: 2_000_000,
          investmentAssets: 2_000_000,
          cashAssets: 0,
          currentAnnualSpending: baseSpending,
        }),
        projectionYears: 15,
      }),
    );

    // Year 10: 60,000 × (1.030125)^10 = $80,732.89
    const expected10 = baseSpending * Math.pow(1 + totalGrowth, 10);
    expect(result.years[10].totalExpenses).toBeCloseTo(expected10, 6);

    // And it must not match the additive shortcut.
    const additive10 = baseSpending * Math.pow(1 + inflation + spendingGrowth, 10);
    expect(Math.abs(expected10 - additive10)).toBeGreaterThan(50);
    expect(result.years[10].totalExpenses).not.toBeCloseTo(additive10, 0);
  });
});

describe("Edge cases", () => {
  it("zero projection years returns empty array", () => {
    const result = runProjection(
      makeInput({ projectionYears: 0 }),
    );

    expect(result.years).toHaveLength(0);

    expect(result.summary.endingNetWorth).toBeNull();
    expect(result.summary.peakNetWorth).toBeNull();
    expect(result.summary.peakNetWorthYear).toBeNull();
  });

  it("zero starting balance with no income stays at zero", () => {
    const result = runProjection(
      makeInput({
        snapshot: simpleSnapshot(),
        projectionYears: 5,
      }),
    );

    for (const y of result.years) {
      expect(y.totalAssets).toBe(0);
      expect(y.investmentAssets).toBe(0);
      expect(y.netWorth).toBe(0);
      expect(y.investmentGrowth).toBe(0);
    }
  });

  it("negative returns erode portfolio value", () => {
    // -5% return, no income, no spending
    const result = runProjection(
      makeInput({
        assumptions: flatAssumptions(-0.05),
        snapshot: simpleSnapshot({
          totalAssets: 100_000,
          investmentAssets: 100_000,
        }),
        projectionYears: 10,
      }),
    );

    // Year 0: 100K * 0.95 = 95K
    expect(result.years[0].investmentAssets).toBeCloseTo(95_000, 0);

    // Year 9: 100K * 0.95^10 = $59,873.69
    const expected = 100_000 * Math.pow(0.95, 10);
    expect(result.years[9].investmentAssets).toBeCloseTo(expected, -1);

    // Each year's investment growth should be negative
    for (const y of result.years) {
      expect(y.investmentGrowth).toBeLessThan(0);
    }
  });

  it("single projection year produces valid output", () => {
    const result = runProjection(
      makeInput({
        snapshot: simpleSnapshot({
          totalAssets: 250_000,
          investmentAssets: 250_000,
        }),
        projectionYears: 1,
      }),
    );

    expect(result.years).toHaveLength(1);
    expect(result.years[0].investmentGrowth).toBeCloseTo(250_000 * 0.07, 0);
    expect(result.summary.endingNetWorth).toBeCloseTo(250_000 * 1.07, 0);
  });
});

describe("Summary fields", () => {
  it("calculates retirement year from primary member age", () => {
    const result = runProjection(
      makeInput({
        members: [simpleMember({ currentAge: 40, retirementAge: 65 })],
        projectionYears: 30,
      }),
    );

    const currentYear = new Date().getFullYear();
    expect(result.summary.retirementAge).toBe(65);
    expect(result.summary.retirementYear).toBe(currentYear + 25);
  });

  it("tracks peak net worth correctly", () => {
    // Rising for 5 years then declining (high withdrawal rate)
    const result = runProjection(
      makeInput({
        assumptions: flatAssumptions(0.03, 0),
        members: [simpleMember({ currentAge: 60, retirementAge: 62, currentAnnualSalary: 200_000 })],
        snapshot: simpleSnapshot({
          totalAssets: 1_000_000,
          investmentAssets: 1_000_000,
          cashAssets: 0,
          currentAnnualSpending: 150_000,
          currentAnnualIncome: 200_000,
        }),
        projectionYears: 20,
      }),
    );

    // Peak should occur during accumulation (before retirement at age 62)
    const currentYear = new Date().getFullYear();
    expect(result.summary.peakNetWorthYear).toBeGreaterThanOrEqual(currentYear);
    expect(result.summary.peakNetWorth).toBeGreaterThan(1_000_000);

    // Ending net worth should be less than peak (drawdown eroded it)
    expect(result.summary.endingNetWorth!).toBeLessThan(result.summary.peakNetWorth!);
  });
});

describe("Milestone one-time events", () => {
  it("applies one-time cost and windfall in the correct year", () => {
    const currentYear = new Date().getFullYear();

    const result = runProjection(
      makeInput({
        assumptions: flatAssumptions(0, 0), // 0% return for simplicity
        snapshot: simpleSnapshot({
          totalAssets: 500_000,
          investmentAssets: 500_000,
        }),
        milestones: [
          milestoneFromImpact({
            name: "Home Purchase",
            type: "PURCHASE",
            triggerYear: currentYear + 5,
            triggerAge: null,
            oneTimeCost: 100_000,
            oneTimeWindfall: null,
            monthlyIncomeChange: null,
            monthlyExpenseChange: null,
            assetChange: null,
            liabilityChange: null,
            durationMonths: null,
          }),
          milestoneFromImpact({
            name: "Inheritance",
            type: "WINDFALL",
            triggerYear: currentYear + 10,
            triggerAge: null,
            oneTimeCost: null,
            oneTimeWindfall: 200_000,
            monthlyIncomeChange: null,
            monthlyExpenseChange: null,
            assetChange: null,
            liabilityChange: null,
            durationMonths: null,
          }),
        ],
        projectionYears: 15,
      }),
    );

    // Before milestone (year 4): assets still 500K
    expect(result.years[4].totalAssets).toBe(500_000);

    // Year 5: -100K cost → 400K
    expect(result.years[5].totalAssets).toBe(400_000);

    // Year 10: +200K windfall → 600K
    expect(result.years[10].totalAssets).toBe(600_000);
  });
});

describe("Investment growth isolation", () => {
  it("investment growth matches portfolio × blended return each year", () => {
    // With no income/spending, investmentGrowth = previousInvestmentAssets * rate
    const rate = 0.08;
    const result = runProjection(
      makeInput({
        assumptions: flatAssumptions(rate),
        snapshot: simpleSnapshot({
          totalAssets: 200_000,
          investmentAssets: 200_000,
        }),
        projectionYears: 5,
      }),
    );

    // Verify year-by-year growth matches the recurrence
    let expectedInv = 200_000;
    for (let i = 0; i < 5; i++) {
      const expectedGrowth = expectedInv * rate;
      expect(result.years[i].investmentGrowth).toBeCloseTo(expectedGrowth, -1);
      expectedInv += expectedGrowth; // for next year
    }
  });
});

describe("Salary growth over time", () => {
  it("applies salary growth rate compounding annually", () => {
    const baseSalary = 100_000;
    const growthRate = 0.03;

    const result = runProjection(
      makeInput({
        assumptions: flatAssumptions(0.07, 0),
        members: [
          simpleMember({
            currentAnnualSalary: baseSalary,
            salaryGrowthRate: growthRate,
          }),
        ],
        snapshot: simpleSnapshot({
          totalAssets: 100_000,
          investmentAssets: 100_000,
          currentAnnualIncome: baseSalary,
        }),
        projectionYears: 10,
      }),
    );

    // Year 0: salary = 100K * 1.03^0 = 100K
    expect(result.years[0].grossIncome).toBeCloseTo(100_000, 0);

    // Year 5: salary = 100K * 1.03^5 = $115,927.41
    const expected5 = baseSalary * Math.pow(1 + growthRate, 5);
    expect(result.years[5].grossIncome).toBeCloseTo(expected5, -1);

    // Year 9: salary = 100K * 1.03^9 = $130,477.32
    const expected9 = baseSalary * Math.pow(1 + growthRate, 9);
    expect(result.years[9].grossIncome).toBeCloseTo(expected9, -1);
  });
});

describe("savingsToInvestmentsPct actually moves the arithmetic", () => {
  function saver(share: number): ProjectionInput {
    return makeInput({
      assumptions: { ...flatAssumptions(0, 0), savingsToInvestmentsPct: share },
      members: [simpleMember({ currentAnnualSalary: 100_000, salaryGrowthRate: 0 })],
      snapshot: simpleSnapshot({
        totalAssets: 0,
        investmentAssets: 0,
        cashAssets: 0,
        currentAnnualSpending: 40_000,
        currentAnnualIncome: 100_000,
      }),
      projectionYears: 1,
    });
  }

  it("the share is READ, not a literal — 100% and 20% give different answers", () => {
    const all = runProjection(saver(1.0), { currentYear: 2026 }).years[0];
    const fifth = runProjection(saver(0.2), { currentYear: 2026 }).years[0];
    const incumbent = runProjection(saver(0.6), { currentYear: 2026 }).years[0];

    expect(all.netSavings).toBeGreaterThan(0); // CONTROL: there is savings to split
    expect(all.netSavings).toBeCloseTo(fifth.netSavings, 6); // same household

    expect(
      all.investmentAssets,
      "The savings share is not reaching the engine. Fix: read `assumptions.savingsToInvestmentsPct` — a hardcoded 0.6 passes every other test in the suite.",
    ).toBeGreaterThan(fifth.investmentAssets);
    expect(all.investmentAssets).toBeCloseTo(all.netSavings, 6);
    expect(fifth.investmentAssets).toBeCloseTo(all.netSavings * 0.2, 6);
    expect(incumbent.investmentAssets).toBeCloseTo(all.netSavings * 0.6, 6);
  });

  it("total assets are unchanged by the split — it moves money, it does not create it", () => {
    const all = runProjection(saver(1.0), { currentYear: 2026 }).years[0];
    const none = runProjection(saver(0), { currentYear: 2026 }).years[0];
    expect(none.investmentAssets).toBeCloseTo(0, 6);
    expect(all.netWorth).toBeCloseTo(none.netWorth, 6);
  });

  it("a share outside [0,1] is clamped rather than creating or destroying money", () => {
    const over = runProjection(saver(3), { currentYear: 2026 }).years[0];
    const all = runProjection(saver(1.0), { currentYear: 2026 }).years[0];
    expect(over.investmentAssets).toBeCloseTo(all.investmentAssets, 6);
    const under = runProjection(saver(-2), { currentYear: 2026 }).years[0];
    expect(under.investmentAssets).toBeCloseTo(0, 6);
  });

  it("a non-finite share THROWS rather than emitting a curve of JSON nulls", () => {
    expect(() =>
      runProjection(saver(Number.NaN as number), { currentYear: 2026 }),
    ).toThrow(/savingsToInvestmentsPct/);
  });
});
