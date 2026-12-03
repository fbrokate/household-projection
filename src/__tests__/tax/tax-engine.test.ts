import { describe, it, expect } from "vitest";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";

function income(overrides: Partial<ReturnType<typeof emptyTaxableIncome>>) {
  return { ...emptyTaxableIncome(), ...overrides };
}

describe("emptyTaxableIncome", () => {
  it("returns an object with all fields set to zero", () => {
    const empty = emptyTaxableIncome();
    expect(empty.w2Wages).toBe(0);
    expect(empty.selfEmploymentIncome).toBe(0);
    expect(empty.rentalIncome).toBe(0);
    expect(empty.investmentIncome).toBe(0);
    expect(empty.shortTermCapitalGains).toBe(0);
    expect(empty.longTermCapitalGains).toBe(0);
    expect(empty.pensionIncome).toBe(0);
    expect(empty.socialSecurityBenefits).toBe(0);
    expect(empty.rothWithdrawals).toBe(0);
    expect(empty.otherIncome).toBe(0);
  });
});

describe("zero income", () => {
  it("produces zero tax across the board", () => {
    const result = computeAnnualTax(emptyTaxableIncome(), "SINGLE", null, 2024);
    expect(result.federalIncomeTax).toBe(0);
    expect(result.ficaTax).toBe(0);
    expect(result.selfEmploymentTax).toBe(0);
    expect(result.niit).toBe(0);
    expect(result.stateTax).toBe(0);
    expect(result.totalTax).toBe(0);
    expect(result.effectiveFederalRate).toBe(0);
    expect(result.effectiveStateRate).toBe(0);
    expect(result.effectiveTotalRate).toBe(0);
    expect(result.agi).toBe(0);
    expect(result.taxableIncome).toBe(0);
  });
});

describe("W2 income below standard deduction", () => {
  it("produces zero federal income tax but still pays FICA", () => {
    // $10,000 SINGLE (std ded = $14,600)
    const result = computeAnnualTax(income({ w2Wages: 10000 }), "SINGLE", null, 2024);

    expect(result.agi).toBe(10000);
    expect(result.taxableIncome).toBe(0);
    expect(result.federalIncomeTax).toBe(0);

    // FICA: SS = 10000 * 0.062 = 620, Medicare = 10000 * 0.0145 = 145
    expect(result.ficaTax).toBeCloseTo(765, 2);
    expect(result.totalTax).toBeCloseTo(765, 2);
  });
});

describe("simple W2-only income ($75,000 SINGLE 2024)", () => {
  const result = computeAnnualTax(income({ w2Wages: 75000 }), "SINGLE", null, 2024);

  it("computes correct AGI", () => {
    expect(result.agi).toBe(75000);
  });

  it("computes correct taxable income (AGI minus standard deduction)", () => {
    // 75000 - 14600 = 60400
    expect(result.taxableIncome).toBe(60400);
  });

  it("computes correct federal income tax", () => {
    // 10% bracket: 11600 * 0.10 = 1160 12% bracket: (47150 - 11600) * 0.12 = 35550 * 0.12 =
    // 4266 22% bracket: (60400 - 47150) * 0.22 = 13250 * 0.22 = 2915 Total: 1160 + 4266 + 2915
    // = 8341
    expect(result.federalIncomeTax).toBeCloseTo(8341, 2);
  });

  it("computes correct FICA tax", () => {
    // SS: 75000 * 0.062 = 4650 Medicare: 75000 * 0.0145 = 1087.50 Total FICA: 5737.50
    expect(result.ficaTax).toBeCloseTo(5737.50, 2);
  });

  it("computes correct total tax", () => {
    // 8341 + 5737.50 = 14078.50
    expect(result.totalTax).toBeCloseTo(14078.50, 2);
  });

  it("has no SE tax, NIIT, or state tax", () => {
    expect(result.selfEmploymentTax).toBe(0);
    expect(result.niit).toBe(0);
    expect(result.stateTax).toBe(0);
  });

  it("reports the correct marginal rate (22%)", () => {
    // taxable income 60400 is in the 47150-100525 bracket (22%)
    expect(result.marginalFederalRate).toBe(0.22);
  });
});

describe("W2 income in 35% bracket ($275,000 SINGLE 2024)", () => {
  const result = computeAnnualTax(income({ w2Wages: 275000 }), "SINGLE", null, 2024);

  it("has taxable income in the 35% bracket", () => {
    // 275000 - 14600 = 260400, which is above 243725 (start of 35% bracket)
    expect(result.taxableIncome).toBe(260400);
  });

  it("reports marginal rate of 0.35", () => {
    expect(result.marginalFederalRate).toBe(0.35);
  });

  it("computes correct federal income tax", () => {
    // 10%: 11600 * 0.10 = 1160 12%: (47150-11600) * 0.12 = 4266 22%: (100525-47150) * 0.22 =
    // 11742.50 24%: (191950-100525) * 0.24 = 21942 32%: (243725-191950) * 0.32 = 16568 35%:
    // (260400-243725) * 0.35 = 5836.25 Total: 1160 + 4266 + 11742.50 + 21942 + 16568 + 5836.25
    // = 61514.75
    expect(result.federalIncomeTax).toBeCloseTo(61514.75, 2);
  });

  it("applies Additional Medicare Tax on wages above $200k", () => {
    // SS: min(275000, 168600) * 0.062 = 168600 * 0.062 = 10453.20 Medicare: 275000 * 0.0145 =
    // 3987.50 Additional Medicare: (275000 - 200000) * 0.009 = 675 Total FICA: 10453.20 +
    // 3987.50 + 675 = 15115.70
    expect(result.ficaTax).toBeCloseTo(15115.70, 2);
  });
});

describe("self-employment income ($100,000 SINGLE 2024)", () => {
  const result = computeAnnualTax(income({ selfEmploymentIncome: 100000 }), "SINGLE", null, 2024);

  it("computes SE tax on 92.35% of SE income", () => {
    // SE taxable = 100000 * 0.9235 = 92350 SS tax: min(92350, 168600) * 0.124 = 92350 * 0.124
    // = 11451.40 Medicare: 92350 * 0.029 = 2678.15 Total SE tax: 11451.40 + 2678.15 = 14129.55
    expect(result.selfEmploymentTax).toBeCloseTo(14129.55, 2);
  });

  it("deducts 50% of SE tax from gross income to compute AGI", () => {
    // SE tax = 14129.55 AGI = 100000 - (14129.55 * 0.5) = 100000 - 7064.775 = 92935.225
    expect(result.agi).toBeCloseTo(92935.23, 0);
  });

  it("computes taxable income after standard deduction and QBI", () => {
    expect(result.taxableIncome).toBeCloseTo(62668.18, 0);
    expect(result.qbiDeduction.deduction).toBeCloseTo(15667.045, 2);
  });

  it("has zero FICA (not W2 income)", () => {
    expect(result.ficaTax).toBe(0);
  });
});

describe("long-term capital gains", () => {
  it("applies 0% rate when gains fill the 0% bracket (no ordinary income)", () => {
    // $30,000 LTCG SINGLE — std ded = 14600, taxable = 15400 CG bracket: 0-47025 at 0% => all
    // gains taxed at 0%
    const result = computeAnnualTax(income({ longTermCapitalGains: 30000 }), "SINGLE", null, 2024);
    expect(result.taxableIncome).toBe(15400);
    expect(result.federalIncomeTax).toBe(0);
  });

  it("applies 15% rate on gains exceeding the 0% bracket", () => {
    // $80,000 LTCG SINGLE — std ded = 14600, taxable = 65400 Ordinary taxable = max(0, 65400 -
    // 80000) = 0 (all LTCG) LTCG taxable = min(80000, 65400) = 65400 0% bracket: 0-47025, so
    // 47025 * 0.00 = 0 15% bracket: (65400 - 47025) * 0.15 = 18375 * 0.15 = 2756.25
    const result = computeAnnualTax(income({ longTermCapitalGains: 80000 }), "SINGLE", null, 2024);
    expect(result.taxableIncome).toBe(65400);
    expect(result.federalIncomeTax).toBeCloseTo(2756.25, 2);
  });

  it("stacks LTCG on top of ordinary income", () => {
    const result = computeAnnualTax(
      income({ w2Wages: 50000, longTermCapitalGains: 30000 }),
      "SINGLE",
      null,
      2024,
    );
    expect(result.taxableIncome).toBe(65400);
    expect(result.federalIncomeTax).toBeCloseTo(6772.25, 2);
  });
});

describe("NIIT (Net Investment Income Tax)", () => {
  it("applies 3.8% NIIT when AGI exceeds threshold", () => {
    const result = computeAnnualTax(
      income({ w2Wages: 300000, investmentIncome: 50000 }),
      "SINGLE",
      null,
      2024,
    );
    expect(result.niit).toBeCloseTo(1900, 2);
  });

  // 9. NIIT does not trigger below threshold
  it("does not apply NIIT when AGI is below threshold", () => {
    const result = computeAnnualTax(
      income({ w2Wages: 150000, investmentIncome: 30000 }),
      "SINGLE",
      null,
      2024,
    );
    expect(result.niit).toBe(0);
  });

  it("uses MFJ threshold ($250k) for married filing jointly", () => {
    const result = computeAnnualTax(
      income({ w2Wages: 200000, investmentIncome: 40000 }),
      "MARRIED_FILING_JOINTLY",
      null,
      2024,
    );
    expect(result.niit).toBe(0);
  });

  it("includes rental income and capital gains in net investment income", () => {
    const result = computeAnnualTax(
      income({
        w2Wages: 250000,
        rentalIncome: 20000,
        shortTermCapitalGains: 10000,
        longTermCapitalGains: 20000,
      }),
      "SINGLE",
      null,
      2024,
    );
    expect(result.niit).toBeCloseTo(1900, 2);
  });
});

describe("Social Security benefits taxation", () => {
  it("0% taxable when provisional income is below the low threshold", () => {
    // $10,000 SS benefits + $10,000 pension, SINGLE 2024 Provisional income = 10000 +
    // 10000*0.5 = 15000 Threshold low = 25000 => 15000 < 25000 => 0% taxable AGI = 10000 + 0
    // (taxable SS) = 10000
    const result = computeAnnualTax(
      income({ pensionIncome: 10000, socialSecurityBenefits: 10000 }),
      "SINGLE",
      null,
      2024,
    );
    // Taxable SS = 0, so AGI = just pension
    expect(result.agi).toBe(10000);
  });

  it("50% taxable when provisional income is between low and high thresholds", () => {
    // $30,000 SS benefits + $15,000 pension, SINGLE 2024 Provisional income = 15000 +
    // 30000*0.5 = 30000 Low = 25000, High = 34000 => between thresholds Taxable SS =
    // min((30000 - 25000)*0.5, 30000*0.5) = min(2500, 15000) = 2500 AGI = 15000 + 2500 = 17500
    const result = computeAnnualTax(
      income({ pensionIncome: 15000, socialSecurityBenefits: 30000 }),
      "SINGLE",
      null,
      2024,
    );
    expect(result.agi).toBeCloseTo(17500, 2);
  });

  it("up to 85% taxable when provisional income exceeds high threshold", () => {
    // $30,000 SS benefits + $50,000 pension, SINGLE 2024 Provisional income = 50000 +
    // 30000*0.5 = 65000 Low = 25000, High = 34000 => above high base = min((34000 -
    // 25000)*0.5, 30000*0.5) = min(4500, 15000) = 4500 excess = min((65000 - 34000)*0.85,
    // 30000*0.85 - 4500) = min(26350, 21000) = 21000 Taxable SS = 4500 + 21000 = 25500 AGI =
    // 50000 + 25500 = 75500
    const result = computeAnnualTax(
      income({ pensionIncome: 50000, socialSecurityBenefits: 30000 }),
      "SINGLE",
      null,
      2024,
    );
    expect(result.agi).toBeCloseTo(75500, 2);
  });

  // 11. MFS always 85% taxable
  it("MFS always taxes 85% of SS benefits", () => {
    // $20,000 SS benefits + $5,000 pension, MFS 2024 MFS with thresholds low=0, high=0 =>
    // always 85% Taxable SS = 20000 * 0.85 = 17000 AGI = 5000 + 17000 = 22000
    const result = computeAnnualTax(
      income({ pensionIncome: 5000, socialSecurityBenefits: 20000 }),
      "MARRIED_FILING_SEPARATELY",
      null,
      2024,
    );
    expect(result.agi).toBeCloseTo(22000, 2);
  });
});

describe("state income tax", () => {
  // 12. No income tax state (TX)
  it("TX (no income tax) produces stateTax = 0", () => {
    const result = computeAnnualTax(income({ w2Wages: 100000 }), "SINGLE", "TX", 2024);
    expect(result.stateTax).toBe(0);
  });

  // 13. Flat state tax (IL)
  it("IL (flat 4.95%, no std deduction) calculates correctly", () => {
    const result = computeAnnualTax(income({ w2Wages: 100000 }), "SINGLE", "IL", 2024);
    expect(result.stateTax).toBeCloseTo(4950, 2);
  });

  // 14. Progressive state tax (CA)
  it("CA (progressive, TY2025: std deduction $5,706, exemption credit $153) produces the law's tax", () => {
    const result = computeAnnualTax(income({ w2Wages: 100000 }), "SINGLE", "CA", 2025);
    expect(result.stateTax).toBeCloseTo(5054.98, 2);
    expect(result.stateTax).toBeGreaterThan(0);
  });

  it("NY (progressive, std deduction $8,000) produces correct tax", () => {
    const result = computeAnnualTax(income({ w2Wages: 100000 }), "SINGLE", "NY", 2024);
    expect(result.stateTax).toBeCloseTo(4951.75, 0);
  });

  // 15. Null stateCode
  it("null stateCode produces stateTax = 0", () => {
    const result = computeAnnualTax(income({ w2Wages: 100000 }), "SINGLE", null, 2024);
    expect(result.stateTax).toBe(0);
  });

  it("unknown stateCode produces stateTax = 0", () => {
    const result = computeAnnualTax(income({ w2Wages: 100000 }), "SINGLE", "ZZ", 2024);
    expect(result.stateTax).toBe(0);
  });
});

describe("future tax year inflation", () => {
  it("inflates standard deduction and brackets for taxYear > 2024", () => {
    const base = computeAnnualTax(income({ w2Wages: 75000 }), "SINGLE", null, 2024);
    const future = computeAnnualTax(income({ w2Wages: 75000 }), "SINGLE", null, 2026);

    // With inflation, brackets and std deduction are higher, so taxable income is lower, and
    // federal tax should be lower.
    expect(future.taxableIncome).toBeLessThan(base.taxableIncome);
    expect(future.federalIncomeTax).toBeLessThan(base.federalIncomeTax);
  });

  it("uses actual 2025 standard deduction (not CPI-inflated)", () => {
    const result = computeAnnualTax(income({ w2Wages: 75000 }), "SINGLE", null, 2025);
    expect(result.taxableIncome).toBe(75000 - 15750);
  });

  it("uses the published 2026 deduction, at any CPI rate", () => {
    // 2026 SINGLE standard deduction = $16,100
    const result = computeAnnualTax(income({ w2Wages: 75000 }), "SINGLE", null, 2026);
    expect(result.taxableIncome).toBe(75000 - 16100);
    const at5 = computeAnnualTax(income({ w2Wages: 75000 }), "SINGLE", null, 2026, 0.05);
    expect(at5.taxableIncome).toBe(75000 - 16100);
  });

  it("allows custom CPI rate for years beyond 2026", () => {
    // 2025 has known data, so custom CPI is ignored for 2025
    const result2025 = computeAnnualTax(income({ w2Wages: 75000 }), "SINGLE", null, 2025, 0.05);
    expect(result2025.taxableIncome).toBe(75000 - 15750); // actual 2025 data, CPI irrelevant

    // 2027 with 5% CPI: std deduction = 16,100 × 1.05 = 16,905 (from the 2026 row)
    const result2027 = computeAnnualTax(income({ w2Wages: 75000 }), "SINGLE", null, 2027, 0.05);
    expect(result2027.taxableIncome).toBe(75000 - 16905);
  });

  it("2025 Single $75K W-2 tax matches hand-calculated value", () => {
    // 2025 SINGLE brackets: 10% → $11,925, 12% → $48,475, 22% → $103,350
    // Standard deduction: $15,750 (OBBBA)
    // Taxable income: $75,000 - $15,750 = $59,250
    // Federal tax:
    //   10%: $11,925 * 0.10 = $1,192.50
    //   12%: ($48,475 - $11,925) * 0.12 = $36,550 * 0.12 = $4,386.00
    //   22%: ($59,250 - $48,475) * 0.22 = $10,775 * 0.22 = $2,370.50
    //   Total: $1,192.50 + $4,386.00 + $2,370.50 = $7,949.00
    const result = computeAnnualTax(income({ w2Wages: 75000 }), "SINGLE", null, 2025);
    expect(result.taxableIncome).toBe(59250);
    expect(result.federalIncomeTax).toBeCloseTo(7949, 0);
    expect(result.marginalFederalRate).toBe(0.22);
  });

  it("2025 MFJ $200K W-2 tax matches hand-calculated value", () => {
    // 2025 MFJ brackets: 10% → $23,850, 12% → $96,950, 22% → $206,700
    // Standard deduction: $31,500 (OBBBA)
    // Taxable income: $200,000 - $31,500 = $168,500
    // Federal tax:
    //   10%: $23,850 * 0.10 = $2,385.00
    //   12%: ($96,950 - $23,850) * 0.12 = $73,100 * 0.12 = $8,772.00
    //   22%: ($168,500 - $96,950) * 0.22 = $71,550 * 0.22 = $15,741.00
    //   Total: $2,385.00 + $8,772.00 + $15,741.00 = $26,898.00
    const result = computeAnnualTax(income({ w2Wages: 200000 }), "MARRIED_FILING_JOINTLY", null, 2025);
    expect(result.taxableIncome).toBe(168500);
    expect(result.federalIncomeTax).toBeCloseTo(26898, 0);
    expect(result.marginalFederalRate).toBe(0.22);
  });

  it("2025 uses actual SS wage base of $176,100", () => {
    // 2025 SS wage base = $176,100 (not CPI-inflated from 2024's $168,600)
    const result = computeAnnualTax(income({ w2Wages: 200000 }), "SINGLE", null, 2025);
    // FICA SS: min(200000, 176100) * 0.062 = 176100 * 0.062 = 10918.20 FICA Medicare: 200000 *
    // 0.0145 = 2900 Total FICA: 10918.20 + 2900 = 13818.20
    expect(result.ficaTax).toBeCloseTo(13818.2, 0);
  });
});

describe("Additional Medicare Tax", () => {
  it("applies 0.9% on W2 wages above $200k for SINGLE", () => {
    const result = computeAnnualTax(income({ w2Wages: 250000 }), "SINGLE", null, 2024);
    expect(result.ficaTax).toBeCloseTo(14528.20, 2);
  });

  it("does not apply Additional Medicare Tax below threshold", () => {
    const result = computeAnnualTax(income({ w2Wages: 180000 }), "SINGLE", null, 2024);
    expect(result.ficaTax).toBeCloseTo(13063.20, 2);
  });

  it("uses $250k threshold for MFJ", () => {
    const result = computeAnnualTax(income({ w2Wages: 300000 }), "MARRIED_FILING_JOINTLY", null, 2024);
    expect(result.ficaTax).toBeCloseTo(15253.20, 2);
  });
});

describe("effective rate calculations", () => {
  it("computes effective rates as ratios of total gross income", () => {
    const result = computeAnnualTax(income({ w2Wages: 100000 }), "SINGLE", null, 2024);

    // totalGross = grossIncome + SS benefits + roth = 100000 + 0 + 0 = 100000
    // effectiveFederalRate = (federalIncomeTax + additionalMedicareTax + seTax + niit) /
    // totalGross Note: regular FICA (SS + Medicare) is excluded — it's a payroll tax, not on
    // Form 1040
    const expectedFedRate =
      (result.federalIncomeTax + result.additionalMedicareTax + result.selfEmploymentTax + result.niit) / 100000;
    expect(result.effectiveFederalRate).toBeCloseTo(expectedFedRate, 6);

    expect(result.effectiveStateRate).toBe(0);
    expect(result.effectiveTotalRate).toBeCloseTo(result.totalIncomeTaxBurden / 100000, 6);
  });

  it("includes SS benefits and Roth in total gross for rate calculations", () => {
    // $50,000 pension + $20,000 SS + $10,000 Roth, SINGLE totalGross = grossIncome + 20000 +
    // 10000 grossIncome includes pension + taxable SS (not the full SS)
    const result = computeAnnualTax(
      income({ pensionIncome: 50000, socialSecurityBenefits: 20000, rothWithdrawals: 10000 }),
      "SINGLE",
      null,
      2024,
    );

    // totalGross should include full SS benefits and Roth withdrawals in denominator This
    // means effective rate is lower than if only taxable income were in the denominator
    expect(result.effectiveTotalRate).toBeGreaterThan(0);
    expect(result.effectiveTotalRate).toBeLessThan(1);
  });
});

describe("self-employment and W2 wage base interaction", () => {
  it("reduces SE SS tax when W2 wages partially fill the SS wage base", () => {
    const result = computeAnnualTax(
      income({ w2Wages: 150000, selfEmploymentIncome: 50000 }),
      "SINGLE",
      null,
      2024,
    );
    expect(result.selfEmploymentTax).toBeCloseTo(3645.48, 0);
  });

  it("has zero SE SS tax when W2 wages exceed the wage base", () => {
    const result = computeAnnualTax(
      income({ w2Wages: 200000, selfEmploymentIncome: 30000 }),
      "SINGLE",
      null,
      2024,
    );
    expect(result.selfEmploymentTax).toBeCloseTo(803.45, 0);
  });
});

describe("Roth withdrawals", () => {
  it("are not included in AGI or taxable income", () => {
    const withRoth = computeAnnualTax(
      income({ w2Wages: 50000, rothWithdrawals: 20000 }),
      "SINGLE",
      null,
      2024,
    );
    const withoutRoth = computeAnnualTax(
      income({ w2Wages: 50000 }),
      "SINGLE",
      null,
      2024,
    );
    expect(withRoth.agi).toBe(withoutRoth.agi);
    expect(withRoth.taxableIncome).toBe(withoutRoth.taxableIncome);
    expect(withRoth.federalIncomeTax).toBe(withoutRoth.federalIncomeTax);
  });
});

describe("Married Filing Jointly", () => {
  it("uses MFJ standard deduction ($29,200)", () => {
    const result = computeAnnualTax(income({ w2Wages: 75000 }), "MARRIED_FILING_JOINTLY", null, 2024);
    expect(result.taxableIncome).toBe(45800);
  });

  it("uses MFJ brackets (wider than SINGLE)", () => {
    const result = computeAnnualTax(income({ w2Wages: 75000 }), "MARRIED_FILING_JOINTLY", null, 2024);
    expect(result.federalIncomeTax).toBeCloseTo(5032, 2);
  });
});

describe("itemized deductions", () => {
  it("uses standard deduction when no itemized data provided", () => {
    const result = computeAnnualTax(income({ w2Wages: 100000 }), "SINGLE", null, 2024);
    expect(result.deductionMethod).toBe("standard");
    expect(result.deductionAmount).toBe(14600);
    expect(result.itemizedTotal).toBeNull();
  });

  it("uses itemized when total exceeds standard deduction", () => {
    const result = computeAnnualTax(
      income({
        w2Wages: 100000,
        itemizedDeductions: {
          mortgageInterest: 12000,
          saltPaid: 8000,
          charitableGiving: 3000,
          medicalExpenses: 0,
          otherItemized: 0,
        },
      }),
      "SINGLE",
      null,
      2024,
    );
    // Itemized total: 12000 + 8000 + 3000 = 23000 > standard $14,600
    expect(result.deductionMethod).toBe("itemized");
    expect(result.deductionAmount).toBe(23000);
    expect(result.itemizedTotal).toBe(23000);
    expect(result.taxableIncome).toBe(100000 - 23000);
  });

  it("uses standard when itemized total is lower", () => {
    const result = computeAnnualTax(
      income({
        w2Wages: 100000,
        itemizedDeductions: {
          mortgageInterest: 5000,
          saltPaid: 3000,
          charitableGiving: 1000,
          medicalExpenses: 0,
          otherItemized: 0,
        },
      }),
      "SINGLE",
      null,
      2024,
    );
    // Itemized total: 5000 + 3000 + 1000 = 9000 < standard $14,600
    expect(result.deductionMethod).toBe("standard");
    expect(result.deductionAmount).toBe(14600);
    expect(result.itemizedTotal).toBe(9000);
  });

  it("caps SALT at $10,000 for SINGLE", () => {
    const result = computeAnnualTax(
      income({
        w2Wages: 200000,
        itemizedDeductions: {
          mortgageInterest: 15000,
          saltPaid: 25000, // over $10K cap
          charitableGiving: 5000,
          medicalExpenses: 0,
          otherItemized: 0,
        },
      }),
      "SINGLE",
      null,
      2024,
    );
    // SALT capped at $10K: 15000 + 10000 + 5000 = 30000
    expect(result.itemizedTotal).toBe(30000);
    expect(result.deductionMethod).toBe("itemized");
  });

  it("caps SALT at $5,000 for MFS", () => {
    const result = computeAnnualTax(
      income({
        w2Wages: 200000,
        itemizedDeductions: {
          mortgageInterest: 15000,
          saltPaid: 25000,
          charitableGiving: 5000,
          medicalExpenses: 0,
          otherItemized: 0,
        },
      }),
      "MARRIED_FILING_SEPARATELY",
      null,
      2024,
    );
    // SALT capped at $5K: 15000 + 5000 + 5000 = 25000
    expect(result.itemizedTotal).toBe(25000);
  });

  it("applies 7.5% AGI floor to medical expenses", () => {
    const result = computeAnnualTax(
      income({
        w2Wages: 100000,
        itemizedDeductions: {
          mortgageInterest: 10000,
          saltPaid: 5000,
          charitableGiving: 0,
          medicalExpenses: 15000, // 7.5% of $100K AGI = $7,500 floor
          otherItemized: 0,
        },
      }),
      "SINGLE",
      null,
      2024,
    );
    // Medical deductible: 15000 - 7500 = 7500 Total: 10000 + 5000 + 7500 = 22500
    expect(result.itemizedTotal).toBe(22500);
    expect(result.deductionMethod).toBe("itemized");
  });

  it("medical expenses below 7.5% AGI floor are not deductible", () => {
    const result = computeAnnualTax(
      income({
        w2Wages: 100000,
        itemizedDeductions: {
          mortgageInterest: 5000,
          saltPaid: 3000,
          charitableGiving: 0,
          medicalExpenses: 5000, // below $7,500 floor
          otherItemized: 0,
        },
      }),
      "SINGLE",
      null,
      2024,
    );
    // Medical: 5000 - 7500 = 0 (below floor) Total: 5000 + 3000 + 0 = 8000
    expect(result.itemizedTotal).toBe(8000);
  });
});
