/**
 * QBI (Section 199A) Authority Tests — Tax Year 2024
 *
 * Hand-verified against IRS Pub 535 / Form 8995 rules.
 */

import { describe, it, expect } from "vitest";
import { computeQBIDeduction, type QBIInput } from "../../tax/qbi-deduction.js";

function qbi(overrides: Partial<QBIInput>): QBIInput {
  return {
    qualifiedBusinessIncome: 0,
    qualifiedBusinessW2Wages: 0,
    isSSTB: false,
    taxableIncomeBeforeQBI: 0,
    netCapitalGain: 0, // required — no capital gain in these cases
    filingStatus: "SINGLE",
    taxYear: 2024,
    ...overrides,
  };
}

describe("QBI: zero income", () => {
  it("returns zero deduction for zero QBI", () => {
    const result = computeQBIDeduction(qbi({ qualifiedBusinessIncome: 0 }));
    expect(result.deduction).toBe(0);
    expect(result.basicAmount).toBe(0);
    expect(result.wasLimited).toBe(false);
  });

  it("returns zero deduction for negative QBI", () => {
    const result = computeQBIDeduction(qbi({ qualifiedBusinessIncome: -10000 }));
    expect(result.deduction).toBe(0);
  });
});

describe("QBI: below threshold (full deduction)", () => {
  it("Single filer, $100K QBI, $150K taxable income", () => {
    /**
     * Basic amount: $100,000 * 20% = $20,000 Taxable income $150K < threshold $191,950 → no
     * limitation Deduction = min($20,000, $150,000) = $20,000
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 100000,
      taxableIncomeBeforeQBI: 150000,
    }));
    expect(result.deduction).toBe(20000);
    expect(result.basicAmount).toBe(20000);
    expect(result.wasLimited).toBe(false);
    expect(result.phaseOutPercentage).toBe(0);
  });

  it("MFJ filer, $200K QBI, $350K taxable income", () => {
    /**
     * Basic amount: $200,000 * 20% = $40,000 Taxable income $350K < threshold $383,900 → no
     * limitation Deduction = min($40,000, $350,000) = $40,000
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 200000,
      taxableIncomeBeforeQBI: 350000,
      filingStatus: "MARRIED_FILING_JOINTLY",
    }));
    expect(result.deduction).toBe(40000);
    expect(result.wasLimited).toBe(false);
  });

  it("SSTB below threshold still gets full deduction", () => {
    /** Below threshold, SSTB status is irrelevant. Basic amount: $80,000 * 20% = $16,000 */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 80000,
      taxableIncomeBeforeQBI: 100000,
      isSSTB: true,
    }));
    expect(result.deduction).toBe(16000);
    expect(result.wasLimited).toBe(false);
  });

  it("deduction capped at 20% of taxable income when QBI is large", () => {
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 500000,
      taxableIncomeBeforeQBI: 50000,
    }));
    expect(result.deduction).toBe(10000);
  });
});

describe("QBI: SSTB in phase-out range", () => {
  it("Single SSTB at midpoint of phase-out ($216,950)", () => {
    /**
     * Phase-out range: $191,950 - $241,950 (width $50,000) Phase-out %: ($216,950 - $191,950)
     * / $50,000 = $25,000 / $50,000 = 50% QBI: $100,000 Reduced QBI: $100,000 * (1 - 0.5) =
     * $50,000 Reduced deduction: $50,000 * 20% = $10,000 Taxable income $216,950 > $10,000, so
     * deduction = $10,000
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 100000,
      taxableIncomeBeforeQBI: 216950,
      isSSTB: true,
    }));
    expect(result.deduction).toBeCloseTo(10000, 0);
    expect(result.wasLimited).toBe(true);
    expect(result.phaseOutPercentage).toBeCloseTo(0.5, 4);
  });

  it("MFJ SSTB at 25% through phase-out ($408,900)", () => {
    /**
     * Phase-out range: $383,900 - $483,900 (width $100,000) Phase-out %: ($408,900 - $383,900)
     * / $100,000 = $25,000 / $100,000 = 25% QBI: $200,000 Reduced QBI: $200,000 * (1 - 0.25) =
     * $150,000 Reduced deduction: $150,000 * 20% = $30,000
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 200000,
      taxableIncomeBeforeQBI: 408900,
      filingStatus: "MARRIED_FILING_JOINTLY",
      isSSTB: true,
    }));
    expect(result.deduction).toBeCloseTo(30000, 0);
    expect(result.wasLimited).toBe(true);
    expect(result.phaseOutPercentage).toBeCloseTo(0.25, 4);
  });
});

describe("QBI: SSTB above phase-out (fully excluded)", () => {
  it("Single SSTB at $241,950 — exactly at upper threshold", () => {
    /**
     * Taxable income $241,950 >= upper threshold $241,950 SSTB: fully phased out → deduction =
     * $0
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 100000,
      qualifiedBusinessW2Wages: 100000,
      taxableIncomeBeforeQBI: 241950,
      isSSTB: true,
    }));
    expect(result.deduction).toBe(0);
    expect(result.wasLimited).toBe(true);
    expect(result.phaseOutPercentage).toBe(1);
  });

  it("MFJ SSTB at $500,000 — well above phase-out", () => {
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 300000,
      qualifiedBusinessW2Wages: 200000,
      taxableIncomeBeforeQBI: 500000,
      filingStatus: "MARRIED_FILING_JOINTLY",
      isSSTB: true,
    }));
    expect(result.deduction).toBe(0);
    expect(result.wasLimited).toBe(true);
    expect(result.phaseOutPercentage).toBe(1);
  });
});

describe("QBI: non-SSTB above phase-out (W-2 wage limitation)", () => {
  it("W-2 wages sufficient — deduction = 20% of QBI", () => {
    /**
     * Above $241,950 for single, non-SSTB: Basic amount: $100,000 * 20% = $20,000 W-2 wage
     * limit: $150,000 * 50% = $75,000 Deduction = min($20,000, $75,000, $300,000) = $20,000
     * W-2 limit ($75K) > basic ($20K) → not limited by wages
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 100000,
      qualifiedBusinessW2Wages: 150000,
      taxableIncomeBeforeQBI: 300000,
      isSSTB: false,
    }));
    expect(result.deduction).toBe(20000);
    expect(result.wasLimited).toBe(false);
  });

  it("W-2 wages insufficient — deduction limited to 50% of W-2", () => {
    /**
     * Above $241,950 for single, non-SSTB: Basic amount: $200,000 * 20% = $40,000 W-2 wage
     * limit: $30,000 * 50% = $15,000 Deduction = min($40,000, $15,000, $300,000) = $15,000
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 200000,
      qualifiedBusinessW2Wages: 30000,
      taxableIncomeBeforeQBI: 300000,
      isSSTB: false,
    }));
    expect(result.deduction).toBe(15000);
    expect(result.wasLimited).toBe(true);
  });

  it("zero W-2 wages above threshold — non-SSTB gets zero", () => {
    /**
     * Basic amount: $100,000 * 20% = $20,000 W-2 wage limit: $0 * 50% = $0 Deduction =
     * min($20,000, $0, $300,000) = $0
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 100000,
      qualifiedBusinessW2Wages: 0,
      taxableIncomeBeforeQBI: 300000,
      isSSTB: false,
    }));
    expect(result.deduction).toBe(0);
    expect(result.wasLimited).toBe(true);
  });

  it("MFJ non-SSTB above $483,900 — W-2 wage limit binds", () => {
    /**
     * Basic amount: $500,000 * 20% = $100,000 W-2 wage limit: $100,000 * 50% = $50,000
     * Deduction = min($100,000, $50,000, $600,000) = $50,000
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 500000,
      qualifiedBusinessW2Wages: 100000,
      taxableIncomeBeforeQBI: 600000,
      filingStatus: "MARRIED_FILING_JOINTLY",
      isSSTB: false,
    }));
    expect(result.deduction).toBe(50000);
    expect(result.wasLimited).toBe(true);
    expect(result.wageLimitAmount).toBe(50000);
  });
});

describe("QBI: non-SSTB in phase-out range", () => {
  it("Single non-SSTB at midpoint, wages lower than basic", () => {
    /**
     * Phase-out %: ($216,950 - $191,950) / $50,000 = 50% QBI: $100,000, Basic: $20,000 W-2
     * wages: $20,000, wage limit: $10,000 Reduction: 50% * max(0, $20,000 - $10,000) = 50% *
     * $10,000 = $5,000 Limited deduction: $20,000 - $5,000 = $15,000 Deduction = min($15,000,
     * $216,950) = $15,000
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 100000,
      qualifiedBusinessW2Wages: 20000,
      taxableIncomeBeforeQBI: 216950,
      isSSTB: false,
    }));
    expect(result.deduction).toBeCloseTo(15000, 0);
    expect(result.wasLimited).toBe(true);
    expect(result.phaseOutPercentage).toBeCloseTo(0.5, 4);
  });

  it("MFJ non-SSTB at 75% through phase-out", () => {
    /**
     * Phase-out range: $383,900 - $483,900 Taxable income: $458,900 Phase-out %: ($458,900 -
     * $383,900) / $100,000 = 75% QBI: $200,000, Basic: $40,000 W-2 wages: $40,000, wage limit:
     * $20,000 Reduction: 75% * max(0, $40,000 - $20,000) = 75% * $20,000 = $15,000 Limited
     * deduction: $40,000 - $15,000 = $25,000
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 200000,
      qualifiedBusinessW2Wages: 40000,
      taxableIncomeBeforeQBI: 458900,
      filingStatus: "MARRIED_FILING_JOINTLY",
      isSSTB: false,
    }));
    expect(result.deduction).toBeCloseTo(25000, 0);
    expect(result.wasLimited).toBe(true);
    expect(result.phaseOutPercentage).toBeCloseTo(0.75, 4);
  });
});

describe("QBI: boundary precision", () => {
  it("exactly at lower threshold — no phase-out (Single)", () => {
    /**
     * Taxable income $191,950 <= start $191,950 → below threshold path Full 20% deduction:
     * $100,000 * 20% = $20,000
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 100000,
      taxableIncomeBeforeQBI: 191950,
    }));
    expect(result.deduction).toBe(20000);
    expect(result.wasLimited).toBe(false);
    expect(result.phaseOutPercentage).toBe(0);
  });

  it("$1 above lower threshold — enters phase-out (Single SSTB)", () => {
    /**
     * Phase-out %: ($191,951 - $191,950) / $50,000 = $1 / $50,000 = 0.00002 Reduced QBI:
     * $100,000 * (1 - 0.00002) = $99,998 Reduced deduction: $99,998 * 20% = $19,999.60
     */
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 100000,
      taxableIncomeBeforeQBI: 191951,
      isSSTB: true,
    }));
    expect(result.deduction).toBeCloseTo(19999.60, 0);
    expect(result.wasLimited).toBe(true);
    expect(result.phaseOutPercentage).toBeCloseTo(0.00002, 4);
  });

  it("exactly at upper threshold — fully phased out (Single SSTB)", () => {
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 100000,
      taxableIncomeBeforeQBI: 241950,
      isSSTB: true,
    }));
    expect(result.deduction).toBe(0);
    expect(result.phaseOutPercentage).toBe(1);
  });

  it("exactly at MFJ lower threshold ($383,900) — no phase-out", () => {
    const result = computeQBIDeduction(qbi({
      qualifiedBusinessIncome: 150000,
      taxableIncomeBeforeQBI: 383900,
      filingStatus: "MARRIED_FILING_JOINTLY",
    }));
    expect(result.deduction).toBe(30000);
    expect(result.wasLimited).toBe(false);
  });
});
