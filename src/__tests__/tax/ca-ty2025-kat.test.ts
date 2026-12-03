import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, stateExemptionCredit, type TaxableIncome } from "../../tax/tax-engine.js";
import { STATE_TAX_RULES, type FilingStatus } from "../../tax/tax-data.js";

const income = (wages: number, ltcg = 0): TaxableIncome => ({
  ...emptyTaxableIncome(),
  w2Wages: wages,
  longTermCapitalGains: ltcg,
});
/** California's resident tax on a wage (+ long-term gain) income: AGI = wages + gain. */
const caTax = (wages: number, ltcg: number, fs: FilingStatus, year: number) =>
  computeAnnualTax(income(wages, ltcg), fs, "CA", year).stateTax;

describe("the four figures", () => {
  it("single, AGI 205,000, 2025 = 14,819.98 (the table without the law read 15,202.63)", () => {
    // taxable 205,000 − 5,706 = 199,294 Schedule X: 3,201.97 + 9.3% × (199,294 − 72,724 =
    // 126,570) = 3,201.97 + 11,771.01 = 14,972.98 exemption credit 153 (AGI ≤ 252,203) →
    // 14,819.98
    expect(caTax(205_000, 0, "SINGLE", 2025)).toBeCloseTo(14_819.98, 2);
  });

  it("MFJ, taxable 1,500,000, 2025 = 151,173.22 (the table without the law read 148,519.16, a false low)", () => {
    // AGI 1,511,412 − 11,412 = taxable 1,500,000
    // Schedule Y: 144,439.65 + 12.3% × (1,500,000 − 1,485,906 = 14,094) = 144,439.65 + 1,733.56 = 146,173.22
    // credit 306 − 2 × ceil(1,007,001 ÷ 2,500) × 6 → 0 (fully phased out)
    // BHST: 1% × (1,500,000 − 1,000,000) = 5,000.00, the $1M threshold NOT doubled → 151,173.22
    expect(caTax(1_511_412, 0, "MARRIED_FILING_JOINTLY", 2025)).toBeCloseTo(151_173.22, 2);
  });

  it("single, AGI 310,000, 2027: C = 24,483.79; CA = C × 40,000 ÷ 310,000 = 3,159.20 (was 3,196.41)", () => {
    // ×1.025² (rounded to the dollar): std 5,995; taxable 304,005; Schedule X indexed
    //   11,640 · 27,594 · 43,551 · 60,455 · 76,406 → 3,364.08 + 9.3% × 227,599 = 24,530.79
    // credit 161 − ceil((310,000 − 264,971) ÷ 2,500 = 18.01) = 19 × 6 = 114 → 47 → C = 24,483.79
    const c = caTax(240_000, 70_000, "SINGLE", 2027);
    expect(c).toBeCloseTo(24_483.79, 2);
    expect((c * 40_000) / 310_000).toBeCloseTo(3_159.2, 2);
  });

  it("single, AGI 270,000, 2028: C = 20,538.34; CA = C × 120,000 ÷ 270,000 = 9,128.15 (was 9,311.40)", () => {
    // ×1.025³ (rounded): std 6,145; taxable 263,855; Schedule X indexed
    //   11,931 · 28,283 · 44,639 · 61,966 · 78,316 → 3,448.21 + 9.3% × 185,539 = 20,703.34
    // credit 165 (AGI 270,000 ≤ 271,595) → C = 20,538.34
    const c = caTax(150_000, 120_000, "SINGLE", 2028);
    expect(c).toBeCloseTo(20_538.34, 2);
    expect((c * 120_000) / 270_000).toBeCloseTo(9_128.15, 2);
  });

  it("MFJ, AGI 550,000, 2025 = 42,887.96: the joint phase-out reduces BOTH credits", () => {
    // taxable 550,000 − 11,412 = 538,588; Schedule Y: 6,403.94 + 9.3% × 393,140 = 42,965.96
    // credit 306 − 2 × ceil((550,000 − 504,411) ÷ 2,500 = 18.24) = 19 × 6 → 306 − 228 = 78 →
    // 42,887.96
    expect(caTax(550_000, 0, "MARRIED_FILING_JOINTLY", 2025)).toBeCloseTo(42_887.96, 2);
  });

  it("MFJ, AGI 1,511,990, 2027 = 149,844.24: Schedule Y × 1.025² rounded to the dollar PER BOUND; the $1M BHST threshold NOT indexed", () => {
    // std 11,412 × 1.025² → 11,990; taxable 1,500,000
    // Schedule Y indexed, each bound rounded: 23,280 · 55,187 · 87,101 · 120,910 · 152,811 · 780,570 · 936,676 · 1,561,130
    //   → bracket tax 144,844.24 (another rounding method reads .18 / .22); credit 0 (phased out)
    // BHST 1% × (1,500,000 − 1,000,000, never indexed) = 5,000.00 → 149,844.24
    expect(caTax(1_511_990, 0, "MARRIED_FILING_JOINTLY", 2027)).toBeCloseTo(149_844.24, 2);
  });
});

describe("the exemption credit's phase-out (Form 540 Line 32 AGI Limitation Worksheet)", () => {
  const rule = STATE_TAX_RULES.CA.exemptionCredit!;

  it("full below the threshold: 153 single / MFS / HOH, 306 MFJ / QSS", () => {
    expect(stateExemptionCredit(rule, 252_203, "SINGLE", 2025, 0.025)).toBe(153);
    expect(stateExemptionCredit(rule, 252_203, "MARRIED_FILING_SEPARATELY", 2025, 0.025)).toBe(153);
    expect(stateExemptionCredit(rule, 378_310, "HEAD_OF_HOUSEHOLD", 2025, 0.025)).toBe(153);
    expect(stateExemptionCredit(rule, 504_411, "MARRIED_FILING_JOINTLY", 2025, 0.025)).toBe(306);
    expect(stateExemptionCredit(rule, 504_411, "QUALIFYING_WIDOW", 2025, 0.025)).toBe(306);
  });

  it("$6 per credit for each $2,500 over, or fraction thereof — one dollar over is a whole step", () => {
    expect(stateExemptionCredit(rule, 252_204, "SINGLE", 2025, 0.025)).toBe(147);
    expect(stateExemptionCredit(rule, 252_203 + 2_500, "SINGLE", 2025, 0.025)).toBe(147);
    expect(stateExemptionCredit(rule, 252_203 + 2_501, "SINGLE", 2025, 0.025)).toBe(141);
    // MFJ: two credits, each reduced → 12 a step
    expect(stateExemptionCredit(rule, 504_412, "MARRIED_FILING_JOINTLY", 2025, 0.025)).toBe(294);
    // MFS steps at $1,250
    expect(stateExemptionCredit(rule, 252_203 + 1_251, "MARRIED_FILING_SEPARATELY", 2025, 0.025)).toBe(141);
  });

  it("floored at 0, never negative", () => {
    expect(stateExemptionCredit(rule, 1_000_000, "SINGLE", 2025, 0.025)).toBe(0);
    expect(stateExemptionCredit(rule, 2_000_000, "MARRIED_FILING_JOINTLY", 2025, 0.025)).toBe(0);
  });

  it("the credit never makes the tax negative (Form 540 line 33 floored at 0)", () => {
    // taxable 10,000 − 5,706 = 4,294 → 42.94 < 153
    expect(caTax(10_000, 0, "SINGLE", 2025)).toBe(0);
  });
});
