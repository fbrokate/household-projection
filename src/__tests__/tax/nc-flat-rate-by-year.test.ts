/**
 * F-NC — North carolina's rate by YEAR.
 *
 * N.C.G.S. §105-153.7 as amended by S.L. 2023-134 steps the flat rate down: 2024 4.5 % · 2025
 * 4.25 % · 2026 3.99 %. The engine's row was 4.5 %, unkeyed by year, so it taxed
 * tight-budget's 2026 NC wages ~0.51 points high.
 */
import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, stateFlatRateFor, type TaxableIncome } from "../../tax/tax-engine.js";
import { STATE_TAX_RULES } from "../../tax/tax-data.js";

const TIGHT: TaxableIncome = {
  ...emptyTaxableIncome(),
  w2Wages: 135_000,
  electiveDeferrals: 22_735.22,
  earners: [
    { w2Wages: 78_000, selfEmploymentIncome: 0, section125Deductions: 0 },
    { w2Wages: 57_000, selfEmploymentIncome: 0, section125Deductions: 0 },
  ],
};
const stateTax = (year: number) => computeAnnualTax(TIGHT, "MARRIED_FILING_JOINTLY", "NC", year).stateTax;

describe("North Carolina's flat rate is the statute's for the year", () => {
  it("the row reads 4.5 % for 2024, 4.25 % for 2025, 3.99 % for 2026 and after (no published trigger yet)", () => {
    const nc = STATE_TAX_RULES.NC!;
    expect([2023, 2024, 2025, 2026, 2027, 2040].map((y) => stateFlatRateFor(nc, y))).toEqual([0.045, 0.045, 0.0425, 0.0399, 0.0399, 0.0399]);
  });

  it("tight-budget's 2026 state tax is its base × 3.99 % on the statutory $25,500 deduction — $3,461.91, never the earlier $3,875.75", () => {
    // NC's deduction is statutory and unindexed: 2024, 2025 and 2026 share ONE base, so each
    // year's tax stands as its rate. 2024 is the row's own rate: $3,904.42 ÷ 0.045 =
    // $86,764.78 of NC taxable income.
    expect(stateTax(2024)).toBeCloseTo(3_904.42, 2);
    expect(stateTax(2025) / stateTax(2024)).toBeCloseTo(0.0425 / 0.045, 9);
    expect(stateTax(2026) / stateTax(2024)).toBeCloseTo(0.0399 / 0.045, 9);
    expect(stateTax(2026)).toBeCloseTo(3_461.91, 2);
    // Main taxed 2026 at 4.5 % on a deduction rolled at the plan's CPI: $3,875.75.
    expect(3_875.75 - stateTax(2026)).toBeCloseTo(413.84, 1);
  });

  it("every other flat state reads its row's rate in every year (no schedule, nothing moves)", () => {
    for (const [code, rules] of Object.entries(STATE_TAX_RULES)) {
      if (rules.type !== "flat" || code === "NC") continue;
      for (const y of [2024, 2026, 2040]) expect(stateFlatRateFor(rules, y), `${code} ${y}`).toBe(rules.flatRate);
    }
  });
});
