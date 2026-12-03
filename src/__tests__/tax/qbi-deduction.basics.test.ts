import { describe, it, expect } from "vitest";
import { computeQBIDeduction, type QBIInput } from "../../tax/qbi-deduction.js";

function makeInput(overrides: Partial<QBIInput> = {}): QBIInput {
  return {
    qualifiedBusinessIncome: 100000,
    qualifiedBusinessW2Wages: 0,
    isSSTB: false,
    taxableIncomeBeforeQBI: 120000,
    netCapitalGain: 0, // required — no capital gain in these cases
    filingStatus: "SINGLE",
    taxYear: 2025,
    ...overrides,
  };
}

describe("computeQBIDeduction", () => {
  it("returns zero when QBI is zero", () => {
    const result = computeQBIDeduction(makeInput({ qualifiedBusinessIncome: 0 }));
    expect(result.deduction).toBe(0);
    expect(result.wasLimited).toBe(false);
  });

  it("returns zero when QBI is negative", () => {
    const result = computeQBIDeduction(makeInput({ qualifiedBusinessIncome: -5000 }));
    expect(result.deduction).toBe(0);
  });

  it("computes basic 20% deduction below threshold", () => {
    const result = computeQBIDeduction(makeInput({
      qualifiedBusinessIncome: 80000,
      taxableIncomeBeforeQBI: 150000, // well below $197,300 Single threshold
    }));

    expect(result.basicAmount).toBe(16000);
    expect(result.deduction).toBe(16000);
    expect(result.wasLimited).toBe(false);
    expect(result.phaseOutPercentage).toBe(0);
  });

  it("caps deduction at taxable income", () => {
    const result = computeQBIDeduction(makeInput({
      qualifiedBusinessIncome: 100000,
      taxableIncomeBeforeQBI: 15000, // less than 20% of QBI ($20K)
    }));

    expect(result.basicAmount).toBe(20000);

    expect(result.deduction).toBe(3000);
  });

  // ── SSTB phase-out ──

  it("fully phases out SSTB above threshold", () => {
    const result = computeQBIDeduction(makeInput({
      qualifiedBusinessIncome: 100000,
      isSSTB: true,
      taxableIncomeBeforeQBI: 300000, // above $247,300 end threshold
      filingStatus: "SINGLE",
      taxYear: 2025,
    }));

    expect(result.deduction).toBe(0);
    expect(result.wasLimited).toBe(true);
    expect(result.phaseOutPercentage).toBe(1);
  });

  it("partially phases out SSTB in phase-out range", () => {
    // 2025 Single: start=$197,300, end=$247,300 (range = $50,000)
    const result = computeQBIDeduction(makeInput({
      qualifiedBusinessIncome: 100000,
      isSSTB: true,
      taxableIncomeBeforeQBI: 222300, // midpoint = 50% phase-out
      filingStatus: "SINGLE",
      taxYear: 2025,
    }));

    expect(result.phaseOutPercentage).toBe(0.5);
    // Reduced QBI = $100K * (1 - 0.5) = $50K, deduction = 20% * $50K = $10K
    expect(result.deduction).toBe(10000);
    expect(result.wasLimited).toBe(true);
  });

  it("no SSTB limitation below threshold", () => {
    const result = computeQBIDeduction(makeInput({
      qualifiedBusinessIncome: 100000,
      isSSTB: true,
      taxableIncomeBeforeQBI: 150000, // below $197,300
      filingStatus: "SINGLE",
      taxYear: 2025,
    }));

    expect(result.deduction).toBe(20000);
    expect(result.wasLimited).toBe(false);
  });

  // ── Non-SSTB W-2 wage limitation ──

  it("limits non-SSTB to 50% of W-2 wages above threshold", () => {
    const result = computeQBIDeduction(makeInput({
      qualifiedBusinessIncome: 200000,
      qualifiedBusinessW2Wages: 50000,
      isSSTB: false,
      taxableIncomeBeforeQBI: 500000, // above $247,300 end
      filingStatus: "SINGLE",
      taxYear: 2025,
    }));

    expect(result.basicAmount).toBe(40000); // 20% of $200K
    expect(result.wageLimitAmount).toBe(25000);
    expect(result.deduction).toBe(25000); // limited to wage amount
    expect(result.wasLimited).toBe(true);
  });

  it("non-SSTB gets full deduction when wages sufficient above threshold", () => {
    const result = computeQBIDeduction(makeInput({
      qualifiedBusinessIncome: 100000,
      qualifiedBusinessW2Wages: 100000,
      isSSTB: false,
      taxableIncomeBeforeQBI: 500000,
      filingStatus: "SINGLE",
      taxYear: 2025,
    }));

    expect(result.basicAmount).toBe(20000); // 20% of $100K
    expect(result.wageLimitAmount).toBe(50000); // 50% of $100K — exceeds basic
    // No limitation because wage limit exceeds basic amount
    expect(result.deduction).toBe(20000);
  });

  // ── MFJ thresholds ──

  it("uses MFJ thresholds for married filing jointly", () => {
    // 2025 MFJ: start=$394,600, end=$494,600
    const result = computeQBIDeduction(makeInput({
      qualifiedBusinessIncome: 200000,
      isSSTB: false,
      taxableIncomeBeforeQBI: 380000, // below $394,600 MFJ threshold
      filingStatus: "MARRIED_FILING_JOINTLY",
      taxYear: 2025,
    }));

    expect(result.deduction).toBe(40000); // full 20% of $200K, no phase-out
    expect(result.wasLimited).toBe(false);
  });

  // ── 2024 thresholds ──

  it("uses 2024 thresholds for 2024 tax year", () => {
    // 2024 Single: start=$191,950, end=$241,950
    const result = computeQBIDeduction(makeInput({
      qualifiedBusinessIncome: 100000,
      isSSTB: true,
      taxableIncomeBeforeQBI: 250000, // above $241,950 = fully phased out
      filingStatus: "SINGLE",
      taxYear: 2024,
    }));

    expect(result.deduction).toBe(0);
    expect(result.phaseOutPercentage).toBe(1);
  });

  // ── Future year CPI inflation ──

  it("CPI-inflates thresholds for years beyond 2025", () => {
    // 2026 should CPI-inflate from 2025 by 2.5% Start: $197,300 * 1.025 ≈ $202,233
    const result = computeQBIDeduction(makeInput({
      qualifiedBusinessIncome: 100000,
      isSSTB: false,
      taxableIncomeBeforeQBI: 200000, // below 2026 threshold but above 2025
      filingStatus: "SINGLE",
      taxYear: 2026,
    }));

    // Should be below 2026 threshold, so full deduction
    expect(result.deduction).toBe(20000);
    expect(result.wasLimited).toBe(false);
  });
});
