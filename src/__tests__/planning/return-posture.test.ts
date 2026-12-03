import { describe, it, expect } from "vitest";
import { applyReturnPosture, parseReturnPosture, postureTiltPp, POSTURE_GOVERNED_KEYS, POSTURE_TILT_PP, tiltInMeanStandardErrors, EQUITY_CLASS_KEYS, equityTiltRangePp, classTiltPp, RETURN_POSTURES, SELECTABLE_RETURN_POSTURES, MIN_POSTURE_RETURN, type ReturnPostureKey } from "../../planning/return-posture.js";
import { expandAllocation, ASSET_CLASS_KEYS } from "../../planning/asset-allocation.js";
import {
  DEFAULT_PROJECTION_ASSUMPTIONS,
  defaultProjectionAssumptions,
} from "../../planning/projection-defaults.js";
import { runProjection, type ProjectionInput } from "../../planning/projection-engine.js";
import { RISK_REFERENCE_CLASS } from "../../planning/asset-risk.js";

// ── Fixture: a household that saves, so the return assumption has something to
//    compound. A posture that cannot be SEEN on a curve is the defect. ────────
function inputWithPosture(posture: ReturnPostureKey): ProjectionInput {
  return {
    assumptions: applyReturnPosture(defaultProjectionAssumptions(), posture),
    members: [
      {
        memberId: "m1",
        name: "A",
        currentAge: 40,
        retirementAge: 65,
        currentAnnualSalary: 150_000,
        salaryGrowthRate: 0.03,
        annualBonusEstimate: 0,
        ssBenefitMonthly: 2_000,
        ssClaimingAge: 67,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    milestones: [],
    snapshot: {
      totalAssets: 600_000,
      totalLiabilities: 0,
      investmentAssets: 500_000,
      cashAssets: 0,
      currentAnnualSpending: 90_000,
      currentAnnualIncome: 150_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
      taxableAssets: 300_000,
      taxDeferredAssets: 150_000,
      taxExemptAssets: 50_000,
    },
    projectionYears: 30,
  };
}

describe("return posture — the schema binding", () => {
  it("CUSTOM is not offered as a choice — it is only ever arrived at", () => {
    expect(SELECTABLE_RETURN_POSTURES).not.toContain("CUSTOM");
    expect(SELECTABLE_RETURN_POSTURES.length).toBe(RETURN_POSTURES.length - 1);
  });

  it("the governed key set is every return field, derived not listed", () => {
    const returnKeys = Object.keys(DEFAULT_PROJECTION_ASSUMPTIONS).filter((k) =>
      k.startsWith("return"),
    );
    expect(
      [...POSTURE_GOVERNED_KEYS].sort(),
      "A return assumption has escaped the posture. Fix: nothing — POSTURE_GOVERNED_KEYS is derived; if this fails the derivation has been replaced with a hand-written list, which is how the design spec ended up saying nine when there are eight.",
    ).toEqual(returnKeys.sort());
    expect(POSTURE_GOVERNED_KEYS.length).toBeGreaterThan(0);
  });
});

describe("return posture — what it does to the assumptions", () => {
  it("EXPECTED is the sourced set itself, unchanged", () => {
    const applied = applyReturnPosture(defaultProjectionAssumptions(), "EXPECTED");
    for (const key of POSTURE_GOVERNED_KEYS) {
      expect(applied[key]).toBeCloseTo(
        DEFAULT_PROJECTION_ASSUMPTIONS[key] as number,
        12,
      );
    }
  });

  it("the tilt is 2.0 percentage points — the number, written down", () => {
    expect(
      POSTURE_TILT_PP,
      "POSTURE_TILT_PP moved. If that is intended, change the LITERALS in this file too and say in the module header what the new magnitude is anchored to. Do not point this assertion back at the constant.",
    ).toBe(2.0);
  });

  it("OPTIMISTIC lands on a literal value, end to end", () => {
    // Sourced centre for US large cap is 5.2% (BlackRock CMA Nov 2025). 5.2 + 2.0 = 7.2
    // percentage points.
    const optimistic = applyReturnPosture(defaultProjectionAssumptions(), "OPTIMISTIC");
    expect(optimistic.returnUsLargeCap).toBeCloseTo(0.072, 12);

    const conservative = applyReturnPosture(defaultProjectionAssumptions(), "CONSERVATIVE");
    // 5.2 − 2.0 = 3.2 percentage points.
    expect(conservative.returnUsLargeCap).toBeCloseTo(0.032, 12);
  });

  /** The per-class tilt, as hand-computed literals. */
  const TILT_PP: Readonly<Record<string, number>> = {
    returnUsLargeCap: 2.0,                    // 2.0 × 0.165/0.165 — the reference
    returnUsSmallCap: 0.42 / 0.165,
    returnIntlDeveloped: 0.35 / 0.165,
    returnEmergingMarkets: 0.46 / 0.165,
    returnUsAggregateBonds: 0.11 / 0.165,
    returnRealEstate: 0.36 / 0.165,
    returnListedReits: 0.38 / 0.165,
    returnCash: 0.05 / 0.165,
  };

  it("scales the tilt by each class's own volatility — cash is NOT emerging markets", () => {
    const conservative = applyReturnPosture(defaultProjectionAssumptions(), "CONSERVATIVE");
    const expected = applyReturnPosture(defaultProjectionAssumptions(), "EXPECTED");
    const optimistic = applyReturnPosture(defaultProjectionAssumptions(), "OPTIMISTIC");

    for (const key of POSTURE_GOVERNED_KEYS) {
      const centre = expected[key] as number;
      const tilt = TILT_PP[String(key)] / 100;
      expect(tilt, `${String(key)} has no stated tilt in this test`).toBeGreaterThan(0);
      // Every sourced return stays above its own tilt, so the floor cannot bite here —
      // asserted, so that stops being an assumption.
      expect(centre, `${String(key)} is within its tilt of the floor`).toBeGreaterThan(tilt);

      expect(
        (optimistic[key] as number) - centre,
        `${String(key)} did not move by its volatility-scaled tilt under OPTIMISTIC. Fix: a posture that leaves a field alone is the equityReturns/equityReturn defect with a new spelling.`,
      ).toBeCloseTo(tilt, 12);
      expect(
        centre - (conservative[key] as number),
        `${String(key)} did not move by its volatility-scaled tilt under CONSERVATIVE.`,
      ).toBeCloseTo(tilt, 12);
      expect(
        (optimistic[key] as number) - (conservative[key] as number),
        `${String(key)}: the conservative-to-optimistic spread is not twice its tilt.`,
      ).toBeCloseTo(2 * tilt, 12);
    }
  });

  it("CASH AND EMERGING MARKETS NO LONGER MOVE BY THE SAME AMOUNT", () => {
    // The one assertion that would go red if someone restored the uniform TILT. Everything
    // else above is arithmetic; this is the defect, named.
    const conservative = applyReturnPosture(defaultProjectionAssumptions(), "CONSERVATIVE");
    const centre = defaultProjectionAssumptions();

    const cashMove = centre.returnCash - conservative.returnCash;
    const emMove = centre.returnEmergingMarkets - conservative.returnEmergingMarkets;
    // σ_EM / σ_cash = 0.23 / 0.025 = 9.2 — the tilt ratio IS the σ ratio.
    expect(emMove).toBeGreaterThan(cashMove * 9);

    // And the literal outcome the register quotes: 3.8% cash under a conservative posture is
    // ~3.50%, NOT the 1.8% the uniform tilt produced.
    expect(conservative.returnCash).toBeCloseTo(0.038 - 0.05 / 0.165 / 100, 12);
    expect(conservative.returnCash).toBeGreaterThan(0.034);
    // Bonds: 4.1% → ~3.43%, not 2.1%.
    expect(conservative.returnUsAggregateBonds).toBeCloseTo(0.041 - 0.11 / 0.165 / 100, 12);
    // Emerging markets move by MORE than 2.0pp, not less — the same table saying the same
    // thing in both directions.
    expect(emMove).toBeGreaterThan(0.02);
  });

  it("leaves the reference class at exactly POSTURE_TILT_PP", () => {
    // The class the presets' 5/7/9 equity spread was an equity spread OF is the reference, so
    // the reference figure is preserved exactly and the other seven are derived from it.
    expect(RISK_REFERENCE_CLASS).toBe("returnUsLargeCap");
    expect(classTiltPp(RISK_REFERENCE_CLASS)).toBe(POSTURE_TILT_PP);
    expect(classTiltPp("returnCash")).toBeCloseTo(0.05 / 0.165, 12);
    expect(classTiltPp("returnCash")).toBeLessThan(0.5);
    expect(classTiltPp("returnEmergingMarkets")).toBeGreaterThan(2.7);
  });

  it("CUSTOM returns the stored set UNTOUCHED — the whole point of the state", () => {
    const stored = { ...defaultProjectionAssumptions(), returnUsLargeCap: 0.08 };
    const applied = applyReturnPosture(stored, "CUSTOM");
    expect(
      applied.returnUsLargeCap,
      "CUSTOM overwrote a hand-set return column. Fix: this is the case CUSTOM exists for — under CUSTOM the stored columns stand on their own, or the seeded demo household silently loses its 8.0% equity assumption.",
    ).toBe(0.08);
    expect(applied).toEqual(stored);
  });

  it("a tilt never drives a return negative", () => {
    const nearZero = { ...defaultProjectionAssumptions(), returnCash: 0.001 };
    const applied = applyReturnPosture(nearZero, "CONSERVATIVE");
    for (const key of POSTURE_GOVERNED_KEYS) {
      expect(applied[key] as number).toBeGreaterThanOrEqual(MIN_POSTURE_RETURN);
    }
    expect(MIN_POSTURE_RETURN).toBe(0); // the floor, as a literal
  });

  it("postureTiltPp reports the literal points, signed", () => {
    expect(postureTiltPp("CONSERVATIVE")).toBe(-2.0);
    expect(postureTiltPp("OPTIMISTIC")).toBe(2.0);
  });

  it("postureTiltPp is symmetric around EXPECTED", () => {
    expect(postureTiltPp("CONSERVATIVE")).toBe(-postureTiltPp("OPTIMISTIC"));
    expect(postureTiltPp("EXPECTED")).toBe(0);
    expect(postureTiltPp("CUSTOM")).toBe(0);
  });
});

describe("return posture — it MOVES THE CURVE", () => {
  it("conservative < expected < optimistic ending net worth, on one household", () => {
    const ending = (p: ReturnPostureKey) => {
      const r = runProjection(inputWithPosture(p), { currentYear: 2026 });
      return r.summary.endingNetWorth!;
    };
    const c = ending("CONSERVATIVE");
    const e = ending("EXPECTED");
    const o = ending("OPTIMISTIC");
    expect(
      c,
      "The CONSERVATIVE posture did not lower the ending net worth. Fix: the dial is not reaching the engine — check that buildProjectionInput applies the posture AFTER merging the stored row.",
    ).toBeLessThan(e);
    expect(o).toBeGreaterThan(e);

    expect((o - c) / e).toBeGreaterThan(0.05);
  });
});

describe("parseReturnPosture — an unknown posture is REJECTED, never coerced", () => {
  it.each(RETURN_POSTURES)("accepts %s", (p) => {
    expect(parseReturnPosture(p)).toBe(p);
  });

  it.each([
    ["lowercase", "expected"],
    ["an old UI tier key", "conservative"],
    ["an empty string", ""],
    ["a number", 3],
    ["null", null],
    ["undefined", undefined],
  ])("rejects %s", (_label, raw) => {
    expect(
      parseReturnPosture(raw),
      "An unknown posture was coerced instead of rejected. Fix: return null. Coercing silently answers a question the client asked wrong — which is exactly how equityReturns/equityReturn survived for months.",
    ).toBeNull();
  });
});

describe("the σ-scaled criterion — why 2.0pp is a scenario and 1.0pp would be a dial in name only", () => {
  it("expresses the tilt in standard errors of a T-year annualised mean at σ_ref — hand-computed literals", () => {
    // 16.5 / √10 = 5.2178pp; 2.0 / 5.2178 = 0.38330 16.5 / √30 = 3.0125pp; 2.0 / 3.0125 =
    // 0.66391
    expect(tiltInMeanStandardErrors(10)).toBeCloseTo(0.38330, 4);
    expect(tiltInMeanStandardErrors(30)).toBeCloseTo(0.66391, 4);
    // The literal arithmetic, so the helper cannot quietly change definition.
    expect(tiltInMeanStandardErrors(10)).toBeCloseTo(2.0 / (16.5 / Math.sqrt(10)), 12);

    expect(tiltInMeanStandardErrors(10) / 2).toBeCloseTo(0.1917, 3);
    expect(tiltInMeanStandardErrors(30) / 2).toBeCloseTo(0.3320, 3);
    expect(() => tiltInMeanStandardErrors(0)).toThrow();
  });

  it("EQUITY_CLASS_KEYS is exactly the set expandAllocation fans the equities bucket into", () => {
    const w = expandAllocation({ equities: 1, fixedIncome: 0, realEstate: 0, cash: 0, other: 0 });
    const fannedOut = ASSET_CLASS_KEYS.filter((k) => w[k] > 0).sort();
    expect([...EQUITY_CLASS_KEYS].sort()).toEqual(fannedOut);
    expect(EQUITY_CLASS_KEYS).toHaveLength(4);
  });

  it("the equity tilt RANGE is 2.0 (US large cap) to 2.79 (emerging markets) — the reference class is the SMALLEST equity move", () => {
    const { min, max } = equityTiltRangePp();
    expect(min).toBe(2.0);
    expect(max).toBeCloseTo(0.46 / 0.165, 12);
  });
});
