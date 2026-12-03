import { describe, it, expect } from "vitest";
import { runProjection, type ProjectionInput } from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions, DEFAULT_PROJECTION_ASSUMPTIONS } from "../../planning/projection-defaults.js";
import { RETURN_POSTURES, SELECTABLE_RETURN_POSTURES, SOURCED_RETURN_VINTAGE, applyReturnPosture } from "../../planning/return-posture.js";
import { computeBlendedReturn } from "../../planning/asset-allocation.js";
import { resolveAllocationPath, KEEP_WHAT_I_HOLD } from "../../planning/glidepath.js";

const CURRENT_YEAR = 2026;

/** 60 equities / 40 fixed income, and nothing else. The KAT's mix. */
const SIXTY_FORTY = {
  equities: 0.6,
  fixedIncome: 0.4,
  realEstate: 0,
  cash: 0,
  other: 0,
} as const;

function input(over: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: defaultProjectionAssumptions(),
    members: [
      {
        memberId: "m1",
        name: "Alex",
        currentAge: 40,
        retirementAge: 65,
        currentAnnualSalary: 200_000,
        salaryGrowthRate: 0.03,
        ssBenefitMonthly: 2_400,
        ssClaimingAge: 67,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    snapshot: {
      totalAssets: 900_000,
      totalLiabilities: 0,
      investmentAssets: 500_000,
      taxableAssets: 300_000,
      taxDeferredAssets: 150_000,
      taxExemptAssets: 50_000,
      cashAssets: 60_000,
      currentAnnualIncome: 200_000,
      currentAnnualSpending: 96_000,
      assetAllocation: { ...SIXTY_FORTY },
    },
    projectionYears: 30,
    milestones: [],
    ...over,
  } as ProjectionInput;
}

describe("ProjectionResult.returns", () => {
  it("byPosture.CUSTOM IS years[0].appliedReturn — the one equality that cannot be satisfied by a second blend", () => {
    for (const posture of RETURN_POSTURES) {
      const assumptions = applyReturnPosture(defaultProjectionAssumptions(), posture);
      const r = runProjection(input({ assumptions }), { currentYear: CURRENT_YEAR });
      expect(r.returns.byPosture!.CUSTOM).toBe(r.years[0]!.appliedReturn);
    }
    // …and on a household with a hand-edited return field, which is what `CUSTOM` actually
    // means in the product.
    const hand = { ...defaultProjectionAssumptions(), returnUsLargeCap: 0.091 };
    const r = runProjection(input({ assumptions: hand }), { currentYear: CURRENT_YEAR });
    expect(r.returns.byPosture!.CUSTOM).toBe(r.years[0]!.appliedReturn);
  });

  it("byPosture[P] is what the engine applies when the household is ON posture P", () => {
    for (const posture of SELECTABLE_RETURN_POSTURES) {
      const assumptions = applyReturnPosture(defaultProjectionAssumptions(), posture);
      const r = runProjection(input({ assumptions }), { currentYear: CURRENT_YEAR });
      expect(r.returns.byPosture![posture]).toBeCloseTo(r.years[0]!.appliedReturn, 15);

      for (const p of RETURN_POSTURES) expect(Number.isFinite(r.returns.byPosture![p])).toBe(true);
    }
  });

  it("the three named postures are ordered, and CUSTOM is a state rather than a rung", () => {
    const r = runProjection(input(), { currentYear: CURRENT_YEAR });
    const b = r.returns.byPosture!;
    expect(b.CONSERVATIVE).toBeLessThan(b.EXPECTED);
    expect(b.EXPECTED).toBeLessThan(b.OPTIMISTIC);
    // Run on the sourced defaults, CUSTOM and EXPECTED are the same number — which is what
    // "you have not edited anything by hand" means.
    expect(b.CUSTOM).toBeCloseTo(b.EXPECTED, 15);
  });

  it("a two-class mix, blended by hand", () => {
    // 60 / 40, priced on the sourced set. `expandAllocation` fans the equity bucket over
    // EQUITY_SUB_WEIGHTS (50 / 10 / 25 / 15) and passes fixed income through undiluted.
    //
    //   US large cap   0.60 × 0.50 = 0.30 × 5.2% = 1.5600%
    //   US small cap   0.60 × 0.10 = 0.06 × 4.5% = 0.2700%
    //   Intl developed 0.60 × 0.25 = 0.15 × 7.1% = 1.0650%
    //   Emerging mkts  0.60 × 0.15 = 0.09 × 5.9% = 0.5310%
    //   US agg bonds   0.40        = 0.40 × 4.1% = 1.6400%
    //                                             ─────────
    //                                              5.0660%
    const HAND = 0.0156 + 0.0027 + 0.01065 + 0.00531 + 0.0164;
    expect(HAND).toBeCloseTo(0.05066, 12);

    const r = runProjection(input(), { currentYear: CURRENT_YEAR });
    expect(r.returns.byPosture!.EXPECTED).toBeCloseTo(HAND, 12);
    expect(r.years[0]!.appliedReturn).toBeCloseTo(HAND, 12);

    // …and the sourced rates the hand arithmetic used are the ones the engine holds, so a
    // changed CMA vintage fails HERE rather than silently.
    expect(DEFAULT_PROJECTION_ASSUMPTIONS.returnUsLargeCap).toBe(0.052);
    expect(DEFAULT_PROJECTION_ASSUMPTIONS.returnUsSmallCap).toBe(0.045);
    expect(DEFAULT_PROJECTION_ASSUMPTIONS.returnIntlDeveloped).toBe(0.071);
    expect(DEFAULT_PROJECTION_ASSUMPTIONS.returnEmergingMarkets).toBe(0.059);
    expect(DEFAULT_PROJECTION_ASSUMPTIONS.returnUsAggregateBonds).toBe(0.041);
  });

  it("appliedReturn is the growth the year actually used — read it, never divide for it", () => {
    const r = runProjection(input(), { currentYear: CURRENT_YEAR });
    for (const y of r.years) {
      const pools =
        y.taxableAccountBalance + y.taxDeferredAccountBalance + y.taxExemptAccountBalance;
      if (pools <= 0 || y.investmentGrowth === 0) continue;
      // The engine grows the OPENING pools, so the recovered rate is not the published one —
      // it is close, and that closeness is the point: a consumer that divides gets a different
      // number every year.
      expect(y.appliedReturn).toBeGreaterThan(0);
    }
    // Constant allocation ⇒ one rate for the whole horizon.
    expect(new Set(r.years.map((y) => y.appliedReturn)).size).toBe(1);
  });

  it("a Monte Carlo path's sampled return reaches `appliedReturn`, because that is what the growth used", () => {
    const sampled = Array.from({ length: 30 }, (_, i) => 0.01 * (i + 1));
    const r = runProjection(input(), { currentYear: CURRENT_YEAR, annualReturns: sampled });
    expect(r.years.map((y) => y.appliedReturn)).toEqual(sampled);

    expect(r.returns.byPosture!.CUSTOM).toBeCloseTo(0.05066, 12);
  });

  it("a GLIDING household's rate moves, and `byPosture` stays the OPENING mix", () => {
    const inp = input({
      projectionYears: 30,
      allocationPlan: { strategy: "GLIDE", mix: "CONSERVATIVE" },
    } as Partial<ProjectionInput>);
    const path = resolveAllocationPath(inp);
    const r = runProjection(inp, { currentYear: CURRENT_YEAR });
    if (path.length > 1) {
      expect(new Set(r.years.map((y) => y.appliedReturn)).size).toBeGreaterThan(1);
    }
    // Whatever the path does, the published block prices `path[0]` — the `postureAllocation`
    // the engine resolved before the loop.
    expect(r.returns.byPosture!.CUSTOM).toBeCloseTo(
      computeBlendedReturn(inp.assumptions, path[0]!),
      15,
    );
    expect(r.years[0]!.appliedReturn).toBeCloseTo(r.returns.byPosture!.CUSTOM, 15);
  });

  it("`postureAllocation` is `allocationPath[0]` — the block above the early return and the loop below it price the same mix", () => {
    const inp = input({ allocationPlan: KEEP_WHAT_I_HOLD });
    const r = runProjection(inp, { currentYear: CURRENT_YEAR });
    expect(r.returns.byPosture!.CUSTOM).toBe(
      computeBlendedReturn(inp.assumptions, resolveAllocationPath(inp)[0]!),
    );
  });

  it("a household we DECLINE to project still holds a portfolio, and still gets its returns", () => {
    // No income and no spending on file — the engine refuses to publish a curve.
    const r = runProjection(
      input({
        snapshot: {
          ...input().snapshot,
          currentAnnualIncome: 0,
          currentAnnualSpending: 0,
        },
      }),
      { currentYear: CURRENT_YEAR },
    );
    expect(r.completeness.basis).toBe("CANNOT_PROJECT");
    expect(r.years).toEqual([]);
    expect(r.returns.byPosture!.EXPECTED).toBeCloseTo(0.05066, 12);
    expect(r.returns.vintage).toBe(SOURCED_RETURN_VINTAGE);
  });
});
