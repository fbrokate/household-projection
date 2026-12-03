/**
 * §1202 THROUGH `computeAnnualTax` — The one tax path. MFJ, Texas unless said; 2026 rows; a
 * year after 2026 at `cpiRate` 0.
 */
import { describe, it, expect } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import { STATE_TAX_RULES, type StateTaxRule } from "../../tax/tax-data.js";

const MFJ = "MARRIED_FILING_JOINTLY" as const;
const inc = (over: Partial<TaxableIncome>): TaxableIncome => ({ ...emptyTaxableIncome(), ...over });

describe("zero is byte-identical", () => {
  const cases: [Partial<TaxableIncome>, (typeof MFJ) | "SINGLE", string | null, string | null][] = [
    [{ w2Wages: 200_000, longTermCapitalGains: 350_000 }, MFJ, "TX", null],
    [{ w2Wages: 150_000, shortTermCapitalGains: 20_000, qualifiedDividends: 5_000 }, "SINGLE", "CA", null],
    [{ w2Wages: 400_000, longTermCapitalGains: 90_000, investmentIncome: 10_000 }, MFJ, "NY", "NYC"],
    [{ selfEmploymentIncome: 90_000, socialSecurityBenefits: 30_000, pensionIncome: 40_000 }, "SINGLE", "IL", null],
  ];
  it.each(cases)("%o", (over, fs, st, city) => {
    const base = computeAnnualTax(inc(over), fs, st, 2026, undefined, city);
    expect(computeAnnualTax(inc({ ...over, section1202Gain: 0, section1202ExcludedGain: 0 }), fs, st, 2026, undefined, city)).toEqual(base);
  });
});

/** The tax the sale adds: `with` minus wages alone, same call otherwise. */
function saleTax(wages: number, sale: Partial<TaxableIncome>, year = 2026, cpi?: number, st = "TX", city: string | null = null) {
  const a = computeAnnualTax(inc({ w2Wages: wages }), MFJ, st, year, cpi, city);
  const b = computeAnnualTax(inc({ w2Wages: wages, ...sale }), MFJ, st, year, cpi, city);
  return { delta: b.totalTax - a.totalTax, a, b };
}

describe("the KATs of record, engine-level", () => {
  it("qualified — 2029 at cpi 0: 85,000 of 28% gain at 24% = 20,400 + NIIT 3,230 = 23,630; TMT 63,654 < 69,868", () => {
    const { delta, b } = saleTax(300_000, { section1202Gain: 85_000, section1202ExcludedGain: 255_000 }, 2029, 0);
    expect(delta).toBeCloseTo(23_630, 6);
    expect(b.niit).toBeCloseTo(3_230, 6);
    expect(b.amt.tentativeMinimumTax).toBeCloseTo(63_654, 6);
    expect(b.federalIncomeTax).toBeCloseTo(69_868, 6);
    expect(b.amt.amtLiability).toBe(0);
  });

  it("qualified — all 350,000 excluded: the sale adds $0", () => {
    expect(saleTax(200_000, { section1202ExcludedGain: 350_000 }).delta).toBe(0);
  });

  it("qualified — 10M excluded, 3.5M long-term: $834,465 (AMT 25,660)", () => {
    const { delta, b } = saleTax(200_000, { longTermCapitalGains: 3_500_000, section1202ExcludedGain: 10_000_000 });
    expect(delta).toBeCloseTo(834_465, 6);
    expect(b.amt.amtLiability).toBeCloseTo(25_660, 6);
  });

  it("all 12.5M excluded: $0", () => {
    expect(saleTax(200_000, { section1202ExcludedGain: 12_500_000 }).delta).toBe(0);
  });
});

describe("the Schedule D Tax Worksheet (§1(h)(1))", () => {
  it("wages 600,000 + 28% gain 100,000: regular 164,268.50 (the cap binds), NIIT 3,800, the sale 31,800", () => {
    const { delta, b } = saleTax(600_000, { section1202Gain: 100_000 });
    expect(b.federalIncomeTax).toBeCloseTo(164_268.5, 6);
    expect(b.niit).toBeCloseTo(3_800, 6);
    expect(b.amt.amtLiability).toBe(0);
    expect(delta).toBeCloseTo(31_800, 6);
  });

  it("wages 500,000, 28% gain 100,000, long-term 300,000: regular 183,313, NIIT 15,200, AMT 0, the sale 95,905", () => {
    const { delta, b } = saleTax(500_000, { section1202Gain: 100_000, longTermCapitalGains: 300_000 });
    expect(b.federalIncomeTax).toBeCloseTo(183_313, 6);
    expect(b.niit).toBeCloseTo(15_200, 6);
    expect(b.amt.amtLiability).toBe(0);
    expect(delta).toBeCloseTo(95_905, 6);
  });

  it("2028 at cpi 0: regular 3,105,530.50, NIIT 473,100 (AMT: state-tax-combined.test.ts)", () => {
    const b = computeAnnualTax(
      inc({ w2Wages: 200_000, section1202Gain: 7_500_000, longTermCapitalGains: 5_000_000, section1202ExcludedGain: 7_500_000 }),
      MFJ,
      "TX",
      2028,
      0,
    );
    expect(b.federalIncomeTax).toBeCloseTo(3_105_530.5, 6);
    expect(b.niit).toBeCloseTo(473_100, 6);
  });

  it("the 28% gain is in AGI and NII; the excluded gain is in neither", () => {
    const b = computeAnnualTax(inc({ w2Wages: 300_000, section1202Gain: 85_000, section1202ExcludedGain: 255_000 }), MFJ, "TX", 2026);
    expect(b.agi).toBe(385_000);
    expect(b.niit).toBeCloseTo(0.038 * 85_000, 6);
  });
});

describe("the add-back reaches the state, its city and the probe", () => {
  const nq = { longTermCapitalGains: 350_000 };
  const q = { section1202ExcludedGain: 350_000 };

  it("CA (does not conform): the qualified column's state tax equals the full-tax column's", () => {
    const probe = { marginalSubnational: true } as const;
    const a = computeAnnualTax(inc({ w2Wages: 200_000, ...nq }), MFJ, "CA", 2026, undefined, null, probe);
    const b = computeAnnualTax(inc({ w2Wages: 200_000, ...q }), MFJ, "CA", 2026, undefined, null, probe);
    expect(b.stateTax).toBeCloseTo(a.stateTax, 6);
    expect(b.stateTax).toBeGreaterThan(0);
    expect(a.marginalSubnationalRate).not.toBeNull();
    expect(b.marginalSubnationalRate).toBeCloseTo(a.marginalSubnationalRate!, 9);
  });

  it("NY + NYC before its first conforming year (2024): the qualified column's state AND city taxes equal the full-tax column's", () => {
    const a = computeAnnualTax(inc({ w2Wages: 200_000, ...nq }), MFJ, "NY", 2024, undefined, "NYC");
    const b = computeAnnualTax(inc({ w2Wages: 200_000, ...q }), MFJ, "NY", 2024, undefined, "NYC");
    expect(b.stateTax).toBeCloseTo(a.stateTax, 6);
    expect(b.cityTax).toBeCloseTo(a.cityTax, 6);
    expect(b.cityTax).toBeGreaterThan(0);
  });

  it("NY + NYC from 2025 (conforms): the excluded gain reaches neither base — state and city tax are the wages' alone", () => {
    const w = computeAnnualTax(inc({ w2Wages: 200_000 }), MFJ, "NY", 2026, undefined, "NYC");
    const b = computeAnnualTax(inc({ w2Wages: 200_000, ...q }), MFJ, "NY", 2026, undefined, "NYC");
    const a = computeAnnualTax(inc({ w2Wages: 200_000, ...nq }), MFJ, "NY", 2026, undefined, "NYC");
    expect(b.stateTax).toBeCloseTo(w.stateTax, 6);
    expect(b.cityTax).toBeCloseTo(w.cityTax, 6);
    expect(a.stateTax).toBeGreaterThan(b.stateTax);
  });

  it("NJ before 2026 (2025): the qualified column's state tax equals the full-tax column's", () => {
    const a = computeAnnualTax(inc({ w2Wages: 200_000, ...nq }), MFJ, "NJ", 2025);
    const b = computeAnnualTax(inc({ w2Wages: 200_000, ...q }), MFJ, "NJ", 2025);
    expect(b.stateTax).toBeCloseTo(a.stateTax, 6);
  });

  it("NJ from 2026 (P.L. 2025, c. 67): the excluded gain is out of NJ gross income — the state tax is the wages' alone", () => {
    const w = computeAnnualTax(inc({ w2Wages: 200_000 }), MFJ, "NJ", 2026);
    const b = computeAnnualTax(inc({ w2Wages: 200_000, ...q }), MFJ, "NJ", 2026);
    expect(b.stateTax).toBeCloseTo(w.stateTax, 6);
  });

  it("Colorado (its row today starts from AGI): the qualified column's state tax equals the full-tax column's", () => {
    const a = computeAnnualTax(inc({ w2Wages: 200_000, ...nq }), MFJ, "CO", 2026);
    const b = computeAnnualTax(inc({ w2Wages: 200_000, ...q }), MFJ, "CO", 2026);
    expect(b.stateTax).toBeGreaterThan(0);
    expect(b.stateTax).toBeCloseTo(a.stateTax, 6);
  });

  /**
   * the add-back reaches `taxableIncomeBeforeQBI`, the base of a state that declares
   * `conformityBase: "federalTaxableIncome"` (the ND/CO/SC shape).
   */
  it("a federal-taxable-income-base state: the qualified column's state tax equals the full-tax column's", () => {
    const code = "YQ";
    (STATE_TAX_RULES as Record<string, StateTaxRule>)[code] = {
      name: "Testland-FederalTaxableIncome",
      type: "flat",
      flatRate: 0.05,
      standardDeduction: 10_000,
      conformityBase: "federalTaxableIncome",
      capGains: { mode: "ordinary" },
    };
    try {
      const a = computeAnnualTax(inc({ w2Wages: 200_000, ...nq }), MFJ, code, 2026);
      const b = computeAnnualTax(inc({ w2Wages: 200_000, ...q }), MFJ, code, 2026);
      expect(a.stateTax).toBeCloseTo(0.05 * (550_000 - 32_200), 6);
      expect(b.stateTax).toBeCloseTo(a.stateTax, 6);
    } finally {
      delete (STATE_TAX_RULES as Record<string, StateTaxRule>)[code];
    }
  });
});
