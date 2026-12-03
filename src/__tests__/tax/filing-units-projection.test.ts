import { describe, it, expect } from "vitest";
import { resolveTaxBasis, type TaxBasisMember } from "../../tax/tax-basis.js";
import { runProjection, type ProjectionInput, type ProjectionMember } from "../../planning/projection-engine.js";
import type { TaxBasis } from "../../types/tax-basis.js";

const NOW = new Date("2026-06-15T12:00:00Z");

const ZERO_RETURNS = {
  inflationRate: 0,
  ssBenefitReduction: 0,
  returnUsLargeCap: 0,
  returnUsSmallCap: 0,
  returnIntlDeveloped: 0,
  returnEmergingMarkets: 0,
  returnUsAggregateBonds: 0,
  returnRealEstate: 0,
  returnCash: 0,
  returnListedReits: 0,
  retirementSpendingPct: 1,
  spendingGrowthRate: 0,
  savingsToInvestmentsPct: 0,
};

function earner(id: string, salary: number): ProjectionMember {
  return {
    memberId: id,
    name: id,
    currentAge: 36,
    retirementAge: 95,
    currentAnnualSalary: salary,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    salaryByYear: {},
    incomeSources: [],
  };
}

function plan(
  members: ProjectionMember[],
  taxConfig: TaxBasis,
  dependents: ProjectionInput["dependents"] = undefined,
): ProjectionInput {
  return {
    assumptions: ZERO_RETURNS,
    members,
    milestones: [],
    snapshot: {
      totalAssets: 0,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 0,
      currentAnnualSpending: 50_000,
      currentAnnualIncome: members.reduce((t, m) => t + m.currentAnnualSalary, 0),
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
    },
    projectionYears: 3,
    taxConfig,
    ...(dependents != null ? { dependents } : {}),
  };
}

const adult = (id: string, relationship: string | null): TaxBasisMember => ({
  id,
  isDependent: false,
  relationship,
  dateOfBirth: new Date("1990-01-01"),
});

function basis(members: readonly TaxBasisMember[], statedMarriage: boolean | null): TaxBasis {
  return resolveTaxBasis({ taxFilingStatus: null, taxState: null, taxCity: null, members, plansMarriage: false, statedMarriage, now: NOW });
}

describe("the projection files on the basis's returns", () => {
  it("an unmarried couple: year-1 federal = two single returns, 13,590", () => {
    const b = basis([adult("alex", "SELF"), adult("blair", "PARTNER")], false);
    const y1 = runProjection(plan([earner("alex", 90_000), earner("blair", 40_000)], b), { currentYear: 2026 }).years[0]!;
    expect(y1.year).toBe(2026);
    expect(y1.federalTax).toBeCloseTo(13_590, 2);
  });

  it("a stated spouse: one joint return, 11,240", () => {
    const b = basis([adult("alex", "SELF"), adult("blair", "SPOUSE")], true);
    const y1 = runProjection(plan([earner("alex", 90_000), earner("blair", 40_000)], b), { currentYear: 2026 }).years[0]!;
    expect(y1.federalTax).toBeCloseTo(11_240, 2);
  });

  it("one adult with a child: head of household, 1,748", () => {
    const kid: TaxBasisMember = { id: "kid", isDependent: true, relationship: "CHILD", dateOfBirth: new Date("2018-03-01") };
    const b = basis([adult("alex", "SELF"), kid], null);
    const y1 = runProjection(
      plan([earner("alex", 60_000)], b, [{ dateOfBirth: kid.dateOfBirth, relationship: "CHILD" }]),
      { currentYear: 2026 },
    ).years[0]!;
    expect(y1.filingStatus).toBe("HEAD_OF_HOUSEHOLD");
    expect(y1.federalTax).toBeCloseTo(1_748, 2);
  });

  it("head of household is keyed to the year: 18 in 2026 (HoH, 7,048), 19 in 2027 (single)", () => {
    const dob = new Date("2008-06-01");
    const kid: TaxBasisMember = { id: "kid", isDependent: true, relationship: "CHILD", dateOfBirth: dob };
    const b = basis([adult("alex", "SELF"), kid], null);
    expect(b.filingStatus).toBe("HEAD_OF_HOUSEHOLD");
    const years = runProjection(plan([earner("alex", 90_000)], b, [{ dateOfBirth: dob, relationship: "CHILD" }]), {
      currentYear: 2026,
    }).years;
    expect(years.map((y) => [y.year, y.filingStatus])).toEqual([
      [2026, "HEAD_OF_HOUSEHOLD"],
      [2027, "SINGLE"],
      [2028, "SINGLE"],
    ]);
    expect(years[0]!.federalTax).toBeCloseTo(7_048, 2);
  });

  it("a child due in 2027: single in 2026, head of household from the birth year — never before", () => {
    const due = new Date("2027-04-18");
    const b = basis([adult("alex", "SELF"), { id: "kid", isDependent: true, relationship: "CHILD", dateOfBirth: due }], null);
    expect(b.filingStatus).toBe("SINGLE");
    const years = runProjection(plan([earner("alex", 90_000)], b, [{ dateOfBirth: due, relationship: "CHILD" }]), {
      currentYear: 2026,
    }).years;
    expect(years.map((y) => y.filingStatus)).toEqual(["SINGLE", "HEAD_OF_HOUSEHOLD", "HEAD_OF_HOUSEHOLD"]);
  });
});
