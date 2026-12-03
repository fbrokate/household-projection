import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionAssumptions,
  type ProjectionIncomeSource,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionSnapshot,
} from "../../planning/projection-engine.js";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const YEAR = 2026;

function assumptions(over: Partial<ProjectionAssumptions> = {}): ProjectionAssumptions {
  return {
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
    savingsToInvestmentsPct: 0.6,
    ...over,
  };
}

function salary(amount: number, over: Partial<ProjectionIncomeSource> = {}): ProjectionIncomeSource {
  return {
    label: "Salary",
    type: "W2_SALARY",
    annualAmount: amount,
    growthRate: 0,
    annualBonus: 0,
    startYear: null,
    endYear: null,
    amountByYear: {},
    stopsAtRetirement: true,
    ...over,
  };
}

function member(id: string, age: number, sources: ProjectionIncomeSource[], over: Partial<ProjectionMember> = {}): ProjectionMember {
  return {
    memberId: id,
    name: id,
    currentAge: age,
    retirementAge: 95,
    currentAnnualSalary: 0,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    ssBenefitMonthly: 0,
    ssClaimingAge: 70,
    salaryByYear: {},
    incomeSources: sources,
    ...over,
  };
}

function snapshot(over: Partial<ProjectionSnapshot> = {}): ProjectionSnapshot {
  return {
    totalAssets: 100_000,
    totalLiabilities: 0,
    investmentAssets: 100_000,
    cashAssets: 0,
    currentAnnualSpending: 60_000,
    currentAnnualIncome: 0,
    assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    assetAllocationBasis: "HOLDINGS",
    taxableAssets: 0,
    taxDeferredAssets: 100_000,
    taxExemptAssets: 0,
    taxDeferredHoldings: [{ ownerId: "a", planKind: "EMPLOYER_PLAN", balance: 100_000 }],
    assumedTaxPoolAccountCount: 0,
    ...over,
  };
}

function input(over: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: assumptions(),
    members: [member("a", 40, [salary(200_000)])],
    milestones: [],
    snapshot: snapshot(),
    projectionYears: 3,
    taxConfig: statedTaxBasis("SINGLE", "TX"),
    ...over,
  };
}

const run = (i: ProjectionInput) => runProjection(i, { currentYear: YEAR }).years;

describe("one earner AT the §402(g) cap", () => {
  it("defers exactly $24,500, deducts it from AGI only, and lands the rest in taxable WITH basis", () => {
    const [y] = run(input());
    // Savings are large enough that the deferred share (100% of the pools) is far above the
    // cap: the deduction IS the cap.
    expect(y.electiveDeferral).toBe(24_500);
    expect(y.taxDeferredAccountBalance).toBeCloseTo(100_000 + 24_500, 6);
    // The overflow is after-tax money: taxable, dollar-for-dollar basis.
    expect(y.taxableAccountBalance).toBeGreaterThan(0);
    expect(y.taxableCostBasis).toBeCloseTo(y.taxableAccountBalance, 6);
    // Conservation: the three pools received exactly the invested share.
    const invested = y.netSavings * 0.6;
    expect(y.taxableAccountBalance + (y.taxDeferredAccountBalance - 100_000)).toBeCloseTo(invested, 6);

    // THE STATUTE. The year's tax is the tax on $200,000 of wages with a $24,500 pre-tax
    // deferral — AGI $175,500, FICA on the full $200,000.
    const withDeferral = computeAnnualTax(
      { ...emptyTaxableIncome(), w2Wages: 200_000, earners: [{ w2Wages: 200_000, selfEmploymentIncome: 0 }], electiveDeferrals: 24_500 },
      "SINGLE",
      "TX",
      YEAR,
    );
    expect(y.totalTax).toBeCloseTo(withDeferral.totalTax, 6);
    expect(withDeferral.agi).toBeCloseTo(175_500, 6);
    const noDeferral = computeAnnualTax(
      { ...emptyTaxableIncome(), w2Wages: 200_000, earners: [{ w2Wages: 200_000, selfEmploymentIncome: 0 }] },
      "SINGLE",
      "TX",
      YEAR,
    );
    // FICA (Social Security + Medicare + Additional Medicare) is NOT reduced.
    expect(y.ficaTax).toBeCloseTo(noDeferral.ficaTax, 6);
    expect(y.ficaTax).toBeCloseTo(withDeferral.ficaTax, 6);
    expect(y.federalTax).toBeLessThan(noDeferral.federalIncomeTax);
  });
});

describe("two earners UNDER the cap, joint account", () => {
  const twoEarners = () =>
    input({
      members: [member("a", 40, [salary(100_000)]), member("b", 38, [salary(50_000)])],
      snapshot: snapshot({
        currentAnnualSpending: 110_000,
        taxableAssets: 60_000,
        taxDeferredAssets: 40_000,
        taxDeferredHoldings: [{ ownerId: null, planKind: "EMPLOYER_PLAN", balance: 40_000 }],
      }),
      taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "TX"),
    });

  it("the deduction is the deferred share of the savings its own tax leaves — to the cent", () => {
    const [y] = run(twoEarners());
    expect(y.electiveDeferral).toBeGreaterThan(0);
    expect(y.electiveDeferral).toBeLessThan(24_500); // under both caps
    // The fixed point: D = (gross − tax(D) − cashNeed) × investedShare × share.
    const requested = y.netSavings * 0.6 * (40_000 / 100_000);
    expect(Math.abs(y.electiveDeferral - requested)).toBeLessThan(0.02);
    // All of it lands pre-tax; nothing overflows.
    expect(y.taxDeferredAccountBalance - 40_000).toBeCloseTo(requested, 6);
    expect(y.taxableAccountBalance - 60_000).toBeCloseTo(y.netSavings * 0.6 * 0.6, 6);
    // And the tax is the statute's on that deduction, FICA per earner untouched.
    const t = computeAnnualTax(
      {
        ...emptyTaxableIncome(),
        w2Wages: 150_000,
        investmentIncome: 0,
        earners: [
          { w2Wages: 100_000, selfEmploymentIncome: 0 },
          { w2Wages: 50_000, selfEmploymentIncome: 0 },
        ],
        electiveDeferrals: y.electiveDeferral,
      },
      "MARRIED_FILING_JOINTLY",
      "TX",
      YEAR,
    );
    expect(y.federalTax).toBeCloseTo(t.federalIncomeTax, 2);
    expect(y.ficaTax).toBeCloseTo(150_000 * 0.0765, 6);
  });
});

describe("the catch-up age", () => {
  it.each([
    [49, 24_500],
    [50, 32_500],
    [61, 35_750],
    [64, 32_500],
  ])("age %i defers up to $%i in 2026", (age, cap) => {
    const [y] = run(input({ members: [member("a", age, [salary(300_000)])] }));
    expect(y.electiveDeferral).toBe(cap);
  });

  it("the catch-up arrives in the year the earner turns 50 — through runProjection", () => {
    const years = runProjection(
      input({ members: [member("a", 49, [salary(300_000)])], projectionYears: 3 }),
      { currentYear: YEAR },
    ).years;
    expect(years.map((y) => [y.year, y.electiveDeferral])).toEqual([
      [2026, 24_500],
      [2027, 32_500],
      [2028, 32_500],
    ]);
  });

  it("the cap indexes at the PLAN's inflation, not the table's default 2.5%", () => {
    const years = runProjection(
      input({
        assumptions: assumptions({ inflationRate: 0.03 }),
        members: [member("a", 40, [salary(400_000)])],
        projectionYears: 6,
      }),
      { currentYear: YEAR },
    ).years;
    const y2030 = years.find((y) => y.year === 2030)!;
    // irsRound(24,500 × 1.03⁴ = 27,575) = 27,500. At 2.5% it would be 27,000.
    expect(y2030.electiveDeferral).toBe(27_500);
  });
});

describe("a retired year defers nothing", () => {
  it("an RMD year's re-saved surplus lands in TAXABLE with basis, never back in the deferred pool", () => {
    const retiree = member("a", 76, [], {
      retirementAge: 65,
      ssBenefitMonthly: 6_000,
      ssClaimingAge: 67,
    });
    const [y] = run(
      input({
        members: [retiree],
        snapshot: snapshot({
          totalAssets: 500_000,
          investmentAssets: 500_000,
          currentAnnualSpending: 20_000,
          taxDeferredAssets: 500_000,
          taxDeferredHoldings: [{ ownerId: "a", planKind: "IRA", balance: 500_000 }],
        }),
      }),
    );
    expect(y.rmdAmount).toBeGreaterThan(0);
    expect(y.netSavings).toBeGreaterThan(0); // a surplus year
    expect(y.electiveDeferral).toBe(0);
    // The deferred pool only goes DOWN, by exactly the RMD.
    expect(y.taxDeferredAccountBalance).toBeCloseTo(500_000 - y.rmdAmount, 6);
    expect(y.taxableAccountBalance).toBeCloseTo(y.netSavings * 0.6, 6);
    expect(y.taxableCostBasis).toBeCloseTo(y.taxableAccountBalance, 6);
  });
});

describe("only GROSS wages are reduced", () => {
  it("a Box 1 source lands the deferral but deducts nothing again", () => {
    const [gross] = run(input());
    const [box1] = run(input({ members: [member("a", 40, [salary(200_000, { wageBasis: "BOX1" })])] }));
    expect(box1.electiveDeferral).toBe(0);
    expect(box1.taxDeferredAccountBalance).toBeCloseTo(100_000 + 24_500, 6); // it still lands
    expect(box1.totalTax).toBeGreaterThan(gross.totalTax);
    const noDeduction = computeAnnualTax(
      { ...emptyTaxableIncome(), w2Wages: 200_000, earners: [{ w2Wages: 200_000, selfEmploymentIncome: 0 }] },
      "SINGLE",
      "TX",
      YEAR,
    );
    expect(box1.totalTax).toBeCloseTo(noDeduction.totalTax, 6);
  });

  it("a GROSS source (paystub / manual / unknown provenance) is reduced", () => {
    const [y] = run(input({ members: [member("a", 40, [salary(200_000, { wageBasis: "GROSS" })])] }));
    expect(y.electiveDeferral).toBe(24_500);
  });
});

describe("attribution by OWNERSHIP and account type", () => {
  it("an owner with no W-2 wages defers nothing — the whole share overflows to taxable", () => {
    const [y] = run(
      input({
        members: [
          member("a", 40, [salary(200_000)]),
          member("b", 40, [{ ...salary(60_000), type: "SELF_EMPLOYMENT", label: "Freelance" }]),
        ],
        snapshot: snapshot({ taxDeferredHoldings: [{ ownerId: "b", planKind: "EMPLOYER_PLAN", balance: 100_000 }] }),
      }),
    );
    expect(y.electiveDeferral).toBe(0);
    expect(y.taxDeferredAccountBalance).toBeCloseTo(100_000, 6);
    expect(y.taxableCostBasis).toBeCloseTo(y.taxableAccountBalance, 6);
  });

  it("an IRA-only owner takes the IRA cap ($7,500), not §402(g)", () => {
    const [y] = run(input({ snapshot: snapshot({ taxDeferredHoldings: [{ ownerId: "a", planKind: "IRA", balance: 100_000 }] }) }));
    expect(y.electiveDeferral).toBe(7_500);
    expect(y.taxDeferredAccountBalance).toBeCloseTo(107_500, 6);
  });
});

describe("the fixed point and the withdrawal gross-up are never live in one year", () => {
  it("a working year that draws (a one-off the income cannot cover) defers nothing", () => {
    const years = runProjection(
      input({
        projectionYears: 3,
        snapshot: snapshot({ taxableAssets: 300_000, investmentAssets: 400_000, totalAssets: 400_000 }),
        milestones: [
          {
            name: "Down payment",
            type: "HOME_PURCHASE",
            triggerYear: 2027,
            triggerAge: null,
            anchor: "YEAR",
            costLines: [
              { kind: "ONE_OFF_COST", label: "Down", amount: 250_000, share: null, startsAtYear: 2027, startsAtMonth: 1, runsForMonths: null },
            ],
          },
        ],
      }),
      { currentYear: YEAR },
    ).years;
    const drawYear = years.find((y) => y.year === 2027)!;
    expect(drawYear.withdrawalByPool.total).toBeGreaterThan(0);
    expect(drawYear.electiveDeferral).toBe(0);
    for (const y of years) {
      if (y.withdrawalByPool.total > 0) expect(y.electiveDeferral).toBe(0);
    }
    // The control: the year before, which saves, does defer.
    expect(years.find((y) => y.year === 2026)!.electiveDeferral).toBeGreaterThan(0);
  });
});

describe("no tax config, no deferral", () => {
  it("without a taxConfig the allocator is the pre-deferral allocator and nothing is deducted", () => {
    const [y] = run(input({ taxConfig: undefined }));
    expect(y.electiveDeferral).toBe(0);
    // Every invested dollar follows the pools the household holds — all deferred.
    expect(y.taxDeferredAccountBalance - 100_000).toBeCloseTo(y.netSavings * 0.6, 6);
    expect(y.taxableAccountBalance).toBe(0);
  });
});
