import { describe, it, expect } from "vitest";
import {
  ASSET_CORRELATIONS,
  ASSET_VOLATILITY,
  RISK_REFERENCE_CLASS,
  RISK_REFERENCE_VOLATILITY,
  computeBlendedVolatility,
  correlation,
  covariance,
} from "../../planning/asset-risk.js";
import {
  ASSET_CLASS_KEYS,
  ASSUMED_ASSET_ALLOCATION,
  expandAllocation,
  type AssetClassKey,
} from "../../planning/asset-allocation.js";
import type { AssetAllocation } from "../../types/asset-allocation.js";
import { ASSUMPTION_REGISTER } from "../../planning/assumption-register.js";

const RETIRED_MIX: AssetAllocation = {
  equities: 0.298,
  fixedIncome: 0.599,
  realEstate: 0,
  cash: 0.103,
  other: 0,
};

const DEMO_MIX: AssetAllocation = {
  equities: 0.812,
  fixedIncome: 0.126,
  realEstate: 0,
  cash: 0.063,
  other: 0,
};

const only = (bucket: keyof AssetAllocation): AssetAllocation => ({
  equities: 0,
  fixedIncome: 0,
  realEstate: 0,
  cash: 0,
  other: 0,
  [bucket]: 1,
});

/** The OLD formula, kept here for one purpose: to prove the new one is not it. */
function uncorrelatedVolatility(allocation: AssetAllocation): number {
  const w = expandAllocation(allocation);
  let v = 0;
  for (const k of ASSET_CLASS_KEYS) v += (w[k] * ASSET_VOLATILITY[k]) ** 2;
  return Math.sqrt(v);
}

// ── The numbers themselves ───────────────────────────────────────────────────

describe("σ against hand-computed literals", () => {
  it("puts the 60/40 stand-in at 10.7628% — computed by hand, term by term", () => {
    // The whole arithmetic, so this literal is checkable without running code.
    //
    // 60/40 expands (equity sub-weights 50/10/25/15) to:
    //   large 0.300  small 0.060  intl 0.150  em 0.090  bonds 0.400
    // wᵢσᵢ:
    //   large 0.300×0.165 = 0.04950     small 0.060×0.210 = 0.01260
    //   intl  0.150×0.175 = 0.02625     em    0.090×0.230 = 0.02070
    //   bonds 0.400×0.055 = 0.02200
    //
    // Σ (wᵢσᵢ)²  — this is the ENTIRE old formula:
    //   0.00245025 + 0.00015876 + 0.00068906250 + 0.00042849 + 0.000484
    //   = 0.00421056250                    → σ_old = 0.0648888…
    //
    // 2·wᵢσᵢ·wⱼσⱼ·ρᵢⱼ, the ten cross terms the old formula dropped:
    //   L·S ρ0.90  2×0.04950×0.01260×0.90 = 0.00112266
    //   L·I ρ0.85  2×0.04950×0.02625×0.85 = 0.002208938
    //   L·E ρ0.75  2×0.04950×0.02070×0.75 = 0.001536975
    //   L·B ρ0.15  2×0.04950×0.02200×0.15 = 0.0003267
    //   S·I ρ0.75  2×0.01260×0.02625×0.75 = 0.000496125
    //   S·E ρ0.70  2×0.01260×0.02070×0.70 = 0.000365148
    //   S·B ρ0.15  2×0.01260×0.02200×0.15 = 0.00008316
    //   I·E ρ0.85  2×0.02625×0.02070×0.85 = 0.0009237375
    //   I·B ρ0.15  2×0.02625×0.02200×0.15 = 0.00017325
    //   E·B ρ0.15  2×0.02070×0.02200×0.15 = 0.00013662
    //   Σ cross = 0.0073733135
    //
    // σ² = 0.00421056250 + 0.0073733135 = 0.0115838760 σ = 0.10762841399927809
    expect(computeBlendedVolatility(ASSUMED_ASSET_ALLOCATION)).toBeCloseTo(
      0.10762841399927809,
      12,
    );
  });

  it("puts the retiree's own 29.8/59.9/10.3 at 6.5106% — computed by hand", () => {
    // Expands to: large 0.1490  small 0.0298  intl 0.0745  em 0.0447
    //             bonds 0.5990  cash 0.1030
    // wᵢσᵢ: 0.024585 · 0.006258 · 0.0130375 · 0.010281 · 0.032945 · 0.002575
    //                                                          (cash: 0.103×0.025)
    //
    // Σ (wᵢσᵢ)² = 0.00201126380625  (σ_old = 0.0448471…)
    // Σ cross   = 0.00222749627895, of which the equity block is 0.00155 and the
    //             cash·bonds pair (ρ0.30) is 0.000050900025 — well below the
    //             equity block, which is why cash's ρ values are second-order
    //             and are stated anyway.
    // σ² = 0.0042387600852
    // σ  = 0.06510576076815323
    expect(computeBlendedVolatility(RETIRED_MIX)).toBeCloseTo(0.06510576076815323, 12);
  });

  it("puts the bond-heavy retiree MATERIALLY below the equity-heavy accumulator", () => {
    // The ordering is the point, not either number. A σ that did not fall as a household
    // de-risks is not a risk model, and `dual-earner` vs `retired` is the widest real spread
    // in the seeded set: 81.2% equity against 29.8%.
    const retiree = computeBlendedVolatility(RETIRED_MIX);
    const accumulator = computeBlendedVolatility(DEMO_MIX);
    expect(retiree).toBeLessThan(accumulator * 0.6);

    expect(accumulator).toBeCloseTo(0.13919492481, 9);
  });

  it("prices the classifier's could-not-tell bucket at half equity, half bonds", () => {
    expect(computeBlendedVolatility(only("other"))).toBeCloseTo(0.09335096745615441, 12);
    expect(computeBlendedVolatility(only("realEstate"))).toBeCloseTo(0.16548413821270001, 12);
  });

  it("prices a single-class allocation at exactly that class's own σ", () => {
    // No cross terms exist when only one class is held, so these are the ONLY three figures
    // the correlation matrix cannot influence. They pin the volatility table itself against
    // the blend that consumes it.
    expect(computeBlendedVolatility(only("fixedIncome"))).toBeCloseTo(0.055, 12);
    expect(computeBlendedVolatility(only("cash"))).toBeCloseTo(0.025, 12);
    expect(computeBlendedVolatility({ ...only("equities"), equities: 0 })).toBe(0);
  });

  it("holds every class volatility at its stated value", () => {
    // Each one separately, like the equity sub-weights.
    expect(ASSET_VOLATILITY.returnUsLargeCap).toBe(0.165);
    expect(ASSET_VOLATILITY.returnUsSmallCap).toBe(0.21);
    expect(ASSET_VOLATILITY.returnIntlDeveloped).toBe(0.175);
    expect(ASSET_VOLATILITY.returnEmergingMarkets).toBe(0.23);
    expect(ASSET_VOLATILITY.returnUsAggregateBonds).toBe(0.055);
    expect(ASSET_VOLATILITY.returnRealEstate).toBe(0.18);
    expect(ASSET_VOLATILITY.returnListedReits).toBe(0.19);
    // 2.5%, NOT 0.8%. 0.8% is the CMA short-horizon cash σ; this sampler needs the σ of ANNUAL
    // cash returns, 2.1–3.5% across the Damodaran windows.
    expect(ASSET_VOLATILITY.returnCash).toBe(0.025);
    expect(RISK_REFERENCE_CLASS).toBe("returnUsLargeCap");
    expect(RISK_REFERENCE_VOLATILITY).toBe(0.165);
  });
});

// ── The cross terms exist at all, and survive being stressed ─────────────────

describe("the cross terms, and how much they matter", () => {
  it("is NOT the uncorrelated formula — 1.66× on the 60/40", () => {
    // The single assertion that would go red if someone "simplified" the quadratic form back
    // to a sum of squares. Ratios, not absolutes, so it survives a deliberate change to the
    // volatility table.
    const old = uncorrelatedVolatility(ASSUMED_ASSET_ALLOCATION);
    expect(old).toBeCloseTo(0.06488884689, 9); // the incumbent figure, pinned
    expect(computeBlendedVolatility(ASSUMED_ASSET_ALLOCATION) / old).toBeGreaterThan(1.5);
  });

  it("understated every real household's σ, not just the benchmark", () => {
    for (const mix of [ASSUMED_ASSET_ALLOCATION, RETIRED_MIX, DEMO_MIX]) {
      expect(computeBlendedVolatility(mix)).toBeGreaterThan(uncorrelatedVolatility(mix) * 1.4);
    }
  });

  it("survives scaling every off-diagonal by ±25%", () => {
    const scaled = (allocation: AssetAllocation, factor: number): number => {
      const w = expandAllocation(allocation);
      let v = 0;
      for (const a of ASSET_CLASS_KEYS) {
        for (const b of ASSET_CLASS_KEYS) {
          const rho = a === b ? 1 : Math.min(1, correlation(a, b) * factor);
          v += w[a] * w[b] * ASSET_VOLATILITY[a] * ASSET_VOLATILITY[b] * rho;
        }
      }
      return Math.sqrt(Math.max(0, v));
    };

    for (const mix of [ASSUMED_ASSET_ALLOCATION, RETIRED_MIX, DEMO_MIX]) {
      const floorCase = scaled(mix, 0.75);
      const ceilCase = scaled(mix, 1.25);
      expect(floorCase).toBeGreaterThan(uncorrelatedVolatility(mix) * 1.3);
      expect(ceilCase).toBeGreaterThan(floorCase);
    }
    expect(scaled(ASSUMED_ASSET_ALLOCATION, 0.75)).toBeCloseTo(0.09869421, 6);
    expect(scaled(ASSUMED_ASSET_ALLOCATION, 1.25)).toBeCloseTo(0.11419685, 6);
  });
});

// ── The matrix is a matrix ───────────────────────────────────────────────────

describe("the correlation matrix is complete, symmetric and PSD", () => {
  it("states every one of the 28 off-diagonal pairs", () => {
    const n = ASSET_CLASS_KEYS.length;
    expect(ASSET_CORRELATIONS.length).toBe((n * (n - 1)) / 2);
    const seen = new Set(ASSET_CORRELATIONS.map((e) => [e.a, e.b].sort().join("|")));
    expect(seen.size).toBe(ASSET_CORRELATIONS.length); // no duplicate pair
    for (const a of ASSET_CLASS_KEYS) {
      for (const b of ASSET_CLASS_KEYS) {
        if (a === b) continue;
        expect(seen.has([a, b].sort().join("|"))).toBe(true);
      }
    }
  });

  it("gives every entry a grade and a real basis", () => {
    // An unsourced correlation is the defect this module exists to end; a blank `basis` would
    // be the same defect wearing a field name.
    for (const e of ASSET_CORRELATIONS) {
      expect(["A", "B", "C"]).toContain(e.grade);
      expect(e.basis.length).toBeGreaterThan(40);
      expect(e.rho).toBeGreaterThanOrEqual(-1);
      expect(e.rho).toBeLessThanOrEqual(1);
    }
  });

  it("names the stock/bond pairs as the contested ones", () => {
    // The stock/bond correlation SIGN is regime-dependent. Grading these `A` or `B` would be
    // claiming a confidence we do not have; the register and the module header both say so,
    // and this binds that claim to the data.
    const bondEquity = ASSET_CORRELATIONS.filter(
      (e) =>
        [e.a, e.b].includes("returnUsAggregateBonds") &&
        [e.a, e.b].some((k) =>
          (
            [
              "returnUsLargeCap",
              "returnUsSmallCap",
              "returnIntlDeveloped",
              "returnEmergingMarkets",
            ] as AssetClassKey[]
          ).includes(k as AssetClassKey),
        ),
    );
    expect(bondEquity.length).toBe(4);
    for (const e of bondEquity) {
      expect(e.grade).toBe("C");
      // Deliberately POSITIVE: a negative value would cancel variance and hand every balanced
      // household a NARROWER band than the old formula gave.
      expect(e.rho).toBeGreaterThan(0);
    }
  });

  it("is symmetric with a unit diagonal", () => {
    for (const a of ASSET_CLASS_KEYS) {
      expect(correlation(a, a)).toBe(1);
      expect(covariance(a, a)).toBeCloseTo(ASSET_VOLATILITY[a] ** 2, 15);
      for (const b of ASSET_CLASS_KEYS) expect(correlation(a, b)).toBe(correlation(b, a));
    }
  });

  it("is positive semi-definite, proven by Cholesky", () => {
    // NOT "the numbers look reasonable". A non-PSD correlation matrix can hand a real
    // portfolio a NEGATIVE variance, and a plausible-looking hand-written matrix is exactly
    // the kind that fails this. Verified red by raising the large/small pair to 0.99 while
    // leaving large/EM at 0.75.
    const n = ASSET_CLASS_KEYS.length;
    const A = ASSET_CLASS_KEYS.map((a) => ASSET_CLASS_KEYS.map((b) => correlation(a, b)));
    const L = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= i; j++) {
        let s = 0;
        for (let k = 0; k < j; k++) s += L[i][k] * L[j][k];
        if (i === j) {
          const d = A[i][i] - s;
          expect(d).toBeGreaterThan(-1e-12); // ← the PSD condition
          L[i][j] = Math.sqrt(Math.max(d, 0));
        } else {
          L[i][j] = L[j][j] > 0 ? (A[i][j] - s) / L[j][j] : 0;
        }
      }
    }
    expect(L[0][0]).toBe(1); // control: the factorisation actually ran
  });

  it("throws rather than defaulting to zero for a pair nobody stated", () => {
    // The reason a ninth asset class cannot quietly be modelled as independent of the other
    // eight.
    expect(() => correlation("returnUsLargeCap", "returnNotAClass" as AssetClassKey)).toThrow(
      /no correlation stated/,
    );
  });
});

// ── The register stays honest about all of this ──────────────────────────────

describe("the register declares the matrix", () => {
  it("registers the correlations as a stated assumption that names its own grade", () => {
    const entry = ASSUMPTION_REGISTER.find((e) => e.id === "asset_correlation");
    expect(entry).toBeDefined();
    expect(entry!.class).toBe("stated");
    expect(entry!.source).toContain("House judgement");
    // The register must not claim a vendor publishes this matrix.
    expect(entry!.source).toMatch(/no vendor|not published|403/i);
  });

  it("registers the volatility table too, and keeps its numbers in sync", () => {
    const entry = ASSUMPTION_REGISTER.find((e) => e.id === "return_volatility");
    expect(entry).toBeDefined();
    expect(entry!.class).toBe("stated");
    // The human-readable default must name the same figures the code uses.
    expect(entry!.currentDefault).toContain("16.5%");
    expect(entry!.currentDefault).toContain("2.5%");
    expect(entry!.currentDefault).not.toContain("0.8%");
  });
});
