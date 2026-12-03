import { describe, it, expect } from "vitest";
import { computeEstimatedPayments, type EstimatedPaymentInput } from "../../tax/estimated-payments.js";

// ── Fixtures ──

function makeInput(overrides: Partial<EstimatedPaymentInput> = {}): EstimatedPaymentInput {
  return {
    projectedFederalTax: 40000,
    priorYearTax: 38000,
    priorYearAGI: 200000,
    federalW2Withholding: 25000,
    taxYear: 2025,
    currentDate: new Date(2025, 2, 15), // March 15, 2025
    ...overrides,
  };
}

describe("computeEstimatedPayments", () => {
  it("uses 110% safe harbor for AGI > $150K", () => {
    const result = computeEstimatedPayments(makeInput());

    expect(result.safeHarborMethod).toBe("110_percent");
    expect(result.safeHarborAmount).toBe(41800);
  });

  it("uses 100% safe harbor for AGI <= $150K", () => {
    const result = computeEstimatedPayments(makeInput({
      priorYearAGI: 120000,
    }));

    expect(result.safeHarborMethod).toBe("100_percent");
    expect(result.safeHarborAmount).toBe(38000);
  });

  it("computes quarterly amounts correctly", () => {
    const result = computeEstimatedPayments(makeInput());

    // Total required = max($40K, $41.8K) - $25K = $16.8K
    expect(result.totalRequired).toBe(16800);
    expect(result.quarterlyAmount).toBe(4200); // ceil(16800/4)
    expect(result.payments).toHaveLength(4);
  });

  it("returns 4 quarterly payments", () => {
    const result = computeEstimatedPayments(makeInput());

    expect(result.payments.map(p => p.quarter)).toEqual([1, 2, 3, 4]);
    expect(result.payments[0].dueDate).toBe("Apr 15");
    expect(result.payments[1].dueDate).toBe("Jun 15");
    expect(result.payments[2].dueDate).toBe("Sep 15");
    expect(result.payments[3].dueDate).toBe("Jan 15");
  });

  it("marks upcoming payments correctly for March date", () => {
    const result = computeEstimatedPayments(makeInput({
      currentDate: new Date(2025, 3, 1),
    }));

    expect(result.payments[0].status).toBe("due_soon");

    expect(result.payments[1].status).toBe("upcoming");
  });

  it("marks overdue payments correctly", () => {
    const result = computeEstimatedPayments(makeInput({
      currentDate: new Date(2025, 6, 1),
    }));

    expect(result.payments[0].status).toBe("overdue");
    expect(result.payments[1].status).toBe("overdue");
    expect(result.penaltyRisk).toBe(true);
  });

  it("marks payments as paid when covered", () => {
    const result = computeEstimatedPayments(makeInput({
      paidByQuarter: { 1: 4200, 2: 4200 },
      currentDate: new Date(2025, 6, 1),
    }));

    expect(result.payments[0].status).toBe("paid");
    expect(result.payments[1].status).toBe("paid");
    expect(result.payments[0].paidAmount).toBe(4200);
  });

  it("computes remaining obligation", () => {
    const result = computeEstimatedPayments(makeInput({
      paidByQuarter: { 1: 4200 },
    }));

    expect(result.remainingObligation).toBe(16800 - 4200);
  });

  it("identifies next payment", () => {
    const result = computeEstimatedPayments(makeInput({
      currentDate: new Date(2025, 2, 15),
    }));

    expect(result.nextPayment).not.toBeNull();
    expect(result.nextPayment!.quarter).toBe(1);
  });

  it("returns zero required when W-2 covers everything", () => {
    const result = computeEstimatedPayments(makeInput({
      federalW2Withholding: 50000, // Covers projected + safe harbor
    }));

    expect(result.totalRequired).toBe(0);
    expect(result.quarterlyAmount).toBe(0);
  });
});
