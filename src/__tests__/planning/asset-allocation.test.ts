import { describe, it, expect } from "vitest";
import {
  ASSET_CLASS_KEYS,
  ASSUMED_ASSET_ALLOCATION,
  EQUITY_SUB_WEIGHTS,
  REAL_ESTATE_SUB_WEIGHTS,
  OTHER_BLEND_WEIGHTS,
  computeBlendedReturn,
  computeDividendYield,
  equityBlendedReturn,
  expandAllocation,
  INCOME_SHARE_OF_RETURN,
} from "../../planning/asset-allocation.js";
import * as projectionEngine from "../../planning/projection-engine.js";
import * as monteCarloEngine from "../../planning/monte-carlo-engine.js";
import { runProjection, type ProjectionInput, type ProjectionAssumptions, type ProjectionSnapshot } from "../../planning/projection-engine.js";
import { resolveProjectionCompleteness } from "../../planning/projection-completeness.js";
import { ASSUMPTION_REGISTER } from "../../planning/assumption-register.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

/**
 * Four DIFFERENT returns, one per equity class, chosen so every sub-weight contributes a
 * distinguishable amount. With a flat rate the weights are unobservable — which is how they
 * stayed unguarded.
 */
const DISTINCT: ProjectionAssumptions = {
  inflationRate: 0,
  ssBenefitReduction: 0,
  returnUsLargeCap: 0.1,
  returnUsSmallCap: 0.2,
  returnIntlDeveloped: 0.3,
  returnEmergingMarkets: 0.4,
  returnUsAggregateBonds: 0.03,
  returnRealEstate: 0.06,
  returnCash: 0.01,
  returnListedReits: 0.08,
  retirementSpendingPct: 1,
  spendingGrowthRate: 0,
  savingsToInvestmentsPct: 0.6,
};

const only = (bucket: keyof typeof ASSUMED_ASSET_ALLOCATION) => ({
  equities: 0,
  fixedIncome: 0,
  realEstate: 0,
  cash: 0,
  other: 0,
  [bucket]: 1,
});

describe("the weights, pinned one by one", () => {
  it("holds the four equity sub-weights at their stated values", () => {
    // Each one separately. `EQUITY_SUB_WEIGHTS` is a `stated` assumption in the register with
    // a written source; changing any of these four is a change to the growth model of every
    // household in the product and must be a deliberate edit to this line.
    expect(EQUITY_SUB_WEIGHTS.usLargeCap).toBe(0.5);
    expect(EQUITY_SUB_WEIGHTS.usSmallCap).toBe(0.1);
    expect(EQUITY_SUB_WEIGHTS.intlDeveloped).toBe(0.25);
    expect(EQUITY_SUB_WEIGHTS.emergingMarkets).toBe(0.15);
  });

  it("holds the real-estate and unclassified splits at their stated values", () => {
    expect(REAL_ESTATE_SUB_WEIGHTS.direct).toBe(0.5);
    expect(REAL_ESTATE_SUB_WEIGHTS.listedReits).toBe(0.5);
    expect(OTHER_BLEND_WEIGHTS.equities).toBe(0.5);
    expect(OTHER_BLEND_WEIGHTS.fixedIncome).toBe(0.5);
  });

  it("keeps every split at exactly 1 — necessary, and nowhere near sufficient", () => {
    const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
    expect(sum(EQUITY_SUB_WEIGHTS)).toBeCloseTo(1, 12);
    expect(sum(REAL_ESTATE_SUB_WEIGHTS)).toBeCloseTo(1, 12);
    expect(sum(OTHER_BLEND_WEIGHTS)).toBeCloseTo(1, 12);
    expect(sum(ASSUMED_ASSET_ALLOCATION)).toBeCloseTo(1, 12);
  });

  it("holds the stand-in allocation at the 60/40 benchmark", () => {
    expect(ASSUMED_ASSET_ALLOCATION).toEqual({
      equities: 0.6,
      fixedIncome: 0.4,
      realEstate: 0,
      cash: 0,
      other: 0,
    });
  });
});

describe("computeBlendedReturn", () => {
  it("blends the four equity classes at their own weights", () => {
    // 0.10×0.50 + 0.20×0.10 + 0.30×0.25 + 0.40×0.15 = 0.050 + 0.020 + 0.075 + 0.060 = 0.205
    // Any redistribution totalling 1.0 moves this: 25/25/25/25 gives 0.250.
    expect(equityBlendedReturn(DISTINCT)).toBeCloseTo(0.205, 12);
    expect(computeBlendedReturn(DISTINCT, only("equities"))).toBeCloseTo(0.205, 12);
  });

  it("prices fixed income and cash at their own assumptions, undiluted", () => {
    expect(computeBlendedReturn(DISTINCT, only("fixedIncome"))).toBeCloseTo(0.03, 12);
    expect(computeBlendedReturn(DISTINCT, only("cash"))).toBeCloseTo(0.01, 12);
  });

  it("splits real estate between direct property and listed REITs", () => {
    // 0.06×0.5 + 0.08×0.5 = 0.07
    expect(computeBlendedReturn(DISTINCT, only("realEstate"))).toBeCloseTo(0.07, 12);
  });

  it("prices the unclassified bucket at half equity, half bonds", () => {
    // 0.205×0.5 + 0.03×0.5 = 0.1175
    expect(computeBlendedReturn(DISTINCT, only("other"))).toBeCloseTo(0.1175, 12);
  });

  it("weights the five buckets against each other", () => {
    // 0.6×0.205 + 0.4×0.03 = 0.123 + 0.012 = 0.135
    expect(computeBlendedReturn(DISTINCT, ASSUMED_ASSET_ALLOCATION)).toBeCloseTo(0.135, 12);
  });

  it("gives the retiree's real mix a materially lower rate than the 60/40 stand-in", () => {
    // The measured case, as arithmetic. `retired` holds 29.8/59.9/10.3, and the model handed
    // her 60/40. This is why her success rate halved.
    const hers = { equities: 0.298, fixedIncome: 0.599, realEstate: 0, cash: 0.103, other: 0 };
    expect(computeBlendedReturn(DISTINCT, hers)).toBeLessThan(
      computeBlendedReturn(DISTINCT, ASSUMED_ASSET_ALLOCATION),
    );
  });
});

describe("there is exactly ONE growth model", () => {
  it("is not re-exported by the projection engine", () => {
    expect("computeBlendedReturn" in projectionEngine).toBe(false);
  });

  it("is not re-exported by the Monte Carlo engine", () => {
    expect("computeBlendedReturn" in monteCarloEngine).toBe(false);
  });

  it("blends the return over the SAME expansion the volatility blend prices", () => {
    // The structural version of the grep above.
    const messy = { equities: 0.35, fixedIncome: 0.25, realEstate: 0.2, cash: 0.1, other: 0.1 };
    const w = expandAllocation(messy);
    let byHand = 0;
    for (const k of ASSET_CLASS_KEYS) byHand += w[k] * (DISTINCT[k] as number);
    expect(computeBlendedReturn(DISTINCT, messy)).toBeCloseTo(byHand, 15);

    // And the expansion conserves the total: nothing is created or lost between five buckets
    // and eight classes.
    const sum = ASSET_CLASS_KEYS.reduce((a, k) => a + w[k], 0);
    expect(sum).toBeCloseTo(1, 12);
  });

  it("is the model the year loop actually compounds with", () => {
    // Binds the engine to the authority: year 0's investment growth on a pure stock-and-bond
    // snapshot with no cash flow is the blended rate, exactly.
    const snapshot: ProjectionSnapshot = {
      totalAssets: 1_000_000,
      totalLiabilities: 0,
      investmentAssets: 1_000_000,
      cashAssets: 0,
      currentAnnualSpending: 50_000,
      currentAnnualIncome: 50_000,
      assetAllocation: ASSUMED_ASSET_ALLOCATION,
      assetAllocationBasis: "HOLDINGS",
    };
    const input: ProjectionInput = {
      assumptions: DISTINCT,
      members: [
        {
          memberId: "m1",
          name: "P",
          currentAge: 40,
          retirementAge: 95,
          currentAnnualSalary: 0,
          salaryGrowthRate: 0,
          annualBonusEstimate: 0,
          ssBenefitMonthly: 0,
          ssClaimingAge: 70,
          salaryByYear: {},
          incomeSources: [],
        },
      ],
      milestones: [],
      snapshot,
      projectionYears: 1,
    };
    const y0 = runProjection(input).years[0];
    expect(y0.investmentGrowth).toBeCloseTo(
      1_000_000 * computeBlendedReturn(DISTINCT, ASSUMED_ASSET_ALLOCATION),
      6,
    );
  });
});

describe("the basis travels with the number", () => {
  const base: ProjectionInput = {
    assumptions: DISTINCT,
    members: [
      {
        memberId: "m1",
        name: "P",
        currentAge: 40,
        retirementAge: 65,
        currentAnnualSalary: 100_000,
        salaryGrowthRate: 0,
        annualBonusEstimate: 0,
        ssBenefitMonthly: 2_000,
        ssClaimingAge: 67,
        salaryByYear: {},
        incomeSources: [
          { label: "Salary", type: "W2_SALARY", annualAmount: 100_000, growthRate: 0, annualBonus: 0, startYear: null, endYear: null, amountByYear: {}, stopsAtRetirement: true },
        ],
      },
    ],
    milestones: [],
    snapshot: {
      totalAssets: 500_000,
      totalLiabilities: 0,
      investmentAssets: 500_000,
      cashAssets: 0,
      currentAnnualSpending: 60_000,
      currentAnnualIncome: 100_000,
      assetAllocation: ASSUMED_ASSET_ALLOCATION,
      assumedTaxPoolAccountCount: 0,
    },
    projectionYears: 5,
    taxConfig: statedTaxBasis("SINGLE", "CA"),
  };

  const withBasis = (b: ProjectionSnapshot["assetAllocationBasis"]): ProjectionInput => ({
    ...base,
    snapshot: { ...base.snapshot, assetAllocationBasis: b },
  });

  it("reports holdings_detail MISSING when the allocation is our stand-in", () => {
    // The end of the silent substitution.
    expect(
      resolveProjectionCompleteness(withBasis("ASSUMED")).missingImproving,
    ).toContain("holdings_detail");
  });

  it("does not report it when the allocation came from the household's holdings", () => {
    expect(
      resolveProjectionCompleteness(withBasis("HOLDINGS")).missingImproving,
    ).not.toContain("holdings_detail");
  });

  it("says nothing at all when the caller did not report a basis", () => {
    // Absent is "we did not look" — genuinely different from "we looked and they told us
    // nothing", and never bucketed as either.
    expect(
      resolveProjectionCompleteness(withBasis(undefined)).missingImproving,
    ).not.toContain("holdings_detail");
  });

  it("does not let the basis touch a single number in the projection", () => {
    // Provenance, not an input. A field that changed the arithmetic would make "we are
    // assuming" and "here is the result" the same lever — the same rule
    // `assumedTaxPoolAccountCount` is held to.
    const assumed = runProjection(withBasis("ASSUMED"));
    const derived = runProjection(withBasis("HOLDINGS"));
    expect(assumed.years).toEqual(derived.years);
    expect(assumed.summary).toEqual(derived.summary);
  });
});

describe("the dividend yield is DERIVED, and it points the right way", () => {
  const SOURCED: ProjectionAssumptions = {
    ...DISTINCT,
    returnUsLargeCap: 0.052,
    returnUsSmallCap: 0.045,
    returnIntlDeveloped: 0.071,
    returnEmergingMarkets: 0.059,
    returnUsAggregateBonds: 0.041,
    returnRealEstate: 0.058,
    returnCash: 0.038,
    returnListedReits: 0.062,
  };
  const RETIRED = { equities: 0.298, fixedIncome: 0.599, realEstate: 0, cash: 0.103, other: 0 };
  const DEMO = { equities: 0.812, fixedIncome: 0.126, realEstate: 0, cash: 0.063, other: 0 };

  it("pins each income share to its own literal", () => {
    // Each separately, like the equity sub-weights: a redistribution that leaves the blend
    // near 2% would otherwise be invisible.
    expect(INCOME_SHARE_OF_RETURN.returnUsLargeCap).toBe(0.25);
    expect(INCOME_SHARE_OF_RETURN.returnUsSmallCap).toBe(0.25);
    expect(INCOME_SHARE_OF_RETURN.returnIntlDeveloped).toBe(0.45);
    expect(INCOME_SHARE_OF_RETURN.returnEmergingMarkets).toBe(0.45);
    expect(INCOME_SHARE_OF_RETURN.returnUsAggregateBonds).toBe(1.0);
    expect(INCOME_SHARE_OF_RETURN.returnRealEstate).toBe(0.6);
    expect(INCOME_SHARE_OF_RETURN.returnListedReits).toBe(0.9);
    expect(INCOME_SHARE_OF_RETURN.returnCash).toBe(1.0);
  });

  it("gives the bond-heavy retiree a HIGHER yield than the equity-heavy accumulator", () => {
    // The flat 2% had these the same, which is the whole defect. Not "different" — the
    // ORDERING, and by a margin no rounding can produce.
    const retiree = computeDividendYield(SOURCED, RETIRED);
    const accumulator = computeDividendYield(SOURCED, DEMO);
    expect(retiree).toBeGreaterThan(accumulator * 1.3);
  });

  it("lands on hand-computed figures for both households", () => {
    // Equity income per unit of equity, at the 50/10/25/15 sub-weights:
    //   0.052×0.50×0.25 = 0.00650    0.045×0.10×0.25 = 0.001125
    //   0.071×0.25×0.45 = 0.0079875  0.059×0.15×0.45 = 0.0039825
    //   = 0.019595
    // retired : 0.019595×0.298 + 0.041×0.599 + 0.038×0.103
    //          = 0.00583931 + 0.024559 + 0.003914 = 0.03431231
    // dual-earner    : 0.019595×0.812 + 0.041×0.126 + 0.038×0.063
    //          = 0.01591114 + 0.005166 + 0.002394 = 0.02347114
    expect(computeDividendYield(SOURCED, RETIRED)).toBeCloseTo(0.03431231, 10);
    expect(computeDividendYield(SOURCED, DEMO)).toBeCloseTo(0.02347114, 10);
  });

  it("prices a pure cash or pure bond portfolio at its whole expected return", () => {
    // Structural, and close to definitional: the entire expected return of a deposit or a
    // coupon instrument IS income.
    expect(computeDividendYield(SOURCED, only("cash"))).toBeCloseTo(0.038, 12);
    expect(computeDividendYield(SOURCED, only("fixedIncome"))).toBeCloseTo(0.041, 12);
  });

  it("moves with the return posture, because it is built on the same returns", () => {
    // The reason it is a share and not a yield table. A literal yield would stay put while the
    // household's growth rate moved, so one household's dividend estimate could disagree with
    // its own projection.
    const halved: ProjectionAssumptions = { ...SOURCED, returnUsAggregateBonds: 0.0205 };
    expect(computeDividendYield(halved, RETIRED)).toBeLessThan(
      computeDividendYield(SOURCED, RETIRED),
    );
  });
});

describe("the register stays honest about all of this", () => {
  it("declares the equity sub-split as a stated assumption, with its numbers", () => {
    const entry = ASSUMPTION_REGISTER.find((e) => e.id === "equity_sub_allocation");
    expect(entry).toBeDefined();
    expect(entry!.class).toBe("stated");
    // The register's human-readable default must name the same four numbers the code uses.
    for (const pct of [
      EQUITY_SUB_WEIGHTS.usLargeCap * 100,
      EQUITY_SUB_WEIGHTS.usSmallCap * 100,
      EQUITY_SUB_WEIGHTS.intlDeveloped * 100,
      EQUITY_SUB_WEIGHTS.emergingMarkets * 100,
    ]) {
      expect(entry!.currentDefault).toContain(`${pct}%`);
    }
  });
});
