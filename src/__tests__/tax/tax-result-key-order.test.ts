import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import type { YearResidency } from "../../tax/part-year-residency.js";
import type { SourcedPayLine } from "../../tax/equity-sourcing.js";

const REQUIRED_HEAD = [
  "federalIncomeTax",
  "ficaTax",
  "additionalMedicareTax",
  "additionalMedicareParts",
  "selfEmploymentTax",
  "niit",
  "stateTax",
  "cityTax",
  "credits",
  "qbiDeduction",
  "amt",
] as const;
const REQUIRED_TAIL = [
  "totalTax",
  "federalTotalTax",
  "totalIncomeTaxBurden",
  "effectiveFederalRate",
  "effectiveStateRate",
  "effectiveTotalRate",
  "marginalFederalRate",
  "marginalSubnationalRate",
  "agi",
  "taxableIncome",
  "deductionMethod",
  "deductionAmount",
  "itemizedTotal",
] as const;

const mi = (year: number, month: number) => year * 12 + month - 1;
const wages = (w: number, extra: Partial<TaxableIncome> = {}): TaxableIncome => ({ ...emptyTaxableIncome(), w2Wages: w, ...extra });

const floridaAllYear: YearResidency = { periods: [{ stateCode: "FL", cityCode: null, fromMonth: 1 }] };
const optionEarnedPartlyInNy: SourcedPayLine = {
  kind: "OPTION_SPREAD",
  amount: 100_000,
  eventMonthIndex: mi(2027, 7),
  grantMonthIndex: mi(2024, 1),
  firstVestMonthIndex: mi(2025, 1),
  vestsInStages: false,
  workRows: [{ stateCode: "NY", months: 24 }, { stateCode: "FL", months: 18 }],
};

describe("computeAnnualTax's result keys, in order", () => {
  it("a plain year: the 24 required keys, in order, and no optional key", () => {
    const r = computeAnnualTax(wages(150_000, { investmentIncome: 4_000 }), "MARRIED_FILING_JOINTLY", "CA", 2030);
    expect(Object.keys(r)).toEqual([...REQUIRED_HEAD, ...REQUIRED_TAIL]);
  });

  it("a year with a capital loss, a residency and equity sourcing: the capital loss after `amt`, the other two last", () => {
    const r = computeAnnualTax(
      wages(250_000, { longTermCapitalLoss: 20_000, sourcedPay: [optionEarnedPartlyInNy], residency: floridaAllYear }),
      "SINGLE",
      "NY",
      2027,
      0,
      "NYC",
    );
    // The inputs reach all three branches (so the order below is not vacuous).
    expect(r.capitalLoss).toBeDefined();
    expect(r.residency).toBeDefined();
    expect(r.equitySourcing).toBeDefined();
    expect(Object.keys(r)).toEqual([...REQUIRED_HEAD, "capitalLoss", ...REQUIRED_TAIL, "residency", "equitySourcing"]);
  });

  it("every required key holds a value (none left unassigned)", () => {
    const r = computeAnnualTax(wages(90_000), "SINGLE", "NY", 2027, undefined, "NYC");
    for (const k of [...REQUIRED_HEAD, ...REQUIRED_TAIL]) {
      expect(r[k], k).not.toBeUndefined();
    }
  });
});
