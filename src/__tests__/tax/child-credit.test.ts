/** § 24 On the projection path — INDEXED, THE $500, The refundable part. */
import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, type TaxDependents } from "../../tax/tax-engine.js";
import { getChildTaxCreditPerChild, getRefundableChildTaxCreditCap } from "../../tax/tax-data.js";
import type { FilingStatus } from "../../tax/tax-data.js";

function wagesOnly(wages: number, dependents: TaxDependents, filingStatus: FilingStatus, year: number) {
  return computeAnnualTax(
    { ...emptyTaxableIncome(), w2Wages: wages, earners: [{ w2Wages: wages, selfEmploymentIncome: 0 }], dependents },
    filingStatus,
    null,
    year,
  );
}

describe("the per-child credit and the refundable cap, indexed from 2027", () => {
  it("credit: 2026 $2,200 · 2027 $2,300 · 2028 $2,300 · 2029 $2,400", () => {
    expect([2026, 2027, 2028, 2029].map((y) => getChildTaxCreditPerChild(y))).toEqual([2200, 2300, 2300, 2400]);
  });
  it("refundable cap: 2026 $1,700 · 2027 $1,700 · 2028 $1,700 · 2029 $1,800", () => {
    expect([2026, 2027, 2028, 2029].map((y) => getRefundableChildTaxCreditCap(y))).toEqual([1700, 1700, 1700, 1800]);
  });
});

describe("the credit rows on the engine", () => {
  it("MFJ 2027, two under 17 + one 17-year-old, AGI $150,000 → $5,100, all non-refundable", () => {
    const r = wagesOnly(150_000, { childrenUnder17: 2, childrenAge17Plus: 1 }, "MARRIED_FILING_JOINTLY", 2027);
    expect(r.credits.totalCredits).toBe(5100);
    expect(r.credits.childTaxCredit).toBe(4600);
    expect(r.credits.otherDependentCredit).toBe(500);
    expect(r.credits.refundableChildTaxCredit).toBe(0);
  });

  it("MFJ 2026, two under 17, earned and AGI $30,000 (tax $0) → ACTC $3,400; federal −$3,400", () => {
    const r = wagesOnly(30_000, { childrenUnder17: 2, childrenAge17Plus: 0 }, "MARRIED_FILING_JOINTLY", 2026);
    expect(r.credits.totalCredits).toBe(4400);
    expect(r.credits.refundableChildTaxCredit).toBe(3400);
    expect(r.federalIncomeTax).toBe(-3400);
  });

  it("HOH 2026, one under 17, earned $10,000 (tax $0) → ACTC $1,125 (15% × 7,500)", () => {
    const r = wagesOnly(10_000, { childrenUnder17: 1, childrenAge17Plus: 0 }, "HEAD_OF_HOUSEHOLD", 2026);
    expect(r.credits.refundableChildTaxCredit).toBeCloseTo(1125, 6);
    expect(r.federalIncomeTax).toBeCloseTo(-1125, 6);
  });

  it("MFJ 2026, one under 17 + one other dependent, AGI $420,500 → $1,650 (one phase-out on the sum)", () => {
    const r = wagesOnly(420_500, { childrenUnder17: 1, childrenAge17Plus: 1 }, "MARRIED_FILING_JOINTLY", 2026);
    expect(r.credits.totalCredits).toBe(1650);
    expect(r.credits.refundableChildTaxCredit).toBe(0);
  });
});

describe("the credit follows the plan's inflation, not a fixed 2.5%", () => {
  const at = (wages: number, dependents: TaxDependents, cpiRate: number) =>
    computeAnnualTax(
      { ...emptyTaxableIncome(), w2Wages: wages, earners: [{ w2Wages: wages, selfEmploymentIncome: 0 }], dependents },
      "MARRIED_FILING_JOINTLY",
      null,
      2035,
      cpiRate,
    ).credits;
  it("the schedule: 2035 credit $2,900 and cap $2,200 at 3%; $2,800 and $2,100 at 2.5%", () => {
    expect([getChildTaxCreditPerChild(2035, 0.03), getRefundableChildTaxCreditCap(2035, 0.03)]).toEqual([2900, 2200]);
    expect([getChildTaxCreditPerChild(2035, 0.025), getRefundableChildTaxCreditCap(2035, 0.025)]).toEqual([2800, 2100]);
  });
  it("on the engine at π = 3%: one child, AGI $150,000 → $2,900", () => {
    expect(at(150_000, { childrenUnder17: 1, childrenAge17Plus: 0 }, 0.03).childTaxCredit).toBe(2900);
  });
  it("on the engine at π = 3%: two children, earned $40,000, tax $0 → ACTC 2 × $2,200 = $4,400 (15% × 37,500 = 5,625 does not bind)", () => {
    expect(at(40_000, { childrenUnder17: 2, childrenAge17Plus: 0 }, 0.03).refundableChildTaxCredit).toBe(4400);
  });
});

describe("the phase-out reaches the other-dependent part once it passes the child part", () => {
  it("MFJ 2026, one under 17 + one other dependent, AGI $445,000 → 2,700 − 45 × 50 = $450", () => {
    const r = wagesOnly(445_000, { childrenUnder17: 1, childrenAge17Plus: 1 }, "MARRIED_FILING_JOINTLY", 2026);
    expect(r.credits.totalCredits).toBe(450);
    expect(r.credits.childTaxCredit).toBe(0);
    expect(r.credits.otherDependentCredit).toBe(450);
  });
});

describe("the baby model nets no credit", () => {
  it("the year's tax carries the child from its due year instead: 2027, one child under 17 → $2,300", () => {
    const r = wagesOnly(150_000, { childrenUnder17: 1, childrenAge17Plus: 0 }, "MARRIED_FILING_JOINTLY", 2027);
    expect(r.credits.childTaxCredit).toBe(2300);
  });
});
