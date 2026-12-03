import { describe, it, expect } from "vitest";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import {
  getStandardDeduction,
  getAdjustedSSWageBase,
  DEFAULT_CPI_RATE,
} from "../../tax/tax-data.js";

/** `dual-earner`'s resolved basis: Alex W-2 144,000 · Sam W-2 129,600 + SE 12,000. */
const RIO_W2 = 144_000;
const PEPE_W2 = 129_600;
const PEPE_SE = 12_000;
const HOUSEHOLD_W2 = RIO_W2 + PEPE_W2;
const HEADLINE = HOUSEHOLD_W2 + PEPE_SE; // 285,600 — the recognisable figure



describe("the engine constants are the ones the hand derivation used", () => {
  it("TY2026 MFJ standard deduction is the published 32,200", () => {
    expect(getStandardDeduction("MARRIED_FILING_JOINTLY", 2026, DEFAULT_CPI_RATE)).toBe(32_200);
  });

  it("TY2026 Social Security wage base is the published 184,500", () => {
    expect(getAdjustedSSWageBase(2026, DEFAULT_CPI_RATE)).toBe(184_500);
    // LOAD-BEARING: both earners are BELOW it (144,000 and 129,600), which is why the
    // per-earner split raises Social Security tax rather than lowering it.
    expect(RIO_W2).toBeLessThan(184_500);
    expect(PEPE_W2).toBeLessThan(184_500);
  });
});

describe("the per-earner Social Security cap", () => {
  it("two earners pay two wage bases, not one — the split RAISES tax by 6,268.20", () => {
    const capped = computeAnnualTax(
      { ...emptyTaxableIncome(), w2Wages: HEADLINE },
      "MARRIED_FILING_JOINTLY",
      null,
      2026,
      DEFAULT_CPI_RATE,
      null,
    );
    const split = computeAnnualTax(
      {
        ...emptyTaxableIncome(),
        w2Wages: HEADLINE,
        earners: [
          { w2Wages: RIO_W2, selfEmploymentIncome: 0 },
          { w2Wages: PEPE_W2 + PEPE_SE, selfEmploymentIncome: 0 },
        ],
      },
      "MARRIED_FILING_JOINTLY",
      null,
      2026,
      DEFAULT_CPI_RATE,
      null,
    );

    expect(split.ficaTax - capped.ficaTax).toBeCloseTo(6_268.2, 2);
  });

  it("the cap actually binds when an earner exceeds the wage base", () => {
    const base = getAdjustedSSWageBase(2026, DEFAULT_CPI_RATE);
    const high = 400_000;
    const low = 40_000;
    const r = computeAnnualTax(
      {
        ...emptyTaxableIncome(),
        w2Wages: high + low,
        earners: [
          { w2Wages: high, selfEmploymentIncome: 0 },
          { w2Wages: low, selfEmploymentIncome: 0 },
        ],
      },
      "MARRIED_FILING_JOINTLY",
      null,
      2026,
      DEFAULT_CPI_RATE,
      null,
    );
    // The high earner is capped at the base; the low earner is not capped at all.
    const expectedSS = (base + low) * 0.062;
    const expectedMedicare = (high + low) * 0.0145;
    // `ficaTax` INCLUDES the Additional Medicare Tax — 0.9% on joint wages above the statutory
    // (never inflated) 250,000 threshold. Leaving it out of the expectation is how this
    // assertion first failed, by $1,710.
    const expectedAddlMedicare = (high + low - 250_000) * 0.009;
    expect(r.ficaTax).toBeCloseTo(expectedSS + expectedMedicare + expectedAddlMedicare, 2);
    // And it is strictly less than an uncapped reading, so removing the cap reds.
    expect(r.ficaTax).toBeLessThan(
      (high + low) * 0.062 + expectedMedicare + expectedAddlMedicare,
    );
  });
});
