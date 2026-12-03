import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import { carryMinimumTaxCredit } from "../../tax/amt.js";

const MFJ = "MARRIED_FILING_JOINTLY" as const;
const inc = (over: Partial<TaxableIncome>): TaxableIncome => ({ ...emptyTaxableIncome(), ...over });

describe("the worked example's qualified column on one head", () => {
  it("regular 82,468, TMT 28,548, used 53,920, carried 9,546, NIIT 11,400", () => {
    const r = computeAnnualTax(
      inc({ w2Wages: 250_000, longTermCapitalGains: 300_000, amtDispositionAdjustment: -300_000, minimumTaxCreditAvailable: 63_466 }),
      MFJ,
      "TX",
      2028,
      0,
    );
    expect(r.federalIncomeTax + r.amt.creditUsed).toBeCloseTo(82_468, 2);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(28_548, 2);
    expect(r.amt.creditUsed).toBeCloseTo(53_920, 2);
    expect(carryMinimumTaxCredit(63_466, r.amt)).toBeCloseTo(9_546, 2);
    expect(r.niit).toBeCloseTo(11_400, 2);
  });

  it("qualified: TMT 63,654 < regular 69,868, AMT 0; the sale $23,630", () => {
    const base = computeAnnualTax(inc({ w2Wages: 300_000 }), MFJ, "TX", 2029, 0);
    const r = computeAnnualTax(inc({ w2Wages: 300_000, section1202Gain: 85_000, section1202ExcludedGain: 255_000 }), MFJ, "TX", 2029, 0);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(63_654, 6);
    expect(r.federalIncomeTax).toBeCloseTo(69_868, 6);
    expect(r.amt.amtLiability).toBe(0);
    expect(r.totalTax - base.totalTax).toBeCloseTo(23_630, 6);
  });
});

describe("the AMT with Form 6251 line 27", () => {
  it("regular 3,105,530.50; TMT 3,140,602.50; AMT 35,072; NIIT 473,100", () => {
    const r = computeAnnualTax(
      inc({ w2Wages: 200_000, section1202Gain: 7_500_000, longTermCapitalGains: 5_000_000, section1202ExcludedGain: 7_500_000 }),
      MFJ,
      "TX",
      2028,
      0,
    );
    expect(r.federalIncomeTax).toBeCloseTo(3_105_530.5, 6);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(3_140_602.5, 6);
    expect(r.amt.amtLiability).toBeCloseTo(35_072, 6);
    expect(r.niit).toBeCloseTo(473_100, 6);
  });
});

describe("line 27 with ordinary income above the 24% top", () => {
  it("return: TMT 176,559 (line 27 = line 21 = 467,800, not line 20 = 567,800); AMT 0 against 183,313", () => {
    const r = computeAnnualTax(inc({ w2Wages: 500_000, section1202Gain: 100_000, longTermCapitalGains: 300_000 }), MFJ, "TX", 2026);
    expect(r.federalIncomeTax).toBeCloseTo(183_313, 6);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(176_559, 6);
    expect(r.amt.amtLiability).toBe(0);
  });
});
