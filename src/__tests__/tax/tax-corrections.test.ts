import { describe, it, expect } from "vitest";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import {
  CAPITAL_GAINS_BRACKETS_2026,
  NIIT_RATE,
  NIIT_THRESHOLD,
  getCapitalGainsBrackets,
  getStandardDeduction,
} from "../../tax/tax-data.js";

describe("1 · the NIIT threshold is statutory and does not move with the year", () => {
  // MFJ, $300,000 of investment income and nothing else.
  //   AGI 300,000 · threshold 250,000 · NII 300,000
  //   base = min(300,000, 300,000 − 250,000) = 50,000
  //   NIIT = 50,000 × 3.8% = 1,900
  const income = { ...emptyTaxableIncome(), investmentIncome: 300_000 };
  const niitIn = (year: number) =>
    computeAnnualTax(income, "MARRIED_FILING_JOINTLY", null, year).niit;

  it("charges the statutory amount in the first projected year", () => {
    expect(niitIn(2026)).toBeCloseTo(1_900, 6);
  });

  it("charges the SAME amount fifty years out", () => {
    // Inflated at 2.5%, the 2076 threshold would be ≈ $880,900 and this household would owe
    // nothing at all. That is the surtax quietly switching itself off across the back half of
    // every projection.
    const inflated2076 = 250_000 * Math.pow(1.025, 50);
    expect(inflated2076).toBeGreaterThan(300_000); // the trap, stated
    expect(niitIn(2076)).toBeCloseTo(1_900, 6);
    expect(niitIn(2076)).toBe(niitIn(2026));
  });

  it("keeps the three statutory figures", () => {
    // IRC §1411(b). Not indexed — see the constant's own note.
    expect(NIIT_THRESHOLD.MARRIED_FILING_JOINTLY).toBe(250_000);
    expect(NIIT_THRESHOLD.QUALIFYING_WIDOW).toBe(250_000);
    expect(NIIT_THRESHOLD.MARRIED_FILING_SEPARATELY).toBe(125_000);
    expect(NIIT_THRESHOLD.SINGLE).toBe(200_000);
    expect(NIIT_THRESHOLD.HEAD_OF_HOUSEHOLD).toBe(200_000);
    expect(NIIT_RATE).toBe(0.038);
  });
});

describe("2 · the 2026 LTCG table is the statute, not a CPI extrapolation", () => {
  it("matches Rev. Proc. 2025-32 §4.03, all eight figures", () => {
    const zeroRateMax = (fs: keyof typeof CAPITAL_GAINS_BRACKETS_2026) =>
      CAPITAL_GAINS_BRACKETS_2026[fs][0].max;
    const fifteenMax = (fs: keyof typeof CAPITAL_GAINS_BRACKETS_2026) =>
      CAPITAL_GAINS_BRACKETS_2026[fs][1].max;

    expect(zeroRateMax("MARRIED_FILING_JOINTLY")).toBe(98_900);
    expect(zeroRateMax("MARRIED_FILING_SEPARATELY")).toBe(49_450);
    expect(zeroRateMax("HEAD_OF_HOUSEHOLD")).toBe(66_200);
    expect(zeroRateMax("SINGLE")).toBe(49_450); // "all other individuals"

    expect(fifteenMax("MARRIED_FILING_JOINTLY")).toBe(613_700);
    expect(fifteenMax("MARRIED_FILING_SEPARATELY")).toBe(306_850);
    expect(fifteenMax("HEAD_OF_HOUSEHOLD")).toBe(579_600);
    expect(fifteenMax("SINGLE")).toBe(545_500);

    // Surviving spouse is banded WITH joint filers in the Rev. Proc., not given a fourth set
    // of figures.
    expect(CAPITAL_GAINS_BRACKETS_2026.QUALIFYING_WIDOW).toEqual(
      CAPITAL_GAINS_BRACKETS_2026.MARRIED_FILING_JOINTLY,
    );
  });

  it("is reached by the getter, instead of the $99,117 it used to derive", () => {
    const cpiDerived = Math.round(96_700 * 1.025); // the 2025 figure, inflated

    expect(cpiDerived).toBe(99_117); // the trap, stated
    expect(
      getCapitalGainsBrackets("MARRIED_FILING_JOINTLY", 2026)[0].max,
    ).toBe(98_900);
  });

  it("inflates 2027 onward from 2026, not from 2025 — no double CPI year", () => {
    // Inflating the new statutory table by `targetYear − 2025` would compound an extra year
    // onto a figure that is already the 2026 answer.
    expect(getCapitalGainsBrackets("MARRIED_FILING_JOINTLY", 2027)[0].max).toBe(
      Math.round(98_900 * 1.025),
    );
  });

  it("charges 15% on the slice between the real bracket top and the old one", () => {
    // MFJ 2026 · $200,000 of long-term gain and nothing else.
    //   standard deduction 2026 = 32,200
    //   taxable income          = 200,000 − 32,200 = 167,800
    //   ordinary income         = 0, so the whole gain stacks from zero
    //   0% on the first 98,900 · 15% on 167,800 − 98,900 = 68,900
    //   tax = 68,900 × 0.15 = 10,335.00
    const deduction = getStandardDeduction("MARRIED_FILING_JOINTLY", 2026);
    expect(deduction).toBe(32_200);

    const r = computeAnnualTax(
      { ...emptyTaxableIncome(), longTermCapitalGains: 200_000 },
      "MARRIED_FILING_JOINTLY",
      null,
      2026,
    );
    expect(r.federalIncomeTax).toBeCloseTo(10_335, 6);
    // On the CPI-derived bracket the same household paid $32.55 less.
    expect(r.federalIncomeTax).not.toBeCloseTo(
      0.15 * (167_800 - 99_117),
      2,
    );
  });
});

describe("3 · qualified dividends share the preferential schedule", () => {
  const mfj2026 = (
    over: Partial<ReturnType<typeof emptyTaxableIncome>>,
  ) =>
    computeAnnualTax(
      { ...emptyTaxableIncome(), ...over },
      "MARRIED_FILING_JOINTLY",
      null,
      2026,
    );

  it("taxes a qualified dividend exactly like a long-term gain", () => {
    const asDividend = mfj2026({ qualifiedDividends: 200_000 });
    const asGain = mfj2026({ longTermCapitalGains: 200_000 });
    expect(asDividend.federalIncomeTax).toBeCloseTo(asGain.federalIncomeTax, 6);
    expect(asDividend.federalIncomeTax).toBeCloseTo(10_335, 6);
  });

  it("costs strictly less than the ordinary treatment it used to get", () => {
    // Before the field existed there was nowhere else for a dividend to go: the projection
    // engine's 2% estimate landed in `investmentIncome` and was taxed at ordinary rates, every
    // year of every horizon.
    const ordinary = mfj2026({ investmentIncome: 200_000 });
    const qualified = mfj2026({ qualifiedDividends: 200_000 });
    expect(qualified.federalIncomeTax).toBeLessThan(ordinary.federalIncomeTax);
    expect(ordinary.federalIncomeTax).toBeGreaterThan(20_000);
  });

  it("stacks WITH the long-term gain rather than filling the brackets twice", () => {
    // 100,000 of each must cost the same as 200,000 of either — one ladder.
    const split = mfj2026({
      qualifiedDividends: 100_000,
      longTermCapitalGains: 100_000,
    });
    expect(split.federalIncomeTax).toBeCloseTo(10_335, 6);
  });

  it("is still net investment income for NIIT, and still in AGI", () => {
    const r = mfj2026({ qualifiedDividends: 300_000 });
    expect(r.agi).toBeCloseTo(300_000, 6);
    expect(r.niit).toBeCloseTo(1_900, 6);
  });

  it("treats an omitted field as zero — the dozens of incumbent call sites", () => {
    const withField = mfj2026({ qualifiedDividends: 0, w2Wages: 150_000 });
    const withoutField = computeAnnualTax(
      { ...emptyTaxableIncome(), qualifiedDividends: undefined, w2Wages: 150_000 },
      "MARRIED_FILING_JOINTLY",
      null,
      2026,
    );
    expect(withoutField.totalTax).toBe(withField.totalTax);
  });
});
