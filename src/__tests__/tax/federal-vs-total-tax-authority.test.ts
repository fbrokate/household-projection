/** AUTHORITY — federal-only tax vs total income-tax burden. */

import { describe, it, expect } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";

const TAX_YEAR = 2025;

/** SINGLE, $100,000 of W-2 wages, nothing else. The shared KAT baseline. */
function baseline(): TaxableIncome {
  return { ...emptyTaxableIncome(), w2Wages: 100_000 };
}

// ── The hand-computed federal figure, used by every case below. ──
//
// AGI = 100,000 (no SE tax → no SE deduction) Std deduction = 15,750 Taxable income = 84,250
const FEDERAL_TOTAL_TAX = 13_449.0;

// NY (TY2025, NY IT-201-I p.33). Conformity base = federal AGI, then NY's own
// single standard deduction of 8,000 → NY taxable income 92,000. NY AGI is
// 100,000, which is BELOW the 107,650 tax-table-benefit recapture floor, so the
// plain rate schedule applies unmodified.
//   4.00% × ( 8,500 − 0)      =  8,500 × 0.0400 =   340.00
//   4.50% × (11,700 −  8,500) =  3,200 × 0.0450 =   144.00
//   5.25% × (13,900 − 11,700) =  2,200 × 0.0525 =   115.50
//   5.50% × (80,650 − 13,900) = 66,750 × 0.0550 = 3,671.25
//   6.00% × (92,000 − 80,650) = 11,350 × 0.0600 =   681.00
//                                               ------------
//   NY state tax                                = 4,951.75
const NY_STATE_TAX = 4_951.75;

const NYC_CITY_TAX = 3_441.09;

// ── KAT 1 — NO STATE TAX: the two figures must agree EXACTLY. ──

describe("household with NO state tax — federal-only === total burden", () => {
  const r = computeAnnualTax(baseline(), "SINGLE", null, TAX_YEAR);

  it("federalTotalTax matches the hand-computed 13,449.00", () => {
    expect(r.federalTotalTax).toBeCloseTo(FEDERAL_TOTAL_TAX, 2);
  });

  it("stateTax and cityTax are both zero", () => {
    expect(r.stateTax).toBe(0);
    expect(r.cityTax).toBe(0);
  });

  /**
   * The load-bearing assertion. With no state or city tax the two figures describe the same
   * dollars, so they must be exactly equal.
   */
  it("federalTotalTax === totalIncomeTaxBurden (exactly)", () => {
    expect(r.totalIncomeTaxBurden).toBe(r.federalTotalTax);
  });

  it("effectiveFederalRate === effectiveTotalRate (exactly)", () => {
    expect(r.effectiveTotalRate).toBe(r.effectiveFederalRate);
    // 13,449.00 / 100,000 gross = 0.13449
    expect(r.effectiveFederalRate).toBeCloseTo(0.13449, 6);
  });
});

describe("household WITH state tax (NY) — the two figures diverge", () => {
  const r = computeAnnualTax(baseline(), "SINGLE", "NY", TAX_YEAR);

  it("NY state tax matches the hand-computed 4,951.75", () => {
    expect(r.stateTax).toBeCloseTo(NY_STATE_TAX, 2);
  });

  it("totalIncomeTaxBurden = federal + state = 18,400.75", () => {
    // 13,449.00 + 4,951.75 = 18,400.75
    expect(r.totalIncomeTaxBurden).toBeCloseTo(18_400.75, 2);
    expect(r.totalIncomeTaxBurden - r.federalTotalTax).toBeCloseTo(NY_STATE_TAX, 2);
  });

  it("the two figures are NOT equal (proves KAT 1 is not vacuous)", () => {
    expect(r.totalIncomeTaxBurden).not.toBe(r.federalTotalTax);
  });

  it("effective rates decompose: federal + state = total", () => {
    // 0.13449 + 0.0495175 = 0.1840075
    expect(r.effectiveFederalRate).toBeCloseTo(0.13449, 6);
    expect(r.effectiveStateRate).toBeCloseTo(0.0495175, 6);
    expect(r.effectiveTotalRate).toBeCloseTo(0.1840075, 6);
    expect(r.effectiveFederalRate + r.effectiveStateRate).toBeCloseTo(r.effectiveTotalRate, 10);
  });
});

// ── KAT 3 — STATE + CITY: three-way decomposition. ──

describe("household with state AND city tax (NY + NYC)", () => {
  const r = computeAnnualTax(baseline(), "SINGLE", "NY", TAX_YEAR, undefined, "NYC");

  it("NYC city tax matches the hand-computed 3,441.09", () => {
    expect(r.cityTax).toBeCloseTo(NYC_CITY_TAX, 2);
  });

  it("federalTotalTax is UNCHANGED by the presence of city tax", () => {
    expect(r.federalTotalTax).toBeCloseTo(FEDERAL_TOTAL_TAX, 2);
  });

  it("totalIncomeTaxBurden = federal + state + city = 21,841.84", () => {
    // 13,449.00 + 4,951.75 + 3,441.09 = 21,841.84
    expect(r.totalIncomeTaxBurden).toBeCloseTo(21_841.84, 2);
    expect(r.totalIncomeTaxBurden).toBeCloseTo(
      r.federalTotalTax + r.stateTax + r.cityTax,
      6,
    );
  });
});

// ── KAT 4 — the federal figure must carry SE tax and AMT. ──
//
// The pre-fix `year-end-projection.projectedFederalTax` was hand-summed as `federalIncomeTax +
// additionalMedicareTax + niit`, silently dropping AMT and self-employment tax. §6654(f)
// defines "tax" as chapter 1 (income tax + AMT) plus chapter 2 (SE tax) plus chapter 2A
// (NIIT), so both omissions understate the safe-harbor base. This pins the composition.
//
// SINGLE, $100,000 of SELF-EMPLOYMENT income, no state, QBI explicitly zeroed so the §199A
// deduction does not enter the hand computation.
//
//   SE taxable base   = 100,000 × 0.9235          = 92,350.00
//   SS wage base 2025 = 176,100 → full base taxed
//   SE SS tax         = 92,350 × 0.124            = 11,451.40
//   SE Medicare tax   = 92,350 × 0.029            =  2,678.15
//   selfEmploymentTax                             = 14,129.55
//   SE deduction      = 14,129.55 × 0.50          =  7,064.775
//
//   AGI               = 100,000 − 7,064.775       = 92,935.225
//   Std deduction     = 15,750
//   Taxable income    = 77,185.225                (QBI = 0 by input)
//
//   10% × 11,925                                  =  1,192.50
//   12% × (48,475 − 11,925) = 36,550              =  4,386.00
//   22% × (77,185.225 − 48,475) = 28,710.225      =  6,316.2495
//                                                 ------------
//   federal income tax                            = 11,894.7495
//
// federalTotalTax = 11,894.7495 + 14,129.55 = 26,024.2995
//
// The OLD formula would have reported 11,894.75 — understating the federal safe-harbor base by
// the entire $14,129.55 of SE tax.

describe("federalTotalTax includes self-employment tax (§6654(f) chapter 2)", () => {
  const seIncome: TaxableIncome = {
    ...emptyTaxableIncome(),
    selfEmploymentIncome: 100_000,
    qualifiedBusinessIncome: 0, // keep §199A out of the hand computation
  };
  const r = computeAnnualTax(seIncome, "SINGLE", null, TAX_YEAR);

  it("self-employment tax is 14,129.55", () => {
    expect(r.selfEmploymentTax).toBeCloseTo(14_129.55, 2);
  });

  it("federal income tax (after credits) is 11,894.75", () => {
    expect(r.federalIncomeTax).toBeCloseTo(11_894.7495, 2);
  });

  it("federalTotalTax is 26,024.30 — SE tax INCLUDED", () => {
    expect(r.federalTotalTax).toBeCloseTo(26_024.2995, 2);
  });

  it("federalTotalTax is exactly the sum of its five federal legs", () => {
    expect(r.federalTotalTax).toBeCloseTo(
      r.federalIncomeTax +
        r.amt.amtLiability +
        r.additionalMedicareTax +
        r.selfEmploymentTax +
        r.niit,
      6,
    );
  });

  it("the OLD (income-tax + addl-Medicare + NIIT) shape understates it by the SE tax", () => {
    const oldShape = r.federalIncomeTax + r.additionalMedicareTax + r.niit;
    expect(r.federalTotalTax - oldShape).toBeCloseTo(r.selfEmploymentTax, 6);
    expect(r.federalTotalTax - oldShape).toBeCloseTo(14_129.55, 2);
  });
});

// ── KAT 5 — the invariants, across a spread of households. ──

describe("INVARIANT: the federal / total split holds across households", () => {
  const cases: Array<{
    label: string;
    income: TaxableIncome;
    state: string | null;
    city: string | null;
  }> = [
    { label: "SINGLE 100K W2, no state", income: baseline(), state: null, city: null },
    { label: "SINGLE 100K W2, NY", income: baseline(), state: "NY", city: null },
    { label: "SINGLE 100K W2, NY + NYC", income: baseline(), state: "NY", city: "NYC" },
    { label: "SINGLE 100K W2, CA", income: baseline(), state: "CA", city: null },
    { label: "SINGLE 100K W2, TX (no income tax)", income: baseline(), state: "TX", city: null },
    {
      label: "SINGLE 300K W2 + 50K LTCG, NY (addl Medicare + NIIT active)",
      income: { ...emptyTaxableIncome(), w2Wages: 300_000, longTermCapitalGains: 50_000 },
      state: "NY",
      city: null,
    },
    {
      label: "MFJ 250K W2 + 20K SE, CA",
      income: { ...emptyTaxableIncome(), w2Wages: 250_000, selfEmploymentIncome: 20_000 },
      state: "CA",
      city: null,
    },
    { label: "zero income, no state", income: emptyTaxableIncome(), state: null, city: null },
  ];

  for (const c of cases) {
    const fs = c.label.startsWith("MFJ") ? "MARRIED_FILING_JOINTLY" : "SINGLE";
    const r = computeAnnualTax(c.income, fs, c.state, TAX_YEAR, undefined, c.city);

    it(`${c.label}: totalIncomeTaxBurden = federalTotalTax + state + city`, () => {
      expect(r.totalIncomeTaxBurden).toBeCloseTo(
        r.federalTotalTax + r.stateTax + r.cityTax,
        6,
      );
    });

    it(`${c.label}: federalTotalTax carries NO state or city dollars`, () => {
      // Removing the jurisdiction must leave the federal figure untouched.
      const federalOnlyRun = computeAnnualTax(c.income, fs, null, TAX_YEAR, undefined, null);
      expect(r.federalTotalTax).toBeCloseTo(federalOnlyRun.federalTotalTax, 6);
    });

    it(`${c.label}: totalTax = totalIncomeTaxBurden + regular payroll FICA`, () => {
      const regularFica = r.ficaTax - r.additionalMedicareParts.wages;
      expect(r.totalTax).toBeCloseTo(r.totalIncomeTaxBurden + regularFica, 6);
    });

    it(`${c.label}: no state tax ⇒ the two figures are exactly equal`, () => {
      if (r.stateTax === 0 && r.cityTax === 0) {
        expect(r.totalIncomeTaxBurden).toBe(r.federalTotalTax);
      } else {
        expect(r.totalIncomeTaxBurden).toBeGreaterThan(r.federalTotalTax);
      }
    });
  }
});
