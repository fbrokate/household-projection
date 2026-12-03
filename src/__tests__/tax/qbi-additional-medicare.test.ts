import { describe, expect, it } from "vitest";
import { computeAnnualTax, type TaxableIncome } from "../../tax/tax-engine.js";

/** Engine = hand within ±$0.01. */
function toTheCent(actual: number, hand: number): void {
  expect(Math.abs(actual - hand)).toBeLessThanOrEqual(0.01);
}

const NOTHING: TaxableIncome = {
  w2Wages: 0,
  selfEmploymentIncome: 0,
  rentalIncome: 0,
  investmentIncome: 0,
  qualifiedDividends: 0,
  shortTermCapitalGains: 0,
  longTermCapitalGains: 0,
  pensionIncome: 0,
  socialSecurityBenefits: 0,
  rothWithdrawals: 0,
  otherIncome: 0,
};

/**
 * dual-earner's 2027 return as the projection states it: Alex ACME 156,840 · Sam Globex
 * 133,488 + freelance 12,000 × 1.02 = 12,240 · investment income and qualified dividends as
 * projected · deferrals 25,000.
 */
const DEMO_2027: TaxableIncome = {
  ...NOTHING,
  w2Wages: 290328,
  selfEmploymentIncome: 12240,
  investmentIncome: 5467.4679936783305,
  qualifiedDividends: 2243.707728815053,
  earners: [
    { w2Wages: 156840, selfEmploymentIncome: 0 },
    { w2Wages: 133488, selfEmploymentIncome: 12240 },
  ],
  electiveDeferrals: 25000,
};
const demo2027 = () => computeAnnualTax(DEMO_2027, "MARRIED_FILING_JOINTLY", "NY", 2027, undefined, "NYC");

describe("dual-earner 2027", () => {
  it("SE tax 1,729.46, QBI 11,375.27 → deduction 2,275.05", () => {
    const r = demo2027();
    toTheCent(r.selfEmploymentTax, 1729.46);
    toTheCent(r.qbiDeduction.basicAmount, 2275.05); // 20% × (12,240 − 864.73)
    toTheCent(r.qbiDeduction.deduction, 2275.05); // below the §199A(e)(2) threshold: no limit binds
    // Ordinary taxable 246,890.69 — taxable income 249,134.40 less the qualified dividends.
    toTheCent(r.taxableIncome - 2243.707728815053, 246890.69);
  });

  it("line 10 290,328 → line 11 0 → line 12 11,303.64 → Part II 101.73; Part I 362.95 unchanged", () => {
    const r = demo2027();
    toTheCent(r.additionalMedicareParts.selfEmployment, 101.73);
    toTheCent(r.additionalMedicareParts.wages, 362.95); // 0.9% × (290,328 − 250,000)
    toTheCent(r.additionalMedicareTax, 362.95 + 101.73);
    // Part II is never withheld, so it is never payroll FICA.
    toTheCent(r.ficaTax - r.additionalMedicareParts.wages, 290328 * 0.0145 + (156840 + 133488) * 0.062);
  });

  it("line 24: 46,760.15 → 46,903.39 (Δ +143.24 = +41.51 + 101.73), the figure of record", () => {
    toTheCent(demo2027().federalTotalTax, 46903.39);
  });
});

describe("constructed", () => {
  it("(single 2026, the cap) — SE 50,000 + QD 40,000 → deduction 6,073.52", () => {
    const r = computeAnnualTax({ ...NOTHING, selfEmploymentIncome: 50000, qualifiedDividends: 40000 }, "SINGLE", null, 2026);
    toTheCent(r.selfEmploymentTax / 2, 3532.39);
    toTheCent(r.agi, 86467.61);
    toTheCent(r.qbiDeduction.basicAmount, 9293.52); // 20% × 46,467.61
    toTheCent(r.qbiDeduction.deduction, 6073.52); // 20% × (70,367.61 − 40,000)
    // Line 24, by hand on the 2026 tables: TI 64,294.09 → ordinary 24,294.09 at 10/12% =
    // 2,667.29; QD 25,155.91 at 0% + 14,844.09 at 15% = 2,226.61; + SE tax 7,064.78.
    toTheCent(r.federalTotalTax, 11958.68);
  });

  for (const [kat, field] of [
    ["case 2b", "longTermCapitalGains"],
    ["case 2c", "section1202Gain"],
  ] as const) {
    it(`${kat} (single 2026) — the worked case with the 40,000 as ${field}: the cap is still 6,073.52`, () => {
      const r = computeAnnualTax({ ...NOTHING, selfEmploymentIncome: 50000, [field]: 40000 }, "SINGLE", null, 2026);
      toTheCent(r.agi, 86467.61);
      toTheCent(r.qbiDeduction.deduction, 6073.52); // 20% × (70,367.61 − 40,000)
    });
  }

  it("a told qualifiedBusinessIncome of 9,000 stands: deduction 1,800.00, no SE subtraction", () => {
    const r = computeAnnualTax(
      // Wages 100,000 give the overall limit room.
      { ...NOTHING, w2Wages: 100000, selfEmploymentIncome: 12000, qualifiedBusinessIncome: 9000 },
      "SINGLE",
      null,
      2026,
    );
    toTheCent(r.qbiDeduction.deduction, 1800);
  });

  it("SE income ≤ 0 → SE tax 0, deduction 0, Part II 0 (even with wages above the threshold)", () => {
    const r = computeAnnualTax(
      {
        ...NOTHING,
        w2Wages: 300000,
        selfEmploymentIncome: -5000,
        earners: [
          { w2Wages: 300000, selfEmploymentIncome: 0 },
          { w2Wages: 0, selfEmploymentIncome: -5000 },
        ],
      },
      "MARRIED_FILING_JOINTLY",
      null,
      2026,
    );
    expect(r.selfEmploymentTax).toBe(0);
    expect(r.qbiDeduction.deduction).toBe(0);
    expect(r.additionalMedicareParts.selfEmployment).toBe(0);
  });

  it("(MFJ 2026) — a 30,000 bonus beside net SE earnings 40,000 moves Part II by 180.00", () => {
    const seIncome = 40000 / 0.9235; // Schedule SE line 6 = 40,000
    const year = (bonus: number) =>
      computeAnnualTax(
        {
          ...NOTHING,
          w2Wages: 200000 + bonus,
          selfEmploymentIncome: seIncome,
          earners: [
            { w2Wages: 200000 + bonus, selfEmploymentIncome: 0 },
            { w2Wages: 0, selfEmploymentIncome: seIncome },
          ],
        },
        "MARRIED_FILING_JOINTLY",
        null,
        2026,
      );
    const without = year(0);
    const withBonus = year(30000);
    toTheCent(without.additionalMedicareParts.selfEmployment, 0); // 40,000 − (250,000 − 200,000) < 0
    toTheCent(withBonus.additionalMedicareParts.selfEmployment, 180); // 0.9% × (40,000 − 20,000)
    expect(without.additionalMedicareParts.wages).toBe(0); // Part I: wages 230,000 < 250,000 both ways
    expect(withBonus.additionalMedicareParts.wages).toBe(0);
    toTheCent(withBonus.additionalMedicareTax - without.additionalMedicareTax, 180);
  });

  it("the threshold is 200,000, Parts I and II alike", () => {
    // Part I: wages 230,000 → 0.9% × (230,000 − 200,000) = 270.00 (the 250,000 row read 0).
    const wages = computeAnnualTax({ ...NOTHING, w2Wages: 230000 }, "QUALIFYING_WIDOW", null, 2026);
    toTheCent(wages.additionalMedicareParts.wages, 270);
    expect(wages.additionalMedicareParts.selfEmployment).toBe(0);
    // Part II: no wages, SE net profit 220,000 → line 8 203,170 − 200,000 → 28.53 (the 250,000
    // row read 0).
    const se = computeAnnualTax({ ...NOTHING, selfEmploymentIncome: 220000 }, "QUALIFYING_WIDOW", null, 2026);
    toTheCent(se.additionalMedicareParts.selfEmployment, 28.53);
    expect(se.additionalMedicareParts.wages).toBe(0);
  });

  it("line 8 floors each member BEFORE summing: A 300,000, B −50,000 → Part II 243.45", () => {
    // Line 8 = max(0, 300,000 × 0.9235) + max(0, B's loss) = 277,050 + 0; line 11 = 250,000
    // (no wages); line 12 = 27,050 × 0.9% = 243.45. Netting the spouses (250,000 × 0.9235 =
    // 230,875 < 250,000) would read 0.00 — a spouse's SE loss never offsets the other's
    // (§1402(b)).
    const r = computeAnnualTax(
      {
        ...NOTHING,
        selfEmploymentIncome: 250000,
        earners: [
          { w2Wages: 0, selfEmploymentIncome: 300000 },
          { w2Wages: 0, selfEmploymentIncome: -50000 },
        ],
      },
      "MARRIED_FILING_JOINTLY",
      null,
      2026,
    );
    toTheCent(r.additionalMedicareParts.selfEmployment, 243.45);
  });

  it("(single) — no wages, SE net profit 220,000 → line 8 203,170.00 → Part II 28.53; the threshold is never indexed (2027 = 2026)", () => {
    for (const year of [2026, 2027]) {
      const r = computeAnnualTax({ ...NOTHING, selfEmploymentIncome: 220000 }, "SINGLE", null, year);
      toTheCent(r.additionalMedicareParts.selfEmployment, 28.53);
      expect(r.additionalMedicareParts.wages).toBe(0);
    }
  });
});
