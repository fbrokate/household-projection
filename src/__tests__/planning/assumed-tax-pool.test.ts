import { describe, it, expect } from "vitest";
import { resolveProjectionCompleteness } from "../../planning/projection-completeness.js";
import type {
  ProjectionInput,
  ProjectionSnapshot,
  ProjectionAssumptions,
  ProjectionMember,
} from "../../planning/projection-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";


function makeAssumptions(): ProjectionAssumptions {
  return {
    inflationRate: 0.025,
    ssBenefitReduction: 0,
    returnUsLargeCap: 0.052,
    returnUsSmallCap: 0.045,
    returnIntlDeveloped: 0.071,
    returnEmergingMarkets: 0.059,
    returnUsAggregateBonds: 0.041,
    returnRealEstate: 0.058,
    returnCash: 0.038,
    returnListedReits: 0.062,
    retirementSpendingPct: 0.8,
    spendingGrowthRate: 0.005,
    savingsToInvestmentsPct: 0.6,
  };
}

function makeMember(): ProjectionMember {
  return {
    memberId: "primary",
    name: "Jordan",
    currentAge: 47,
    retirementAge: 65,
    currentAnnualSalary: 78_000,
    salaryGrowthRate: 0.025,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 2_450,
    ssClaimingAge: 67,
    salaryByYear: {},
    incomeSources: [
      {
        label: "Jordan salary",
        type: "W2_SALARY",
        annualAmount: 78_000,
        growthRate: 0.025,
        annualBonus: 0,
        startYear: null,
        endYear: null,
        amountByYear: {},
        stopsAtRetirement: true,
      },
    ],
  };
}

function makeInput(snapshot: Partial<ProjectionSnapshot>): ProjectionInput {
  return {
    assumptions: makeAssumptions(),
    members: [makeMember()],
    milestones: [],
    snapshot: {
      totalAssets: 349_500,
      totalLiabilities: 212_400,
      investmentAssets: 344_500,
      cashAssets: 0,
      currentAnnualSpending: 72_000,
      currentAnnualIncome: 102_600,
      assetAllocation: { equities: 0.7, fixedIncome: 0.27, realEstate: 0, cash: 0.03, other: 0 },
      taxableAssets: 40_000,
      taxDeferredAssets: 280_500,
      taxExemptAssets: 24_000,
      ...snapshot,
    },
    projectionYears: 41,
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "NC"),
  };
}

describe("completeness reports the Roth question", () => {
  it("reports the fact missing when a pool was assumed", () => {
    const c = resolveProjectionCompleteness(makeInput({ assumedTaxPoolAccountCount: 1 }));
    expect(c.missingImproving).toContain("retirement_account_tax_type");
    expect(c.basis).toBe("PARTIAL");
  });

  it("reports it satisfied when every pool is stated or inferred", () => {
    const c = resolveProjectionCompleteness(makeInput({ assumedTaxPoolAccountCount: 0 }));
    expect(c.missingImproving).not.toContain("retirement_account_tax_type");
    expect(c.basis).toBe("COMPLETE");
  });

  it("does not report the fact when the caller never looked", () => {
    const c = resolveProjectionCompleteness(makeInput({}));
    expect(c.missingImproving).not.toContain("retirement_account_tax_type");
    expect(c.basis).toBe("COMPLETE");
  });

  it("reads the field rather than always answering the same way", () => {
    // The clauses above all end at "not in missingImproving", so on their own a predicate
    // hardcoded to `true` would satisfy every one of them. This is the one that fails if it
    // is.
    const clean = resolveProjectionCompleteness(makeInput({ assumedTaxPoolAccountCount: 0 }));
    const dirty = resolveProjectionCompleteness(makeInput({ assumedTaxPoolAccountCount: 2 }));
    expect(clean.missingImproving).not.toEqual(dirty.missingImproving);
    expect(dirty.missingImproving).toEqual(["retirement_account_tax_type"]);
  });
});
