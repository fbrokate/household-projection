import { describe, it, expect } from "vitest";
import { computeAMT, type AMTInput } from "../../tax/amt.js";

function makeInput(overrides: Partial<AMTInput> = {}): AMTInput {
  return {
    regularTaxableIncome: 200000,
    regularTax: 40000,
    saltDeducted: 0,
    stateRefundIncluded: 0,
    isoExerciseGains: 0,
    otherPreferenceItems: 0,
    deductionMethod: "standard",
    itemizedTotal: null,
    standardDeduction: 15000,
    filingStatus: "SINGLE",
    taxYear: 2025,
    ...overrides,
  };
}

describe("computeAMT", () => {
  // ── Below exemption = no AMT ──

  it("returns zero AMT when income is below exemption", () => {
    // Low income: AMTI = $50K (taxable) + $15K (std ded add-back) = $65K 2025 Single exemption
    // = $88,100 AMTI $65K < $88,100 → AMT base = 0 → no AMT
    const result = computeAMT(makeInput({
      regularTaxableIncome: 50000,
      regularTax: 6000,
      standardDeduction: 15000,
    }));

    expect(result.amtLiability).toBe(0);
    expect(result.isAMTTriggered).toBe(false);
    expect(result.amti).toBe(65000); // 50000 + 15000
    expect(result.amtExemption).toBe(88100);
  });

  // ── High SALT triggers AMT ──

  it("triggers AMT when high SALT is added back (itemized)", () => {
    const result = computeAMT(makeInput({
      regularTaxableIncome: 270000,
      regularTax: 55000,
      saltDeducted: 10000, // SALT cap amount claimed
      deductionMethod: "itemized",
      itemizedTotal: 30000,
      standardDeduction: 15000,
    }));

    // AMTI = 270000 + 10000 (SALT add-back) = 280000
    expect(result.amti).toBe(280000);
    // Exemption = 88100 (no phase-out, AMTI below $626,350)
    expect(result.amtExemptionAfterPhaseOut).toBe(88100);
    // AMT base = 280000 - 88100 = 191900 Tentative min tax = 191900 * 0.26 = 49894
    expect(result.tentativeMinimumTax).toBeCloseTo(49894, 0);
    // AMT = max(0, 49894 - 55000) = 0 (regular tax exceeds tentative)
    expect(result.amtLiability).toBe(0);
    expect(result.isAMTTriggered).toBe(false);
  });

  // ── ISO exercise triggers AMT ──

  it("triggers AMT with ISO exercise gains", () => {
    // $150K income + $200K ISO exercise spread Regular tax only sees the $150K (ISOs aren't
    // taxed on exercise for regular tax) AMT adds the ISO spread
    const result = computeAMT(makeInput({
      regularTaxableIncome: 135000, // after std ded
      regularTax: 22000,
      isoExerciseGains: 200000,
      standardDeduction: 15000,
    }));

    // AMTI = 135000 + 15000 (std ded) + 200000 (ISO) = 350000
    expect(result.amti).toBe(350000);
    // Exemption = 88100 (no phase-out at $350K, below $626,350)
    expect(result.amtExemptionAfterPhaseOut).toBe(88100);
    // AMT base = 350000 - 88100 = 261900 2025 breakpoint = $239,100 Tax = 239100 * 0.26 +
    // (261900 - 239100) * 0.28 = 62166 + 6384 = 68550
    expect(result.tentativeMinimumTax).toBeCloseTo(68550, 0);
    // AMT = max(0, 68550 - 22000) = 46550
    expect(result.amtLiability).toBeCloseTo(46550, 0);
    expect(result.isAMTTriggered).toBe(true);
  });

  // ── Exemption phase-out ──

  it("phases out exemption at high income", () => {
    // AMTI well above phase-out threshold 2025 Single phase-out starts at $626,350
    const result = computeAMT(makeInput({
      regularTaxableIncome: 700000,
      regularTax: 200000,
      standardDeduction: 15000,
    }));

    // AMTI = 700000 + 15000 = 715000
    expect(result.amti).toBe(715000);
    // Phase-out reduction = (715000 - 626350) * 0.25 = 88650 * 0.25 = 22162.50 Exemption after
    // phase-out = 88100 - 22162.50 = 65937.50 → 65937.5
    expect(result.amtExemptionAfterPhaseOut).toBeCloseTo(65937.5, 0);
  });

  it("fully phases out exemption at very high income", () => {
    // Exemption fully phased out when reduction >= exemption 88100 / 0.25 = 352400 above
    // threshold → at $626,350 + $352,400 = $978,750
    const result = computeAMT(makeInput({
      regularTaxableIncome: 1000000,
      regularTax: 300000,
      standardDeduction: 15000,
    }));

    // AMTI = 1000000 + 15000 = 1015000 Reduction = (1015000 - 626350) * 0.25 = 388650 * 0.25 =
    // 97162.5 97162.5 > 88100 → exemption = 0
    expect(result.amtExemptionAfterPhaseOut).toBe(0);
    expect(result.amti).toBe(1015000);
  });

  // ── MFJ thresholds ──

  it("uses MFJ exemption and thresholds", () => {
    const result = computeAMT(makeInput({
      regularTaxableIncome: 200000,
      regularTax: 30000,
      standardDeduction: 30000,
      filingStatus: "MARRIED_FILING_JOINTLY",
    }));

    // AMTI = 200000 + 30000 = 230000 MFJ exemption = 137000 AMT base = 230000 - 137000 = 93000
    // Tax = 93000 * 0.26 = 24180
    expect(result.amtExemption).toBe(137000);
    expect(result.amti).toBe(230000);
    expect(result.tentativeMinimumTax).toBeCloseTo(24180, 0);
  });

  // ── MFS thresholds ──

  it("uses MFS exemption (half of MFJ)", () => {
    const result = computeAMT(makeInput({
      regularTaxableIncome: 200000,
      regularTax: 40000,
      standardDeduction: 15000,
      filingStatus: "MARRIED_FILING_SEPARATELY",
    }));

    expect(result.amtExemption).toBe(68500);
  });

  // ── 2024 thresholds ──

  it("uses 2024 exemption amounts", () => {
    const result = computeAMT(makeInput({
      regularTaxableIncome: 50000,
      regularTax: 6000,
      standardDeduction: 14600,
      taxYear: 2024,
    }));

    expect(result.amtExemption).toBe(85700);
    // AMTI = 50000 + 14600 = 64600 < 85700 → no AMT
    expect(result.amtLiability).toBe(0);
  });

  // ── Standard deduction add-back ──

  it("adds back standard deduction for standard filers", () => {
    const result = computeAMT(makeInput({
      regularTaxableIncome: 100000,
      regularTax: 15000,
      deductionMethod: "standard",
      standardDeduction: 15000,
    }));

    // AMTI = 100000 + 15000 = 115000
    expect(result.amti).toBe(115000);
  });

  // ── No add-back for non-SALT itemized ──

  it("does not add back non-SALT itemized deductions", () => {
    // Itemized with no SALT — only mortgage interest and charitable
    const result = computeAMT(makeInput({
      regularTaxableIncome: 100000,
      regularTax: 15000,
      saltDeducted: 0,
      deductionMethod: "itemized",
      itemizedTotal: 20000,
      standardDeduction: 15000,
    }));

    // AMTI = 100000 + 0 (no SALT to add back) = 100000
    expect(result.amti).toBe(100000);
  });

  // ── State refund adjustment ──

  it("subtracts state refund from SALT add-back to avoid double-counting", () => {
    const result = computeAMT(makeInput({
      regularTaxableIncome: 250000,
      regularTax: 50000,
      saltDeducted: 10000,
      stateRefundIncluded: 2000,
      deductionMethod: "itemized",
      standardDeduction: 15000,
    }));

    // SALT add-back = max(0, 10000 - 2000) = 8000 AMTI = 250000 + 8000 = 258000
    expect(result.amti).toBe(258000);
  });

  // ── 28% rate kicks in above breakpoint ──

  it("applies 28% rate above the breakpoint", () => {
    // Create a scenario where AMT base exceeds the breakpoint
    const result = computeAMT(makeInput({
      regularTaxableIncome: 400000,
      regularTax: 90000,
      isoExerciseGains: 100000,
      standardDeduction: 15000,
    }));

    // AMTI = 400000 + 15000 + 100000 = 515000 Exemption = 88100 (no phase-out, below $626,350)
    // AMT base = 515000 - 88100 = 426900 2025 breakpoint = $239,100 Tax = 239100 * 0.26 +
    // (426900 - 239100) * 0.28 = 62166 + 52584 = 114750
    expect(result.tentativeMinimumTax).toBeCloseTo(114750, 0);
  });

  // ── Future year CPI inflation ──

  it("reads the published 2026 exemption, not an inflated 2025 one", () => {
    const result = computeAMT(makeInput({
      regularTaxableIncome: 50000,
      regularTax: 6000,
      standardDeduction: 16100,
      taxYear: 2026,
    }));

    expect(result.amtExemption).toBe(90100);
  });

  it("CPI-inflates the exemption for years beyond 2026, from the 2026 row", () => {
    // 2027 at the default 2.5%: round(90100 * 1.025)
    const result = computeAMT(makeInput({
      regularTaxableIncome: 50000,
      regularTax: 6000,
      standardDeduction: 16100,
      taxYear: 2027,
    }));

    expect(result.amtExemption).toBe(Math.round(90100 * 1.025));
  });

  // ── Combined scenario: SALT + ISO ──

  it("handles combined SALT add-back and ISO gains", () => {
    const result = computeAMT(makeInput({
      regularTaxableIncome: 250000,
      regularTax: 48000,
      saltDeducted: 10000,
      isoExerciseGains: 150000,
      deductionMethod: "itemized",
      standardDeduction: 15000,
    }));

    // AMTI = 250000 + 10000 (SALT) + 150000 (ISO) = 410000
    expect(result.amti).toBe(410000);
    expect(result.isAMTTriggered).toBe(true);
  });
});
