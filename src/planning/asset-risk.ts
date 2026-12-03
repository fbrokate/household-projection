/**
 * EXAMPLE INPUT. The volatilities and correlations are house judgement, argued entry by entry and
 * cross-checked against public annual return series. No vendor table is reproduced.
 */

import {
  ASSET_CLASS_KEYS,
  expandAllocation,
  type AssetClassKey,
} from "./asset-allocation.js";
import type { AssetAllocation } from "../types/asset-allocation.js";

/**
 * Annualized standard deviation per priced asset class.
 */
export const ASSET_VOLATILITY: Readonly<Record<AssetClassKey, number>> = Object.freeze({
  returnUsLargeCap: 0.165,
  returnUsSmallCap: 0.21,
  returnIntlDeveloped: 0.175,
  returnEmergingMarkets: 0.23,
  returnUsAggregateBonds: 0.055,
  returnRealEstate: 0.18,
  returnListedReits: 0.19,

  returnCash: 0.025,
});

/**
 * The class whose volatility anchors every scaled quantity in the growth model.
 *
 * US large cap, because it is the class the posture tilt is scaled off: `POSTURE_TILT_PP`
 * (2.0pp) is the incumbent Projections tier presets' equity spread (5.0 / 7.0 / 9.0, i.e.
 * ±2.0pp about an unsourced 7.0) — a retained incumbent convention, not an anchor — and it is
 * a defensible scenario size because at this class's σ it is a ≈0.38σ / 0.66σ shift of a 10- /
 * 30-year annualised mean (`tiltInMeanStandardErrors` in `return-posture.ts`, which states the
 * basis in full). Vanguard's published US-equity range of 4.2%–6.2% was read directly, and it
 * is a 2.0-point band WIDE — ±1.0pp about its midpoint: the same order of magnitude as 2.0,
 * not the same number.
 */
export const RISK_REFERENCE_CLASS: AssetClassKey = "returnUsLargeCap";

/** σ of `RISK_REFERENCE_CLASS`. The denominator of every risk scaling. */
export const RISK_REFERENCE_VOLATILITY = ASSET_VOLATILITY[RISK_REFERENCE_CLASS];

/**
 * One entry of the correlation matrix, with the reason it holds.
 *
 * The `basis` is not decoration.
 */
export interface CorrelationEntry {
  readonly a: AssetClassKey;
  readonly b: AssetClassKey;
  readonly rho: number;
  /** A · B · C — see the module header. */
  readonly grade: "A" | "B" | "C";
  readonly basis: string;
}

export const ASSET_CORRELATIONS: readonly CorrelationEntry[] = [
  // ── Within equities — the block that was ZERO and mattered most ───────────
  {
    a: "returnUsLargeCap",
    b: "returnUsSmallCap",
    rho: 0.9,
    grade: "A",
    basis:
      "Same economy, same currency, same exchange, same investor base. US small cap is a size TILT on the US market, not a separate risk. Treating these two as independent is the single largest error the old formula made.",
  },
  {
    a: "returnUsLargeCap",
    b: "returnIntlDeveloped",
    rho: 0.85,
    grade: "A",
    basis:
      "Developed equity markets share one dominant global risk factor and clear together in a drawdown. The residual is currency and sector mix.",
  },
  {
    a: "returnUsLargeCap",
    b: "returnEmergingMarkets",
    rho: 0.75,
    grade: "B",
    basis:
      "Still one global equity factor, with materially more idiosyncratic risk — local policy, capital controls, currency. Lower than developed-to-developed, and well above zero.",
  },
  {
    a: "returnUsSmallCap",
    b: "returnIntlDeveloped",
    rho: 0.75,
    grade: "B",
    basis:
      "Both equity, but crossing BOTH the size and the geography boundary, so below either single-boundary pair above.",
  },
  {
    a: "returnUsSmallCap",
    b: "returnEmergingMarkets",
    rho: 0.7,
    grade: "B",
    basis: "The most-separated equity pair — small-cap US against emerging markets — and still strongly positive.",
  },
  {
    a: "returnIntlDeveloped",
    b: "returnEmergingMarkets",
    rho: 0.85,
    grade: "A",
    basis:
      "Both are ex-US and both carry the same USD-weakness exposure, which is a large shared driver on top of the global equity factor.",
  },

  // ── Equity against bonds — the CONTESTED one, and named as such ───────────
  //
  // Grade c, all five. The stock/bond correlation SIGN is regime-dependent: it was reliably
  // negative through the low-inflation decades and turned positive when inflation became the
  // shared driver. A model that has to pick one number for a 59-year horizon should not pick
  // the flattering one, and a NEGATIVE correlation is the flattering one — it would cancel
  // variance and hand every balanced household a narrower band than the old uncorrelated
  // formula gave. A small POSITIVE value is the choice we can defend: it says "do not count on
  // your bonds saving you", which is the error a household can survive.
  {
    a: "returnUsLargeCap",
    b: "returnUsAggregateBonds",
    rho: 0.15,
    grade: "C",
    basis:
      "SIGN IS REGIME-DEPENDENT and genuinely contested — negative when growth shocks dominate, positive when inflation does. A small positive value is deliberately the un-flattering choice: assuming the diversification benefit does NOT show up widens the band rather than narrowing it.",
  },
  {
    a: "returnUsSmallCap",
    b: "returnUsAggregateBonds",
    rho: 0.15,
    grade: "C",
    basis: "Same regime argument as US large cap against bonds; no reason to separate them.",
  },
  {
    a: "returnIntlDeveloped",
    b: "returnUsAggregateBonds",
    rho: 0.15,
    grade: "C",
    basis: "Same regime argument. US duration against ex-US equity has no additional structural link worth asserting.",
  },
  {
    a: "returnEmergingMarkets",
    b: "returnUsAggregateBonds",
    rho: 0.15,
    grade: "C",
    basis:
      "Same regime argument. EM equity is sensitive to US rates through the dollar, which if anything argues for a value no lower than this.",
  },

  // ── Real estate ──────────────────────────────────────────────────────────
  {
    a: "returnUsLargeCap",
    b: "returnListedReits",
    rho: 0.7,
    grade: "A",
    basis:
      "A listed REIT is a listed equity. It trades on the same exchange, in the same sessions, held by the same funds. Its property exposure is what keeps this below the within-equity pairs, not the fact that it is 'real estate'.",
  },
  {
    a: "returnUsSmallCap",
    b: "returnListedReits",
    rho: 0.7,
    grade: "B",
    basis: "Listed REITs sit in the mid/small-cap part of the market, so no lower than the large-cap pair.",
  },
  {
    a: "returnIntlDeveloped",
    b: "returnListedReits",
    rho: 0.6,
    grade: "B",
    basis: "Listed equity across a geography boundary, with a domestic-property driver on one side.",
  },
  {
    a: "returnEmergingMarkets",
    b: "returnListedReits",
    rho: 0.5,
    grade: "B",
    basis: "The furthest-apart listed-equity pair: US property against emerging-market corporates.",
  },
  {
    a: "returnRealEstate",
    b: "returnListedReits",
    rho: 0.6,
    grade: "B",
    basis:
      "THE SAME UNDERLYING ASSET, measured two ways. Well below 1 because direct property is valued by appraisal, which smooths and lags — a measurement artefact, not genuine diversification, and stating it near 1 would be just as wrong in the other direction.",
  },
  {
    a: "returnUsLargeCap",
    b: "returnRealEstate",
    rho: 0.35,
    grade: "B",
    basis:
      "Direct property is driven by the same economy — employment, rents, credit — but appraisal smoothing decouples the measured series from listed markets.",
  },
  {
    a: "returnUsSmallCap",
    b: "returnRealEstate",
    rho: 0.35,
    grade: "B",
    basis: "Same argument as US large cap against direct property; both are domestic-economy exposures.",
  },
  {
    a: "returnIntlDeveloped",
    b: "returnRealEstate",
    rho: 0.3,
    grade: "B",
    basis: "US direct property against ex-US listed equity: one economy boundary further apart than the domestic pair.",
  },
  {
    a: "returnEmergingMarkets",
    b: "returnRealEstate",
    rho: 0.25,
    grade: "B",
    basis: "The weakest equity-to-property link — US property against emerging-market equity.",
  },
  {
    a: "returnUsAggregateBonds",
    b: "returnRealEstate",
    rho: 0.2,
    grade: "B",
    basis:
      "Property values are a discounted stream of rents, so they carry duration. Positive and modest; the rent stream's own growth is what keeps it from being a bond.",
  },
  {
    a: "returnUsAggregateBonds",
    b: "returnListedReits",
    rho: 0.25,
    grade: "B",
    basis:
      "Listed REITs are the most rate-sensitive part of the equity market — a levered, income-paying asset. Above direct property for the same reason its σ is.",
  },

  // ── Cash ─────────────────────────────────────────────────────────────────
  {
    a: "returnUsAggregateBonds",
    b: "returnCash",
    rho: 0.3,
    grade: "B",
    basis:
      "Both are priced off the same policy rate; the σ here is the variability of the short rate itself, not of principal. Positive but weak — a bond index's risk is duration, which cash has none of.",
  },
  {
    a: "returnUsLargeCap",
    b: "returnCash",
    rho: 0,
    grade: "B",
    basis:
      "No structural link worth asserting between a short deposit rate and equity returns, and at σ = 2.5% the cross term is second-order at any plausible value. Stated as a decision, not left absent.",
  },
  {
    a: "returnUsSmallCap",
    b: "returnCash",
    rho: 0,
    grade: "B",
    basis:
      "As US large cap against cash — no structural link worth asserting, and second-order at cash's σ.",
  },
  {
    a: "returnIntlDeveloped",
    b: "returnCash",
    rho: 0,
    grade: "B",
    basis:
      "As US large cap against cash — no structural link worth asserting, and second-order at cash's σ.",
  },
  {
    a: "returnEmergingMarkets",
    b: "returnCash",
    rho: 0,
    grade: "B",
    basis:
      "As US large cap against cash — no structural link worth asserting, and second-order at cash's σ.",
  },
  {
    a: "returnRealEstate",
    b: "returnCash",
    rho: 0.1,
    grade: "B",
    basis: "A faint shared rate driver, and second-order at cash's σ either way.",
  },
  {
    a: "returnListedReits",
    b: "returnCash",
    rho: 0.1,
    grade: "B",
    basis:
      "As direct property against cash — the same faint shared rate driver, and second-order at cash's σ either way.",
  },
] as const;

const CORRELATION_LOOKUP: ReadonlyMap<string, number> = (() => {
  const m = new Map<string, number>();
  for (const key of ASSET_CLASS_KEYS) m.set(`${key}|${key}`, 1);
  for (const e of ASSET_CORRELATIONS) {
    m.set(`${e.a}|${e.b}`, e.rho);
    m.set(`${e.b}|${e.a}`, e.rho);
  }
  return m;
})();

/** ρ between two priced classes. */
export function correlation(a: AssetClassKey, b: AssetClassKey): number {
  const rho = CORRELATION_LOOKUP.get(`${a}|${b}`);
  if (rho === undefined) {
    throw new Error(
      `asset-risk: no correlation stated for ${a} × ${b}. Add it to ASSET_CORRELATIONS with a basis and a grade — do NOT let it default to zero.`,
    );
  }
  return rho;
}

/** Covariance between two priced classes: σᵢ σⱼ ρᵢⱼ. */
export function covariance(a: AssetClassKey, b: AssetClassKey): number {
  return ASSET_VOLATILITY[a] * ASSET_VOLATILITY[b] * correlation(a, b);
}

/** The annualized volatility of a whole allocation: σ = √(wᵀΣw). */
export function computeBlendedVolatility(allocation: AssetAllocation): number {
  const w = expandAllocation(allocation);
  let variance = 0;
  for (const a of ASSET_CLASS_KEYS) {
    const wa = w[a];
    if (wa === 0) continue;
    for (const b of ASSET_CLASS_KEYS) {
      const wb = w[b];
      if (wb === 0) continue;
      variance += wa * wb * covariance(a, b);
    }
  }
  return variance > 0 ? Math.sqrt(variance) : 0;
}
