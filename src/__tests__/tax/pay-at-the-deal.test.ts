import { describe, expect, it } from "vitest";
import {
  dealPayYear,
  installmentDueDate,
  taxOnPayOf,
  yearAnswerOf,
  type DealPayment,
  type RunYearFederal,
} from "../../tax/pay-at-the-deal.js";
import { NO_PAY_WITHHOLDING, PAY_WITHHOLDING_SAID } from "../../tax/supplemental-withholding.js";

const JUNE = 2026 * 12 + 5;
const vest = (over: Partial<DealPayment> = {}): DealPayment => ({
  id: "vest",
  monthIndex: JUNE,
  amount: 400_000,
  answer: "UNANSWERED",
  ...over,
});
/** A run's year: line 24, its Additional Medicare, the engine's withholding on pay. */
const run = (totalTax: number, additionalMedicareTax = 0, withheld: Partial<RunYearFederal["withheldOnPay"]> = {}): RunYearFederal => ({
  totalTax,
  additionalMedicareTax,
  withheldOnPay: { ...NO_PAY_WITHHOLDING, ...withheld },
});

const WITHOUT = run(31_934);
const WITH = run(166_134.25 + 3_420, 3_420, { flatPart: 88_000, socialSecurity: 279, medicare: 5_800, additionalMedicare: 3_420 });
const PRIOR = { taxYear: 2025, totalFederalTax: 120_000, agi: 400_000, filingStatus: "SINGLE" };

describe("the tax on the pay and the gap", () => {
  it("the tax on the pay is Δline 24 = $137,620.25", () => {
    expect(taxOnPayOf(WITH, WITHOUT)).toBeCloseTo(137_620.25, 6);
  });
  it("gap: 137,620.25 − 88,000 − ΔW 3,420 = $46,200.25", () => {
    const g = dealPayYear(2026, [vest()], WITH, WITHOUT, PRIOR).gap;
    expect(g.withheld).toBe(88_000);
    expect(g.additionalMedicareWithheld).toBe(3_420);
    expect(g.dueFromPay).toBeCloseTo(46_200.25, 6);
  });
  it("(MFJ; A $150k, B $150k + $100k RSUs): the gap carries ΔW's +$450 — 2,450, not 2,000", () => {
    // Δ income tax 24% × 100,000 = 24,000; Δ Additional Medicare (MFJ, $250k) 0.9% × 100,000 =
    // 900.
    const without = run(37_468 + 450, 450);
    const withIt = run(37_468 + 24_000 + 1_350, 1_350, { flatPart: 22_000, additionalMedicare: 450 });
    const g = dealPayYear(2026, [vest({ amount: 100_000 })], withIt, without, PRIOR).gap;
    expect(g.dueFromPay).toBeCloseTo(2_450, 6);
  });
  it("the withholding is the Δ of the two runs — another row's same-employer pay is the without-run's", () => {
    const without = run(31_934, 0, { flatPart: 50_000 });
    const withIt = run(166_134.25 + 3_420, 3_420, { flatPart: 138_000, additionalMedicare: 3_420 });
    expect(dealPayYear(2026, [vest()], withIt, without, PRIOR).gap.withheld).toBe(88_000);
  });
});

describe("the safe harbor on the stated basis", () => {
  it("payments 31,934 + 88,000 + ΔW 3,420 = 123,354 < 110% × 120,000 = 132,000 → exposed, said as a projection", () => {
    const y = dealPayYear(2026, [vest()], WITH, WITHOUT, PRIOR);
    expect(y.safeHarbor!.projectedFederalPayments).toBeCloseTo(123_354, 6);
    expect(y.safeHarbor!.priorYearLeg.requiredPayments).toBe(132_000);
    expect(y.safeHarbor!.verdict).toBe("exposed");
    expect(y.said).toContain(PAY_WITHHOLDING_SAID.safeHarborBasis);
    expect(y.said).toContain(PAY_WITHHOLDING_SAID.safeHarborExposedIsProjection);
  });
  it("payments that reach 132,000 → protected; 131,999 → exposed", () => {
    const at = (without: number) => dealPayYear(2026, [vest()], WITH, run(without), PRIOR).safeHarbor!.verdict;
    // countsAsPaid stays 91,420 (above the band); the basis carries the rest.
    expect(at(132_000 - 91_420)).toBe("protected");
    expect(at(131_999 - 91_420)).toBe("exposed");
  });
  it("no return for the year before the deal → indeterminate, said without a number", () => {
    const y = dealPayYear(2026, [vest()], WITH, WITHOUT, null);
    expect(y.safeHarbor!.verdict).toBe("indeterminate");
    expect(y.priorYearReturnOnFile).toBe(false);
    expect(y.said).toContain(PAY_WITHHOLDING_SAID.safeHarborNoPriorReturn);
  });
  it("a return of another year is never the prior year", () => {
    const y = dealPayYear(2026, [vest()], WITH, WITHOUT, { ...PRIOR, taxYear: 2024 });
    expect(y.safeHarbor!.verdict).toBe("indeterminate");
    expect(y.priorYearReturnOnFile).toBe(false);
  });
  it("no → the safe harbor cannot be formed", () => {
    const y = dealPayYear(2026, [vest({ amount: 20_000, answer: "NO" })], run(5_020, 0, { flatPart: 4_400 }), run(2_620), PRIOR);
    expect(y.safeHarbor).toBeNull();
    expect(y.gap.dueFromPay).toBeNull();
    expect(y.said).toContain(PAY_WITHHOLDING_SAID.w4Method);
  });
  it("the balance-due date (§6151) is said beside the installment date", () => {
    expect(dealPayYear(2026, [vest()], WITH, WITHOUT, PRIOR).said).toContain(PAY_WITHHOLDING_SAID.balanceDue);
  });
});

describe("the year's answer", () => {
  it("one no makes the year the W-4 method's; yes only when every line said yes", () => {
    expect(yearAnswerOf(["YES", "NO"])).toBe("NO");
    expect(yearAnswerOf(["YES", "YES"])).toBe("YES");
    expect(yearAnswerOf(["YES", "UNANSWERED"])).toBe("UNANSWERED");
  });
});

describe("the date — the installment of the deal's quarter", () => {
  it("Jan–Mar → 15 Apr · Apr–May → 15 Jun · Jun–Aug → 15 Sep · Sep–Dec → 15 Jan next year (2026: none on a weekend)", () => {
    expect(installmentDueDate(2026, 2)).toBe("2026-04-15");
    expect(installmentDueDate(2026, 5)).toBe("2026-06-15");
    expect(installmentDueDate(2026, 6)).toBe("2026-09-15");
    expect(installmentDueDate(2026, 8)).toBe("2026-09-15");
    expect(installmentDueDate(2026, 9)).toBe("2027-01-15");
    expect(installmentDueDate(2026, 12)).toBe("2027-01-15");
  });
  it("a weekend rolls forward; DC Emancipation Day and MLK Day are legal holidays", () => {
    expect(installmentDueDate(2027, 11)).toBe("2028-01-18");
    // 15 Apr 2028 is a Saturday; 16 Apr a Sunday → observed Monday 17 → Tuesday 18.
    expect(installmentDueDate(2028, 1)).toBe("2028-04-18");

    expect(installmentDueDate(2022, 1)).toBe("2022-04-18");
    // 15 Jan 2024 was MLK Day → Tuesday 16.
    expect(installmentDueDate(2023, 10)).toBe("2024-01-16");

    expect(installmentDueDate(2025, 4)).toBe("2025-06-16");
  });
  it("the block's date is the EARLIEST pay's quarter", () => {
    const y = dealPayYear(2026, [vest({ id: "a", monthIndex: 2026 * 12 + 10 }), vest({ id: "b", monthIndex: 2026 * 12 + 1 })], WITH, WITHOUT, PRIOR);
    expect(y.dueOn).toBe("2026-04-15");
  });
});
