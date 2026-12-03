/**
 * G-cash-tax-pool — E-cash-tax: the cash pool pays its own interest's tax.
 *
 * The cash pool's interest is ordinary income.
 */
import { describe, expect, it } from "vitest";
import { runProjection, type ProjectionAssumptions, type ProjectionInput, type ProjectionMember, type ProjectionSnapshot, type ProjectionYear } from "../../planning/projection-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

function assumptions(overrides: Partial<ProjectionAssumptions> = {}): ProjectionAssumptions {
  return {
    inflationRate: 0,
    ssBenefitReduction: 0,
    returnUsLargeCap: 0.06,
    returnUsSmallCap: 0.06,
    returnIntlDeveloped: 0.06,
    returnEmergingMarkets: 0.06,
    returnUsAggregateBonds: 0.04,
    returnRealEstate: 0,
    returnCash: 0.04,
    returnListedReits: 0,
    retirementSpendingPct: 1,
    spendingGrowthRate: 0,
    savingsToInvestmentsPct: 0.6,
    ...overrides,
  };
}

function earner(salary: number): ProjectionMember {
  return {
    memberId: "m1",
    name: "Primary",
    currentAge: 40,
    retirementAge: 95,
    currentAnnualSalary: salary,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    salaryByYear: {},
    incomeSources: [
      { label: "Salary", type: "W2_SALARY", annualAmount: salary, growthRate: 0, annualBonus: 0, startYear: null, endYear: null, amountByYear: {}, stopsAtRetirement: true },
    ],
  };
}

function snapshot(cash: number, overrides: Partial<ProjectionSnapshot> = {}): ProjectionSnapshot {
  return {
    totalAssets: 300_000 + cash,
    totalLiabilities: 0,
    investmentAssets: 300_000,
    cashAssets: cash,
    currentAnnualSpending: 90_000,
    currentAnnualIncome: 0,
    assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    assetAllocationBasis: "HOLDINGS",
    // a deferred pool, so the elective-deferral solve runs in every saving year (refinement
    // (a))
    taxableAssets: 100_000,
    taxDeferredAssets: 150_000,
    taxExemptAssets: 50_000,
    assumedTaxPoolAccountCount: 0,

    taxExemptHoldings: [{ ownerId: "m1", planKind: "EMPLOYER_PLAN", balance: 50_000 }],
    ...overrides,
  };
}

function input(cash: number, overrides: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: assumptions(),
    members: [earner(200_000)],
    milestones: [],
    snapshot: snapshot(cash),
    projectionYears: 25,
    taxConfig: statedTaxBasis("SINGLE", "TX"),
    ...overrides,
  };
}

const run = (i: ProjectionInput): readonly ProjectionYear[] => runProjection(i, { currentYear: 2026 }).years;

describe("a pure inflow kept in cash", () => {
  const without = run(input(40_000));
  const withMore = run(input(140_000)); // $100,000 more, in cash, from the first day

  it("every saving year: the household saves, so the KAT is the saving-year rule", () => {
    for (const y of withMore) expect(y.withdrawalByPool.total).toBe(0);
  });

  it("moves every invested pool by 0.00, in every year", () => {
    for (let i = 0; i < without.length; i++) {
      const a = without[i]!;
      const b = withMore[i]!;
      expect(Math.abs(b.taxableAccountBalance - a.taxableAccountBalance), `${a.year} taxable`).toBeLessThan(0.005);
      expect(Math.abs(b.taxDeferredAccountBalance - a.taxDeferredAccountBalance), `${a.year} tax-deferred`).toBeLessThan(0.005);
      expect(Math.abs(b.taxExemptAccountBalance - a.taxExemptAccountBalance), `${a.year} tax-exempt`).toBeLessThan(0.005);
      expect(Math.abs(b.electiveDeferral - a.electiveDeferral), `${a.year} the deferral`).toBeLessThan(0.005);
    }
  });

  it("moves the cash pool by its interest less that interest's tax — the whole extra tax is the cash pool's", () => {
    let prevDelta = 100_000;
    for (let i = 0; i < without.length; i++) {
      const a = without[i]!;
      const b = withMore[i]!;
      const dInterest = b.cashGrowth - a.cashGrowth;
      const dTax = b.totalTax - a.totalTax;
      expect(dInterest, `${a.year}: the interest on the extra cash`).toBeCloseTo(prevDelta * 0.04, 6);
      expect(b.cashInterestTax - a.cashInterestTax, `${a.year}: all the extra tax is charged to the cash pool`).toBeCloseTo(dTax, 6);
      // ordinary income at the household's marginal rate (single, TX, ~$200,000 of wages: the
      // federal 32% band or below)
      expect(dTax / dInterest).toBeGreaterThan(0.2);
      expect(dTax / dInterest).toBeLessThan(0.4);
      const delta = b.cashAssets - a.cashAssets;
      expect(delta, `${a.year}: cash moves by growth × (1 − the marginal rate)`).toBeCloseTo(prevDelta + dInterest - dTax, 4);
      prevDelta = delta;
    }
  });
});

describe("the sign guard: a pure inflow in cash never lowers the plan's peak", () => {
  const peak = (ys: readonly ProjectionYear[]) => Math.max(...ys.map((y) => y.netWorth));
  it.each([1_000, 100_000])("$%i more cash → a higher peak", (extra) => {
    expect(peak(run(input(40_000 + extra)))).toBeGreaterThan(peak(run(input(40_000))));
  });
});

describe("a year whose only gap is the interest's own tax is a saving year", () => {
  it("nothing is drawn, nothing is unfunded; the cash pool pays the tax out of the interest it holds", () => {
    // Size the spending so the wages alone leave $100 of savings, then hold $1,000,000 of cash
    // at 4%. No deferred pool, so no deferral moves the wages' tax between the two runs.
    const noDeferral = (cash: number, spend: number) =>
      input(cash, { projectionYears: 1, snapshot: snapshot(cash, { taxableAssets: 250_000, taxDeferredAssets: 0, currentAnnualSpending: spend }) });
    const base = run(noDeferral(0, 90_000))[0]!;
    const spending = 90_000 + base.netSavings - 100;
    expect(run(noDeferral(0, spending))[0]!.netSavings).toBeCloseTo(100, 6);
    const y = run(noDeferral(1_000_000, spending))[0]!;
    expect(y.cashInterestTax).toBeGreaterThan(100);
    expect(y.netSavings).toBeLessThan(0);
    expect(y.withdrawalByPool.total).toBe(0);
    expect(y.unfundedShortfall).toBe(0);
    // the cash pool: its opening balance, its interest, less its tax, plus its share of the
    // $100 the wages saved
    expect(y.cashAssets).toBeCloseTo(1_000_000 + y.cashGrowth - y.cashInterestTax + (y.netSavings + y.cashInterestTax) * 0.4, 4);
  });

  it("no tax config → no cash interest tax is charged anywhere (the old engine, to the bit)", () => {
    for (const y of run(input(140_000, { taxConfig: undefined }))) expect(y.cashInterestTax).toBe(0);
  });
});

describe("the deferral's fixed point is the lower root (a constructed NYC household, 2032)", () => {
  it("2032's elective deferral is 33,465.96 — never the upper root 33,837.79", () => {
    const earnerAt = (id: string, salary: number): ProjectionMember => ({
      ...earner(salary),
      memberId: id,
      name: id,
      retirementAge: 65,
      salaryGrowthRate: 0.03,
      incomeSources: [{ label: "Salary", type: "W2_SALARY", annualAmount: salary, growthRate: 0.03, annualBonus: 0, startYear: null, endYear: null, amountByYear: {}, stopsAtRetirement: true }],
    });
    const nyc: ProjectionInput = {
      assumptions: assumptions({ inflationRate: 0.025 }),
      members: [earnerAt("m1", 232_000), earnerAt("m2", 72_000)],
      milestones: [],
      snapshot: {
        totalAssets: 500_000,
        totalLiabilities: 0,
        investmentAssets: 300_000,
        cashAssets: 200_000,
        currentAnnualSpending: 120_000,
        currentAnnualIncome: 0,
        assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
        assetAllocationBasis: "HOLDINGS",
        taxableAssets: 100_000,
        taxDeferredAssets: 150_000,
        taxExemptAssets: 50_000,
        assumedTaxPoolAccountCount: 0,
      },
      projectionYears: 12,
      taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "NY", "NYC"),
    };
    const y2032 = run(nyc).find((y) => y.year === 2032)!;
    expect(y2032.electiveDeferral).toBeCloseTo(33_465.96, 1);
    expect(Math.abs(y2032.electiveDeferral - 33_837.79)).toBeGreaterThan(300);
  });
});
