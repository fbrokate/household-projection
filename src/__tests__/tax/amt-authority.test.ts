/**
 * IRS Form 6251 Authority Tests — Alternative Minimum Tax, Tax Year 2024
 *
 * Hand-calculated verification of computeAMT against IRS parameters.
 */

import { describe, it, expect } from "vitest";
import { computeAMT, type AMTInput } from "../../tax/amt.js";

/** Build AMTInput from a partial, defaulting other fields to sensible zeros. */
function amtInput(overrides: Partial<AMTInput>): AMTInput {
  return {
    regularTaxableIncome: 0,
    regularTax: 0,
    saltDeducted: 0,
    stateRefundIncluded: 0,
    isoExerciseGains: 0,
    otherPreferenceItems: 0,
    deductionMethod: "standard",
    itemizedTotal: null,
    standardDeduction: 14600, // Single 2024 default
    filingStatus: "SINGLE",
    taxYear: 2024,
    ...overrides,
  };
}

describe("AMT Authority: Single $85K W-2, no ISO — no AMT exposure", () => {
  /**
   * Hand calculation:
   *   Regular taxable income = 85,000 - 14,600 = $70,400
   *   Standard deduction = $14,600
   *
   *   Regular federal tax (Single 2024):
   *     10% × $11,600                      = $1,160.00
   *     12% × ($47,150 - $11,600) = $35,550 = $4,266.00
   *     22% × ($70,400 - $47,150) = $23,250 = $5,115.00
   *     Total regular tax                   = $10,541.00
   *
   *   AMTI computation:
   *     Start with regularTaxableIncome     = $70,400
   *     + standard deduction (added back)   = $14,600
   *     + ISO gains                         = $0
   *     AMTI                                = $85,000
   *
   *   AMT exemption (Single 2024) = $85,700
   *   AMTI ($85,000) < exemption ($85,700)
   *   AMT base = max(0, 85,000 - 85,700) = $0
   *   Tentative minimum tax = $0
   *   AMT liability = max(0, 0 - 10,541) = $0
   */

  const result = computeAMT(
    amtInput({
      regularTaxableIncome: 70400,
      regularTax: 10541,
      standardDeduction: 14600,
      deductionMethod: "standard",
    }),
  );

  it("computes AMTI below exemption", () => {
    // 70,400 + 14,600 = 85,000
    expect(result.amti).toBe(85000);
  });

  it("applies full exemption (no phase-out)", () => {
    expect(result.amtExemption).toBe(85700);
    expect(result.amtExemptionAfterPhaseOut).toBe(85700);
  });

  it("has zero tentative minimum tax", () => {
    expect(result.tentativeMinimumTax).toBe(0);
  });

  it("has zero AMT liability", () => {
    expect(result.amtLiability).toBe(0);
    expect(result.isAMTTriggered).toBe(false);
  });
});

describe("AMT Authority: Single $200K W-2 + $90K ISO spread", () => {
  /**
   * Hand calculation:
   *   Regular taxable income = 200,000 - 14,600 = $185,400
   *
   *   Regular federal tax (Single 2024 on $185,400):
   *     10% × $11,600                          = $1,160.00
   *     12% × ($47,150 - $11,600)   = $35,550  = $4,266.00
   *     22% × ($100,525 - $47,150)  = $53,375  = $11,742.50
   *     24% × ($185,400 - $100,525) = $84,875  = $20,370.00
   *     Total regular tax                       = $37,538.50
   *
   *   AMTI computation:
   *     Start with regularTaxableIncome         = $185,400
   *     + standard deduction (added back)       = $14,600
   *     + ISO exercise gains                    = $90,000
   *     AMTI                                    = $290,000
   *
   *   AMT exemption (Single 2024) = $85,700
   *   Phase-out threshold = $609,350
   *   AMTI ($290,000) < threshold ($609,350) → no phase-out
   *   Exemption after phase-out = $85,700
   *
   *   AMT base = 290,000 - 85,700 = $204,300
   *   Rate breakpoint (Single 2024) = $232,600
   *   $204,300 < $232,600 → all at 26%
   *   Tentative minimum tax = 204,300 × 0.26 = $53,118.00
   *
   * AMT liability = max(0, 53,118 - 37,538.50) = $15,579.50
   */

  const result = computeAMT(
    amtInput({
      regularTaxableIncome: 185400,
      regularTax: 37538.5,
      standardDeduction: 14600,
      deductionMethod: "standard",
      isoExerciseGains: 90000,
    }),
  );

  it("computes AMTI correctly", () => {
    // 185,400 + 14,600 + 90,000 = 290,000
    expect(result.amti).toBe(290000);
  });

  it("applies full exemption (below phase-out threshold)", () => {
    expect(result.amtExemption).toBe(85700);
    expect(result.amtExemptionAfterPhaseOut).toBe(85700);
  });

  it("computes tentative minimum tax at 26%", () => {
    // AMT base = 290,000 - 85,700 = 204,300 204,300 × 0.26 = 53,118
    expect(result.tentativeMinimumTax).toBeCloseTo(53118, -2);
  });

  it("triggers AMT", () => {
    // 53,118 - 37,538.50 = 15,579.50
    expect(result.amtLiability).toBeCloseTo(15579.5, -2);
    expect(result.isAMTTriggered).toBe(true);
  });
});

describe("AMT Authority: Single $150K W-2 + $500K ISO spread — large AMT", () => {
  /**
   * Hand calculation:
   *   Regular taxable income = 150,000 - 14,600 = $135,400
   *
   *   Regular federal tax (Single 2024 on $135,400):
   *     10% × $11,600                          = $1,160.00
   *     12% × ($47,150 - $11,600)   = $35,550  = $4,266.00
   *     22% × ($100,525 - $47,150)  = $53,375  = $11,742.50
   *     24% × ($135,400 - $100,525) = $34,875  = $8,370.00
   *     Total regular tax                       = $25,538.50
   *
   *   AMTI computation:
   *     regularTaxableIncome                    = $135,400
   *     + standard deduction                    = $14,600
   *     + ISO exercise gains                    = $500,000
   *     AMTI                                    = $650,000
   *
   *   AMT exemption phase-out:
   *     Base exemption (Single 2024) = $85,700
   *     Phase-out threshold = $609,350
   *     AMTI ($650,000) > threshold ($609,350)
   *     Reduction = (650,000 - 609,350) × 0.25 = 40,650 × 0.25 = $10,162.50
   *     Exemption after phase-out = 85,700 - 10,162.50 = $75,537.50
   *
   *   AMT base = 650,000 - 75,537.50 = $574,462.50
   *   Rate breakpoint = $232,600
   *   $574,462.50 > $232,600 → two-rate computation
   *   Tax = 232,600 × 0.26 + (574,462.50 - 232,600) × 0.28
   *       = 60,476 + 341,862.50 × 0.28
   *       = 60,476 + 95,721.50
   *       = $156,197.50
   *
   * AMT liability = max(0, 156,197.50 - 25,538.50) = $130,659.00
   */

  const result = computeAMT(
    amtInput({
      regularTaxableIncome: 135400,
      regularTax: 25538.5,
      standardDeduction: 14600,
      deductionMethod: "standard",
      isoExerciseGains: 500000,
    }),
  );

  it("computes AMTI correctly", () => {
    // 135,400 + 14,600 + 500,000 = 650,000
    expect(result.amti).toBe(650000);
  });

  it("partially phases out the exemption", () => {
    expect(result.amtExemption).toBe(85700);
    // 85,700 - 10,162.50 = 75,537.50
    expect(result.amtExemptionAfterPhaseOut).toBeCloseTo(75537.5, -2);
  });

  it("computes tentative minimum tax using both 26% and 28% rates", () => {
    // 60,476 + 95,721.50 = 156,197.50
    expect(result.tentativeMinimumTax).toBeCloseTo(156197.5, -2);
  });

  it("triggers substantial AMT liability", () => {
    // 156,197.50 - 25,538.50 = 130,659
    expect(result.amtLiability).toBeCloseTo(130659, -2);
    expect(result.isAMTTriggered).toBe(true);
  });
});

describe("AMT Authority: MFJ $300K W-2 + $200K ISO spread", () => {
  /**
   * Hand calculation:
   *   Regular taxable income = 300,000 - 29,200 = $270,800
   *   Standard deduction (MFJ 2024) = $29,200
   *
   *   Regular federal tax (MFJ 2024 on $270,800):
   *     10% × $23,200                         = $2,320.00
   *     12% × ($94,300 - $23,200)  = $71,100  = $8,532.00
   *     22% × ($201,050 - $94,300) = $106,750 = $23,485.00
   *     24% × ($270,800 - $201,050)= $69,750  = $16,740.00
   *     Total regular tax                      = $51,077.00
   *
   *   AMTI computation:
   *     regularTaxableIncome                   = $270,800
   *     + standard deduction (added back)      = $29,200
   *     + ISO exercise gains                   = $200,000
   *     AMTI                                   = $500,000
   *
   *   AMT exemption (MFJ 2024) = $133,300
   *   Phase-out threshold (MFJ 2024) = $1,218,700
   *   AMTI ($500,000) < threshold ($1,218,700) → no phase-out
   *   Exemption after phase-out = $133,300
   *
   *   AMT base = 500,000 - 133,300 = $366,700
   *   Rate breakpoint (MFJ 2024) = $232,600
   *   $366,700 > $232,600 → two-rate computation
   *   Tax = 232,600 × 0.26 + (366,700 - 232,600) × 0.28
   *       = 60,476 + 134,100 × 0.28
   *       = 60,476 + 37,548
   *       = $98,024.00
   *
   * AMT liability = max(0, 98,024 - 51,077) = $46,947.00
   */

  const result = computeAMT(
    amtInput({
      regularTaxableIncome: 270800,
      regularTax: 51077,
      standardDeduction: 29200,
      deductionMethod: "standard",
      isoExerciseGains: 200000,
      filingStatus: "MARRIED_FILING_JOINTLY",
    }),
  );

  it("computes AMTI correctly", () => {
    // 270,800 + 29,200 + 200,000 = 500,000
    expect(result.amti).toBe(500000);
  });

  it("uses MFJ exemption with no phase-out", () => {
    expect(result.amtExemption).toBe(133300);
    expect(result.amtExemptionAfterPhaseOut).toBe(133300);
  });

  it("computes tentative minimum tax using both rates", () => {
    // 60,476 + 37,548 = 98,024
    expect(result.tentativeMinimumTax).toBeCloseTo(98024, -2);
  });

  it("triggers AMT", () => {
    // 98,024 - 51,077 = 46,947
    expect(result.amtLiability).toBeCloseTo(46947, -2);
    expect(result.isAMTTriggered).toBe(true);
  });
});

describe("AMT Authority: Single $900K W-2 — exemption phase-out", () => {
  /**
   * Hand calculation:
   *   Regular taxable income = 900,000 - 14,600 = $885,400
   *
   *   Regular federal tax (Single 2024 on $885,400):
   *     10% × $11,600                          = $1,160.00
   *     12% × ($47,150 - $11,600)   = $35,550  = $4,266.00
   *     22% × ($100,525 - $47,150)  = $53,375  = $11,742.50
   *     24% × ($191,950 - $100,525) = $91,425  = $21,942.00
   *     32% × ($243,725 - $191,950) = $51,775  = $16,568.00
   *     35% × ($609,350 - $243,725) = $365,625 = $127,968.75
   *     37% × ($885,400 - $609,350) = $276,050 = $102,138.50
   *     Total regular tax                       = $285,785.75
   *
   *   AMTI computation:
   *     regularTaxableIncome                    = $885,400
   *     + standard deduction                    = $14,600
   *     + ISO gains                             = $0
   *     AMTI                                    = $900,000
   *
   *   AMT exemption phase-out:
   *     Base exemption (Single 2024) = $85,700
   *     Phase-out threshold = $609,350
   *     AMTI ($900,000) > threshold
   *     Reduction = (900,000 - 609,350) × 0.25 = 290,650 × 0.25 = $72,662.50
   *     Exemption after phase-out = 85,700 - 72,662.50 = $13,037.50
   *
   *   AMT base = 900,000 - 13,037.50 = $886,962.50
   *   Rate breakpoint = $232,600
   *   Tax = 232,600 × 0.26 + (886,962.50 - 232,600) × 0.28
   *       = 60,476 + 654,362.50 × 0.28
   *       = 60,476 + 183,221.50
   *       = $243,697.50
   *
   *   AMT liability = max(0, 243,697.50 - 285,785.75) = $0
   */

  const result = computeAMT(
    amtInput({
      regularTaxableIncome: 885400,
      regularTax: 285785.75,
      standardDeduction: 14600,
      deductionMethod: "standard",
      isoExerciseGains: 0,
    }),
  );

  it("computes AMTI correctly", () => {
    expect(result.amti).toBe(900000);
  });

  it("phases out the exemption substantially", () => {
    expect(result.amtExemption).toBe(85700);
    // 85,700 - 72,662.50 = 13,037.50
    expect(result.amtExemptionAfterPhaseOut).toBeCloseTo(13037.5, -2);
  });

  it("computes tentative minimum tax with phased-out exemption", () => {
    // 60,476 + 183,221.50 = 243,697.50
    expect(result.tentativeMinimumTax).toBeCloseTo(243697.5, -2);
  });

  it("does NOT trigger AMT (regular tax exceeds tentative minimum)", () => {
    // 243,697.50 - 285,785.75 < 0 → AMT = 0
    expect(result.amtLiability).toBe(0);
    expect(result.isAMTTriggered).toBe(false);
  });
});

describe("AMT Authority: Zero W-2 income with $120K ISO spread", () => {
  /**
   * Hand calculation:
   *   Regular taxable income = $0 (no wages, standard deduction covers it)
   *   Regular tax = $0
   *
   *   AMTI computation:
   *     regularTaxableIncome                    = $0
   *     + standard deduction (added back)       = $14,600
   *     + ISO exercise gains                    = $120,000
   *     AMTI                                    = $134,600
   *
   *   AMT exemption (Single 2024) = $85,700
   *   Phase-out threshold = $609,350
   *   AMTI ($134,600) < threshold → no phase-out
   *   Exemption after phase-out = $85,700
   *
   *   AMT base = 134,600 - 85,700 = $48,900
   *   Rate breakpoint = $232,600
   *   $48,900 < $232,600 → all at 26%
   *   Tentative minimum tax = 48,900 × 0.26 = $12,714.00
   *
   * AMT liability = max(0, 12,714 - 0) = $12,714.00
   */

  const result = computeAMT(
    amtInput({
      regularTaxableIncome: 0,
      regularTax: 0,
      standardDeduction: 14600,
      deductionMethod: "standard",
      isoExerciseGains: 120000,
    }),
  );

  it("computes AMTI from ISO spread and standard deduction add-back", () => {
    // 0 + 14,600 + 120,000 = 134,600
    expect(result.amti).toBe(134600);
  });

  it("applies full exemption (below phase-out)", () => {
    expect(result.amtExemption).toBe(85700);
    expect(result.amtExemptionAfterPhaseOut).toBe(85700);
  });

  it("computes tentative minimum tax at 26%", () => {
    // 48,900 × 0.26 = 12,714
    expect(result.tentativeMinimumTax).toBeCloseTo(12714, -2);
  });

  it("triggers AMT (no regular tax to offset)", () => {
    expect(result.amtLiability).toBeCloseTo(12714, -2);
    expect(result.isAMTTriggered).toBe(true);
  });
});

describe("AMT Authority: Single $200K W-2, zero ISO spread — edge case", () => {
  /**
   * Hand calculation:
   *   Regular taxable income = 200,000 - 14,600 = $185,400
   *
   *   Regular federal tax (Single 2024 on $185,400):
   *     10% × $11,600                          = $1,160.00
   *     12% × ($47,150 - $11,600)   = $35,550  = $4,266.00
   *     22% × ($100,525 - $47,150)  = $53,375  = $11,742.50
   *     24% × ($185,400 - $100,525) = $84,875  = $20,370.00
   *     Total regular tax                       = $37,538.50
   *
   *   AMTI computation:
   *     regularTaxableIncome                    = $185,400
   *     + standard deduction                    = $14,600
   *     + ISO gains                             = $0
   *     AMTI                                    = $200,000
   *
   *   AMT exemption (Single 2024) = $85,700
   *   Phase-out threshold = $609,350
   *   AMTI ($200,000) < threshold → no phase-out
   *
   *   AMT base = 200,000 - 85,700 = $114,300
   *   Rate breakpoint = $232,600
   *   $114,300 < $232,600 → all at 26%
   *   Tentative minimum tax = 114,300 × 0.26 = $29,718.00
   *
   *   AMT liability = max(0, 29,718 - 37,538.50) = $0
   *   (Regular tax exceeds tentative minimum — no AMT)
   */

  const result = computeAMT(
    amtInput({
      regularTaxableIncome: 185400,
      regularTax: 37538.5,
      standardDeduction: 14600,
      deductionMethod: "standard",
      isoExerciseGains: 0,
    }),
  );

  it("computes AMTI from standard deduction add-back only", () => {
    // 185,400 + 14,600 = 200,000
    expect(result.amti).toBe(200000);
  });

  it("applies full exemption", () => {
    expect(result.amtExemption).toBe(85700);
    expect(result.amtExemptionAfterPhaseOut).toBe(85700);
  });

  it("computes tentative minimum tax at 26%", () => {
    // 114,300 × 0.26 = 29,718
    expect(result.tentativeMinimumTax).toBeCloseTo(29718, -2);
  });

  it("does NOT trigger AMT (regular tax is higher)", () => {
    // 29,718 - 37,538.50 < 0 → AMT = 0
    expect(result.amtLiability).toBe(0);
    expect(result.isAMTTriggered).toBe(false);
  });
});
