import { describe, it, expect } from "vitest";
import {
  computeAMT,
  getAMTYearConstants,
  amtPhaseOutRate,
  type AMTInput,
} from "../../tax/amt.js";
import { computeAnnualTax, type TaxableIncome } from "../../tax/tax-engine.js";
import type { FilingStatus } from "../../tax/tax-data.js";

const MFJ: FilingStatus = "MARRIED_FILING_JOINTLY";

function amtInput(overrides: Partial<AMTInput>): AMTInput {
  return {
    regularTaxableIncome: 0,
    regularTax: 0,
    saltDeducted: 0,
    stateRefundIncluded: 0,
    isoExerciseGains: 0,
    otherPreferenceItems: 0,
    deductionMethod: "standard",
    itemizedTotal: null,
    standardDeduction: 32200,
    filingStatus: MFJ,
    taxYear: 2026,
    ...overrides,
  };
}

function income(w2Wages: number, longTermCapitalGains: number): TaxableIncome {
  return {
    w2Wages,
    selfEmploymentIncome: 0,
    rentalIncome: 0,
    investmentIncome: 0,
    shortTermCapitalGains: 0,
    longTermCapitalGains,
    pensionIncome: 0,
    socialSecurityBenefits: 0,
    rothWithdrawals: 0,
    otherIncome: 0,
  };
}

describe("a $350,000 gain carries no AMT", () => {
  const r = computeAMT(
    amtInput({
      regularTaxableIncome: 517800,
      regularTax: 78840,
      longTermGainAndQualifiedDividends: 350000,
      regularOrdinaryTaxable: 167800,
    }),
  );

  it("AMTI, exemption and the tentative minimum tax are the stated ones", () => {
    expect(r.amti).toBe(550000);
    expect(r.amtExemptionAfterPhaseOut).toBe(140200);
    expect(r.tentativeMinimumTax).toBeCloseTo(68048, 2);
  });

  it("AMT is $0", () => {
    expect(r.amtLiability).toBe(0);
    expect(r.isAMTTriggered).toBe(false);
  });

  it("through computeAnnualTax (relational): the gain is taxed as for regular tax, AMT = TMT − the engine's regular tax", () => {
    // AMT ordinary part = 550,000 − 140,200 − 350,000 = 59,800, independent of the ordinary
    // brackets. Part III then taxes the gain on the regular schedule, placed on the engine's
    // OWN regular ordinary income — so the gain's AMT tax is the engine's regular gain tax:
    // the 1040 tax with the gain less the 1040 tax without it.
    expectPartIIIRelation(200000, 350000, 59800);

    const without = computeAnnualTax(income(200000, 0), MFJ, "TX", 2026, 0);
    const t = computeAnnualTax(income(200000, 350000), MFJ, "TX", 2026, 0);
    expect(t.amt.amtLiability).toBe(Math.max(0, 15548 - without.federalIncomeTax));
    expect(t.amt.amtLiability).toBe(0);
  });
});

/** The engine-level Part III relation. */
function expectPartIIIRelation(wages: number, gain: number, amtOrdinaryPart: number): void {
  const withGain = computeAnnualTax(income(wages, gain), MFJ, "TX", 2026, 0);
  const without = computeAnnualTax(income(wages, 0), MFJ, "TX", 2026, 0);
  const regularGainTax = withGain.federalIncomeTax - without.federalIncomeTax;
  const tmt = amtOrdinaryPart * 0.26 + regularGainTax;
  expect(withGain.amt.tentativeMinimumTax).toBeCloseTo(tmt, 2);
  expect(withGain.amt.amtLiability).toBeCloseTo(Math.max(0, tmt - withGain.federalIncomeTax), 2);
}

describe("a $13.5M gain: the bands sit on REGULAR ordinary income", () => {
  const r = computeAMT(
    amtInput({
      regularTaxableIncome: 13667800,
      regularTax: 2704045,
      longTermGainAndQualifiedDividends: 13500000,
      regularOrdinaryTaxable: 167800,
    }),
  );

  it("exemption fully phased out", () => {
    expect(r.amti).toBe(13700000);
    expect(r.amtExemptionAfterPhaseOut).toBe(0);
  });

  it("TMT 2,729,705 and AMT 25,660 — not 27,270", () => {
    expect(r.tentativeMinimumTax).toBeCloseTo(2729705, 2);
    expect(r.amtLiability).toBeCloseTo(25660, 2);
  });

  it("through computeAnnualTax (relational): AMT = 26% × 200,000 − the engine's regular ordinary tax", () => {
    // Exemption 0, so the AMT ordinary part is the wages. Positioned on the AMT ordinary part
    // instead, the 15% band would widen by the standard deduction and this goes red.
    expectPartIIIRelation(200000, 13500000, 200000);

    for (const cpi of [undefined, 0]) {
      const without = computeAnnualTax(income(200000, 0), MFJ, "TX", 2026, cpi);
      const t = computeAnnualTax(income(200000, 13500000), MFJ, "TX", 2026, cpi);
      expect(t.amt.amtLiability).toBeCloseTo(52000 - without.federalIncomeTax, 2);
    }
  });

  it.todo(
    "through computeAnnualTax prints AMT 25,660 absolute — needs the 2026 ordinary brackets " +
      "and standard deduction of Rev. Proc. 2025-32",
  );
});

describe("Part III line 28 = line 26 (line 21) + line 27", () => {
  it("tentative minimum tax is exactly 160,000.00", () => {
    const r = computeAMT(
      amtInput({
        regularTaxableIncome: 1047800,
        regularTax: 169280,
        longTermGainAndQualifiedDividends: 1000000,
        regularOrdinaryTaxable: 47800,
        standardDeduction: 32200,
        cpiRate: 0,
      }),
    );
    expect(r.tentativeMinimumTax).toBe(160000);
    expect(r.amtLiability).toBe(0);
  });
});

describe("the 2026 phase-out", () => {
  it("publishes the 2026 row for every filing status", () => {
    const row = (fs: FilingStatus) => getAMTYearConstants(fs, 2026);
    expect(row("MARRIED_FILING_JOINTLY")).toEqual({
      exemption: 140200, phaseOutThreshold: 1000000, phaseOutRate: 0.5, rateBreakpoint: 244500,
    });
    expect(row("QUALIFYING_WIDOW")).toEqual(row("MARRIED_FILING_JOINTLY"));
    expect(row("SINGLE")).toEqual({
      exemption: 90100, phaseOutThreshold: 500000, phaseOutRate: 0.5, rateBreakpoint: 244500,
    });
    expect(row("HEAD_OF_HOUSEHOLD")).toEqual(row("SINGLE"));
    expect(row("MARRIED_FILING_SEPARATELY")).toEqual({
      exemption: 70100, phaseOutThreshold: 500000, phaseOutRate: 0.5, rateBreakpoint: 122250,
    });
  });

  it("the exemption is gone exactly at the Rev. Proc.'s complete-phaseout amounts", () => {
    const at = (fs: FilingStatus, amti: number) =>
      computeAMT(amtInput({ filingStatus: fs, regularTaxableIncome: amti, standardDeduction: 0 }))
        .amtExemptionAfterPhaseOut;
    expect(at("MARRIED_FILING_JOINTLY", 1280400)).toBe(0);
    expect(at("MARRIED_FILING_JOINTLY", 1000000)).toBe(140200);
    expect(at("MARRIED_FILING_JOINTLY", 1280398)).toBeGreaterThan(0);
    expect(at("SINGLE", 680200)).toBe(0);
    expect(at("MARRIED_FILING_SEPARATELY", 640200)).toBe(0);
  });

  it("25 cents through 2025, 50 cents from 2026", () => {
    expect(amtPhaseOutRate(2025)).toBe(0.25);
    expect(amtPhaseOutRate(2026)).toBe(0.5);
    expect(amtPhaseOutRate(2040)).toBe(0.5);
  });
});

describe("AMT constants move with the caller's cpiRate", () => {
  it("computeAMT at cpiRate 0 for 2029 returns the 2026 constants", () => {
    const r = computeAMT(
      amtInput({ taxYear: 2029, cpiRate: 0, regularTaxableIncome: 1100000, standardDeduction: 0 }),
    );
    expect(r.amtExemption).toBe(140200);
    expect(r.phaseOutThreshold).toBe(1000000);
    expect(r.rateBreakpoint).toBe(244500);
    expect(r.phaseOutRate).toBe(0.5);
  });

  it("computeAnnualTax threads its cpiRate into the AMT", () => {
    const t = computeAnnualTax(income(200000, 0), MFJ, "TX", 2029, 0);
    expect(t.amt.amtExemption).toBe(140200);
    expect(t.amt.rateBreakpoint).toBe(244500);
  });
});

// ── The 2024 and 2025 breakpoints ───────────────────────
describe("28% breakpoints — Rev. Proc. 2023-34 / 2024-40 §3.11", () => {
  it("2024 is $232,600, $116,300 separate", () => {
    expect(getAMTYearConstants("MARRIED_FILING_JOINTLY", 2024).rateBreakpoint).toBe(232600);
    expect(getAMTYearConstants("HEAD_OF_HOUSEHOLD", 2024).rateBreakpoint).toBe(232600);
    expect(getAMTYearConstants("MARRIED_FILING_SEPARATELY", 2024).rateBreakpoint).toBe(116300);
  });

  it("2025 is $239,100, $119,550 separate (Form 6251 (2025) line 18)", () => {
    expect(getAMTYearConstants("MARRIED_FILING_JOINTLY", 2025).rateBreakpoint).toBe(239100);
    expect(getAMTYearConstants("SINGLE", 2025).rateBreakpoint).toBe(239100);
    expect(getAMTYearConstants("MARRIED_FILING_SEPARATELY", 2025).rateBreakpoint).toBe(119550);
  });
});

describe("no gain, tax year ≤ 2025: byte-identical to the flat computation", () => {
  const LEGACY = {
    2024: { MFJ: [133300, 1218700, 232600], SINGLE: [85700, 609350, 232600] },
    2025: { MFJ: [137000, 1252700, 239100], SINGLE: [88100, 626350, 239100] },
  } as const;

  function legacyTmt(amti: number, year: 2024 | 2025, fs: "MFJ" | "SINGLE"): number {
    const [ex, th, bp] = LEGACY[year][fs];
    const exemption = amti > th ? Math.max(0, ex - (amti - th) * 0.25) : ex;
    const base = Math.max(0, amti - exemption);
    return base <= bp ? base * 0.26 : bp * 0.26 + (base - bp) * 0.28;
  }

  for (const year of [2024, 2025] as const) {
    for (const fs of ["MFJ", "SINGLE"] as const) {
      for (const wages of [60000, 180000, 420000, 950000, 1600000, 3000000]) {
        it(`${year} ${fs} wages ${wages}`, () => {
          const status: FilingStatus = fs === "MFJ" ? MFJ : "SINGLE";
          const t = computeAnnualTax(income(wages, 0), status, "TX", year);
          const tmt = legacyTmt(t.amt.amti, year, fs);
          expect(t.amt.tentativeMinimumTax).toBe(tmt);
          expect(t.amt.amtLiability).toBe(Math.max(0, tmt - t.federalIncomeTax));
        });
      }
    }
  }
});
