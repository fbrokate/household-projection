import { describe, it, expect } from "vitest";
import { runProjection, type ProjectionInput } from "../../planning/projection-engine.js";

function makeInput(overrides: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: {
      inflationRate: 0.025,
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
      spendingGrowthRate: 0.005,
      savingsToInvestmentsPct: 0.6,
    },
    members: [
      {
        memberId: "m1",
        name: "Alice",
        currentAge: 35,
        retirementAge: 65,
        currentAnnualSalary: 100000,
        salaryGrowthRate: 0.03,
        annualBonusEstimate: 0,
        ssBenefitMonthly: 2000,
        ssClaimingAge: 67,
        salaryByYear: {},
        incomeSources: [],
      },
      {
        memberId: "m2",
        name: "Bob",
        currentAge: 33,
        retirementAge: 65,
        currentAnnualSalary: 80000,
        salaryGrowthRate: 0.03,
        annualBonusEstimate: 0,
        ssBenefitMonthly: 1500,
        ssClaimingAge: 67,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    milestones: [],
    snapshot: {
      totalAssets: 300000,
      totalLiabilities: 0,
      investmentAssets: 200000,
      cashAssets: 0,
      currentAnnualSpending: 120000,
      currentAnnualIncome: 180000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.3, realEstate: 0, cash: 0.1, other: 0 },
    },
    projectionYears: 40,
    ...overrides,
  };
}

describe("ProjectionYear.incomeBySource", () => {
  it("populates per-source breakdown for legacy single-source members", () => {
    const result = runProjection(makeInput());
    const year0 = result.years[0];

    expect(year0.incomeBySource).toBeDefined();
    expect(year0.incomeBySource.length).toBeGreaterThanOrEqual(2);

    const aliceSalary = year0.incomeBySource.find(
      (s) => s.memberId === "m1" && s.label === "W2 Salary",
    );
    expect(aliceSalary).toBeDefined();
    expect(aliceSalary!.amount).toBeCloseTo(100000, -2);

    const bobSalary = year0.incomeBySource.find(
      (s) => s.memberId === "m2" && s.label === "W2 Salary",
    );
    expect(bobSalary).toBeDefined();
    expect(bobSalary!.amount).toBeCloseTo(80000, -2);
  });

  it("includes Social Security after claiming age", () => {
    const result = runProjection(makeInput());
    // Alice claims SS at 67, she's 35 now, so year index 32 (age 67)
    const ssYear = result.years[32];
    const ssEntries = ssYear.incomeBySource.filter((s) => s.label === "Social Security");
    expect(ssEntries.length).toBeGreaterThanOrEqual(1);
    expect(ssEntries[0].amount).toBeGreaterThan(0);
  });

  it("income sources sum to grossIncome", () => {
    const result = runProjection(makeInput());
    for (const year of result.years.slice(0, 5)) {
      const sourceSum = year.incomeBySource.reduce((s, e) => s + e.amount, 0);
      // May differ slightly due to phase overrides or milestone effects, but should be close
      expect(sourceSum).toBeCloseTo(year.grossIncome, -1);
    }
  });

  it("populates per-source breakdown for multi-source members", () => {
    const input = makeInput({
      members: [
        {
          memberId: "m1",
          name: "Alice",
          currentAge: 35,
          retirementAge: 65,
          currentAnnualSalary: 0,
          salaryGrowthRate: 0,
          annualBonusEstimate: 0,
          ssBenefitMonthly: 2000,
          ssClaimingAge: 67,
          salaryByYear: {},
          incomeSources: [
            { label: "W2 Salary", type: "W2_SALARY", annualAmount: 90000, growthRate: 0.03, annualBonus: 10000, startYear: null, endYear: null, amountByYear: {}, stopsAtRetirement: true },
            { label: "Pension", type: "PENSION", annualAmount: 24000, growthRate: 0.02, annualBonus: 0, startYear: 2056, endYear: null, amountByYear: {}, stopsAtRetirement: false },
          ],
        },
      ],
    });

    const result = runProjection(input);
    const year0 = result.years[0];

    const salary = year0.incomeBySource.find((s) => s.label === "W2 Salary");
    expect(salary).toBeDefined();
    expect(salary!.amount).toBe(100000); // 90000 + 10000 bonus

    // Pension doesn't start until 2056
    const pension = year0.incomeBySource.find((s) => s.label === "Pension");
    expect(pension).toBeUndefined();

    // Check a year where pension is active (2056, year index 30)
    const pensionYear = result.years[30];
    const pensionEntry = pensionYear.incomeBySource.find((s) => s.label === "Pension");
    expect(pensionEntry).toBeDefined();
    expect(pensionEntry!.amount).toBeGreaterThan(0);
  });
});
