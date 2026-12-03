/**
 * IRS Publication 17 Authority Tests — Tax Year 2024
 *
 * Hand-calculated verification of computeAnnualTax against IRS Rev. Proc. 2023-34 parameters.
 */

import { describe, it, expect } from "vitest";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";

function income(overrides: Partial<ReturnType<typeof emptyTaxableIncome>>) {
  return { ...emptyTaxableIncome(), ...overrides };
}

describe("IRS Authority: Single, $85K W-2", () => {
  /**
   * Hand calculation:
   *   Gross / AGI = $85,000
   *   Standard deduction (Single 2024) = $14,600
   *   Taxable income = 85,000 - 14,600 = $70,400
   *
   *   Federal income tax (Single 2024 brackets):
   *     10% × $11,600                      = $1,160.00
   *     12% × ($47,150 - $11,600) = $35,550 = $4,266.00
   *     22% × ($70,400 - $47,150) = $23,250 = $5,115.00
   *     Total                               = $10,541.00
   *
   *   FICA:
   *     SS: $85,000 × 6.2% = $5,270.00
   *     Medicare: $85,000 × 1.45% = $1,232.50
   *     Additional Medicare: $0 (below $200K threshold)
   *     Total FICA = $6,502.50
   *
   *   NIIT: $0 (no investment income)
   *   SE tax: $0 (no SE income)
   *   State tax: $0 (no state)
   *
   * Total = $10,541 + $6,502.50 = $17,043.50
   */

  const result = computeAnnualTax(income({ w2Wages: 85000 }), "SINGLE", null, 2024);

  it("computes AGI correctly", () => {
    expect(result.agi).toBe(85000);
  });

  it("applies standard deduction correctly", () => {
    expect(result.deductionMethod).toBe("standard");
    expect(result.deductionAmount).toBe(14600);
    expect(result.taxableIncome).toBe(70400);
  });

  it("computes federal income tax through three brackets", () => {
    // 10% × 11,600 + 12% × 35,550 + 22% × 23,250 = 1,160 + 4,266 + 5,115 = 10,541
    expect(result.federalIncomeTax).toBeCloseTo(10541, -2);
  });

  it("computes FICA (SS + Medicare, no additional)", () => {
    // SS: 85,000 × 0.062 = 5,270; Medicare: 85,000 × 0.0145 = 1,232.50
    expect(result.ficaTax).toBeCloseTo(6502.5, -2);
    expect(result.additionalMedicareTax).toBe(0);
  });

  it("has no NIIT, SE tax, or state tax", () => {
    expect(result.niit).toBe(0);
    expect(result.selfEmploymentTax).toBe(0);
    expect(result.stateTax).toBe(0);
  });

  it("computes correct total tax", () => {
    // 10,541 + 6,502.50 = 17,043.50
    expect(result.totalTax).toBeCloseTo(17043.5, -2);
  });

  it("marginal rate is 22%", () => {
    expect(result.marginalFederalRate).toBe(0.22);
  });
});

describe("IRS Authority: MFJ, $270K combined W-2", () => {
  /**
   * Hand calculation:
   *   Gross / AGI = $270,000
   *   Standard deduction (MFJ 2024) = $29,200
   *   Taxable income = 270,000 - 29,200 = $240,800
   *
   *   Federal income tax (MFJ 2024 brackets):
   *     10% × $23,200                        = $2,320.00
   *     12% × ($94,300 - $23,200)  = $71,100  = $8,532.00
   *     22% × ($201,050 - $94,300) = $106,750 = $23,485.00
   *     24% × ($240,800 - $201,050)= $39,750  = $9,540.00
   *     Total                                 = $43,877.00
   *
   *   FICA:
   *     SS: $168,600 × 6.2% = $10,453.20  (capped at wage base)
   *     Medicare: $270,000 × 1.45% = $3,915.00
   *     Additional Medicare: ($270,000 - $250,000) × 0.9% = $180.00
   *     Total FICA = $14,548.20
   *
   *   NIIT: $0 (no investment income)
   *   SE tax: $0
   *   State tax: $0
   *
   * Total = $43,877 + $14,548.20 = $58,425.20
   */

  const result = computeAnnualTax(income({ w2Wages: 270000 }), "MARRIED_FILING_JOINTLY", null, 2024);

  it("computes AGI and taxable income correctly", () => {
    expect(result.agi).toBe(270000);
    expect(result.deductionAmount).toBe(29200);
    expect(result.taxableIncome).toBe(240800);
  });

  it("computes federal income tax through four MFJ brackets", () => {
    // 2,320 + 8,532 + 23,485 + 9,540 = 43,877
    expect(result.federalIncomeTax).toBeCloseTo(43877, -2);
  });

  it("computes FICA with SS wage cap and additional Medicare", () => {
    // SS: 168,600 × 0.062 = 10,453.20 Medicare: 270,000 × 0.0145 = 3,915 Additional Medicare:
    // (270,000 - 250,000) × 0.009 = 180 Total: 14,548.20
    expect(result.ficaTax).toBeCloseTo(14548.2, -2);
    expect(result.additionalMedicareTax).toBeCloseTo(180, -2);
  });

  it("computes correct total tax", () => {
    expect(result.totalTax).toBeCloseTo(58425.2, -2);
  });

  it("marginal rate is 24%", () => {
    expect(result.marginalFederalRate).toBe(0.24);
  });
});

describe("IRS Authority: Single, $400K W-2 + $80K LTCG", () => {
  /**
   * Hand calculation:
   *   Gross / AGI = 400,000 + 80,000 = $480,000
   *   Standard deduction (Single 2024) = $14,600
   *   Taxable income = 480,000 - 14,600 = $465,400
   *
   *   Split: ordinary taxable = 465,400 - 80,000 = $385,400
   *          LTCG taxable     = $80,000
   *
   *   Federal ordinary income tax (Single 2024 brackets on $385,400):
   *     10% × $11,600                          = $1,160.00
   *     12% × ($47,150 - $11,600)   = $35,550  = $4,266.00
   *     22% × ($100,525 - $47,150)  = $53,375  = $11,742.50
   *     24% × ($191,950 - $100,525) = $91,425  = $21,942.00
   *     32% × ($243,725 - $191,950) = $51,775  = $16,568.00
   *     35% × ($385,400 - $243,725) = $141,675 = $49,586.25
   *     Total ordinary                          = $105,264.75
   *
   *   LTCG tax (stacked on ordinary income at $385,400):
   *     LTCG fills $385,400 to $465,400
   *     CG brackets: 0% up to $47,025; 15% $47,025–$518,900; 20% above
   *     Ordinary at $385,400 is above $47,025, so all LTCG in 15% bracket
   *     ($465,400 is below $518,900)
   *     15% × $80,000 = $12,000.00
   *
   * Total federal income tax = $105,264.75 + $12,000 = $117,264.75
   *
   *   FICA:
   *     SS: $168,600 × 6.2% = $10,453.20
   *     Medicare: $400,000 × 1.45% = $5,800.00
   *     Additional Medicare: ($400,000 - $200,000) × 0.9% = $1,800.00
   *     Total FICA = $18,053.20
   *
   *   NIIT:
   *     Net investment income = $80,000 (LTCG only)
   *     AGI - threshold = 480,000 - 200,000 = $280,000
   *     NIIT base = min(80,000, 280,000) = $80,000
   *     NIIT = 80,000 × 3.8% = $3,040.00
   *
   * Total = $117,264.75 + $18,053.20 + $3,040 = $138,357.95
   */

  const result = computeAnnualTax(
    income({ w2Wages: 400000, longTermCapitalGains: 80000 }),
    "SINGLE",
    null,
    2024,
  );

  it("computes AGI and taxable income correctly", () => {
    expect(result.agi).toBe(480000);
    expect(result.taxableIncome).toBe(465400);
  });

  it("computes federal income tax (ordinary + LTCG)", () => {
    // Ordinary: 105,264.75 + LTCG: 12,000 = 117,264.75
    expect(result.federalIncomeTax).toBeCloseTo(117264.75, -2);
  });

  it("computes FICA with additional Medicare", () => {
    // 10,453.20 + 5,800 + 1,800 = 18,053.20
    expect(result.ficaTax).toBeCloseTo(18053.2, -2);
    expect(result.additionalMedicareTax).toBeCloseTo(1800, -2);
  });

  it("computes NIIT correctly", () => {
    // min(80K investment income, 480K - 200K) × 3.8% = 3,040
    expect(result.niit).toBeCloseTo(3040, -2);
  });

  it("computes correct total tax", () => {
    // 117,264.75 + 18,053.20 + 3,040 = 138,357.95
    expect(result.totalTax).toBeCloseTo(138357.95, -2);
  });

  it("marginal rate is 35% (ordinary income in 35% bracket)", () => {
    expect(result.marginalFederalRate).toBe(0.35);
  });
});

describe("IRS Authority: Self-employed, $180K", () => {
  /**
   * Hand calculation:
   *   SE income = $180,000
   *
   *   Step 1: Self-employment tax
   *     SE taxable base = 180,000 × 92.35% = $166,230
   *     SS portion: min(166,230, 168,600) = 166,230 (no W-2 wages to reduce room)
   *       SS tax = 166,230 × 12.4% = $20,612.52
   *     Medicare: 166,230 × 2.9% = $4,820.67
   *     Total SE tax = $25,433.19
   *
   * Step 2: 50% SE tax deduction = 25,433.19 × 0.5 = $12,716.595
   *
   *   Step 3: AGI
   *     Gross = $180,000
   *     AGI = 180,000 - 12,716.595 = $167,283.405
   *
   *   Step 4: Taxable income
   *     Standard deduction (Single) = $14,600
   *     Taxable income before QBI = 167,283.405 - 14,600 = $152,683.405
   */

  const result = computeAnnualTax(
    income({ selfEmploymentIncome: 180000 }),
    "SINGLE",
    null,
    2024,
  );

  it("computes SE tax correctly", () => {
    // SE taxable = 180,000 × 0.9235 = 166,230 SS: 166,230 × 0.124 = 20,612.52 Medicare:
    // 166,230 × 0.029 = 4,820.67 Total: 25,433.19
    expect(result.selfEmploymentTax).toBeCloseTo(25433.19, -2);
  });

  it("computes AGI with 50% SE deduction", () => {
    // AGI = 180,000 - (25,433.19 / 2) = 180,000 - 12,716.595 = 167,283.405
    expect(result.agi).toBeCloseTo(167283.4, -1);
  });

  it("applies QBI deduction reducing taxable income", () => {
    // Taxable before QBI: ~152,683; QBI deduction = 30,536.68; Taxable = ~122,147
    expect(result.qbiDeduction.deduction).toBeCloseTo(30536.68, 2);
    expect(result.taxableIncome).toBeCloseTo(122146.72, 2);
  });

  it("computes federal income tax on QBI-reduced income", () => {
    // $22,357.71 on $122,146.72 of taxable income
    expect(result.federalIncomeTax).toBeCloseTo(22357.71, 2);
  });

  it("has zero FICA (no W-2 wages)", () => {
    expect(result.ficaTax).toBe(0);
  });

  it("has no NIIT", () => {
    expect(result.niit).toBe(0);
  });

  it("computes correct total tax", () => {
    // 22,357.71 + 25,433.19 = 47,790.90
    expect(result.totalTax).toBeCloseTo(47790.9, 1);
  });
});

describe("IRS Authority: Retiree, $24K SS + $18K pension + $50K IRA", () => {
  /**
   * Hand calculation:
   *   Social Security benefits = $24,000
   *   Pension income = $18,000
   *   IRA distribution = $50,000 (treated as pensionIncome in the engine)
   *
   *   Step 1: Social Security taxability
   *     Provisional income = other income + 50% of SS
   *       = (18,000 + 50,000) + (24,000 × 0.5)
   *       = 68,000 + 12,000 = $80,000
   *
   *     Single thresholds: low = $25,000, high = $34,000
   *     $80,000 > $34,000 → up to 85% taxable
   *
   *     Base = min((34,000 - 25,000) × 0.5, 24,000 × 0.5)
   *          = min(4,500, 12,000) = $4,500
   *     Excess = min((80,000 - 34,000) × 0.85, 24,000 × 0.85 - 4,500)
   *            = min(39,100, 20,400 - 4,500)
   *            = min(39,100, 15,900) = $15,900
   *     Taxable SS = 4,500 + 15,900 = $20,400
   *
   *   Step 2: AGI
   *     Gross = pension(18,000) + IRA(50,000) + taxable SS(20,400)
   *     Note: IRA distributions go in pensionIncome field, so total pensionIncome = 68,000
   *     Gross = 68,000 + 20,400 = $88,400
   *     AGI = $88,400 (no SE deduction)
   *
   *   Step 3: Taxable income
   *     Standard deduction (Single) = $14,600
   *     Taxable = 88,400 - 14,600 = $73,800
   *
   *   Step 4: Federal income tax (Single 2024):
   *     10% × $11,600                       = $1,160.00
   *     12% × ($47,150 - $11,600) = $35,550 = $4,266.00
   *     22% × ($73,800 - $47,150) = $26,650 = $5,863.00
   *     Total                               = $11,289.00
   *
   *   FICA: $0 (no W-2 wages, no SE income — retiree)
   *   SE tax: $0
   *   NIIT: $0 (no investment income)
   *   State: $0 (no state)
   *
   * Total = $11,289.00
   */

  const result = computeAnnualTax(
    income({
      socialSecurityBenefits: 24000,
      pensionIncome: 68000, // $18K pension + $50K IRA distribution
    }),
    "SINGLE",
    null,
    2024,
  );

  it("computes taxable SS at 85% level", () => {
    // Taxable SS = $20,400 out of $24,000 total benefits AGI = 68,000 + 20,400 = 88,400
    expect(result.agi).toBeCloseTo(88400, -2);
  });

  it("computes taxable income after standard deduction", () => {
    // 88,400 - 14,600 = 73,800
    expect(result.taxableIncome).toBeCloseTo(73800, -2);
  });

  it("computes federal income tax correctly", () => {
    // 1,160 + 4,266 + 5,863 = 11,289
    expect(result.federalIncomeTax).toBeCloseTo(11289, -2);
  });

  it("has zero FICA (no employment income)", () => {
    expect(result.ficaTax).toBe(0);
  });

  it("has zero SE tax, NIIT, and state tax", () => {
    expect(result.selfEmploymentTax).toBe(0);
    expect(result.niit).toBe(0);
    expect(result.stateTax).toBe(0);
  });

  it("computes correct total tax", () => {
    expect(result.totalTax).toBeCloseTo(11289, -2);
  });

  it("marginal rate is 22%", () => {
    expect(result.marginalFederalRate).toBe(0.22);
  });
});

describe("IRS Authority: Zero income", () => {
  const result = computeAnnualTax(emptyTaxableIncome(), "SINGLE", null, 2024);

  it("all tax components are exactly zero", () => {
    expect(result.federalIncomeTax).toBe(0);
    expect(result.ficaTax).toBe(0);
    expect(result.selfEmploymentTax).toBe(0);
    expect(result.niit).toBe(0);
    expect(result.stateTax).toBe(0);
    expect(result.cityTax).toBe(0);
    expect(result.totalTax).toBe(0);
    expect(result.agi).toBe(0);
    expect(result.taxableIncome).toBe(0);
  });

  it("all rates are zero", () => {
    expect(result.effectiveFederalRate).toBe(0);
    expect(result.effectiveStateRate).toBe(0);
    expect(result.effectiveTotalRate).toBe(0);
  });
});
