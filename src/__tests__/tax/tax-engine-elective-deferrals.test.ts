import { describe, it, expect } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";

const wages = (w: number, over: Partial<TaxableIncome> = {}): TaxableIncome => ({
  ...emptyTaxableIncome(),
  w2Wages: w,
  earners: [{ w2Wages: w, selfEmploymentIncome: 0 }],
  ...over,
});

describe("electiveDeferrals — AGI only", () => {
  it("NY/NYC MFJ, $260,000 wages, $24,500 deferred: income tax is the tax on $235,500; FICA is on $260,000", () => {
    const deferred = computeAnnualTax(wages(260_000, { electiveDeferrals: 24_500 }), "MARRIED_FILING_JOINTLY", "NY", 2026, undefined, "NYC");
    const onNet = computeAnnualTax(wages(235_500), "MARRIED_FILING_JOINTLY", "NY", 2026, undefined, "NYC");
    const onGross = computeAnnualTax(wages(260_000), "MARRIED_FILING_JOINTLY", "NY", 2026, undefined, "NYC");

    expect(deferred.agi).toBeCloseTo(235_500, 6);
    expect(deferred.federalIncomeTax).toBeCloseTo(onNet.federalIncomeTax, 6);
    expect(deferred.stateTax).toBeCloseTo(onNet.stateTax, 6);
    expect(deferred.cityTax).toBeCloseTo(onNet.cityTax, 6);
    // §3121(v)(1)(A): SS 6.2% to the base, Medicare 1.45%, Additional Medicare 0.9% over
    // $250,000 MFJ — ALL on the full $260,000.
    expect(deferred.ficaTax).toBeCloseTo(onGross.ficaTax, 6);
    expect(deferred.additionalMedicareTax).toBeCloseTo((260_000 - 250_000) * 0.009, 6);
  });

  it("an earner's SE room is not widened by their own deferral (§1402(b))", () => {
    const base = { ...emptyTaxableIncome(), w2Wages: 150_000, selfEmploymentIncome: 80_000, earners: [{ w2Wages: 150_000, selfEmploymentIncome: 80_000 }] };
    const deferred = computeAnnualTax({ ...base, electiveDeferrals: 24_500 }, "SINGLE", "TX", 2026);
    const none = computeAnnualTax(base, "SINGLE", "TX", 2026);
    expect(deferred.selfEmploymentTax).toBeCloseTo(none.selfEmploymentTax, 6);
    expect(deferred.agi).toBeCloseTo(none.agi - 24_500, 6);
  });

  it("provisional income for Social Security excludes the deferral", () => {
    const base = { ...emptyTaxableIncome(), w2Wages: 40_000, socialSecurityBenefits: 30_000, earners: [{ w2Wages: 40_000, selfEmploymentIncome: 0 }] };
    const deferred = computeAnnualTax({ ...base, electiveDeferrals: 10_000 }, "SINGLE", null, 2026);
    const lower = computeAnnualTax({ ...base, w2Wages: 30_000, earners: [{ w2Wages: 30_000, selfEmploymentIncome: 0 }] }, "SINGLE", null, 2026);
    expect(deferred.federalIncomeTax).toBeCloseTo(lower.federalIncomeTax, 6);
  });

  it("absent, zero, negative or NaN deducts nothing", () => {
    const none = computeAnnualTax(wages(100_000), "SINGLE", "TX", 2026);
    for (const d of [0, -5_000, Number.NaN]) {
      expect(computeAnnualTax(wages(100_000, { electiveDeferrals: d }), "SINGLE", "TX", 2026).totalTax).toBe(none.totalTax);
    }
  });
});
