/** KAT — NY tax-table-benefit RECAPTURE. */

import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import { nyRecaptureFor } from "../../tax/tax-data.js";

/** TY2023–2025 — Tax Law §601(d-4), the law these KATs were written against. */
const NY_RECAPTURE_CONSTANTS = nyRecaptureFor(2025).groups;

const TAX_YEAR = 2025; // TAX_DATA_LATEST_YEAR → no bracket/std-ded inflation

/** State tax for a wage-only return → federalAgi (= NY AGI) == wages. */
function stateTaxFor(
  filing:
    | "SINGLE"
    | "MARRIED_FILING_JOINTLY"
    | "HEAD_OF_HOUSEHOLD"
    | "MARRIED_FILING_SEPARATELY"
    | "QUALIFYING_WIDOW",
  wages: number,
): number {
  const income = emptyTaxableIncome();
  income.w2Wages = wages;
  return computeAnnualTax(income, filing, "NY", TAX_YEAR).stateTax;
}

// NY std deductions (federalAGI conformity): single/MFS/HoH $8,000, MFJ $16,050.
const NY_MFJ_STD = 16050;

describe("NY tax-table-benefit recapture vs IT-201-I worksheets", () => {
  describe("cumulative invariant — base[N+1] == base[N] + incremental[N]", () => {
    for (const [group, c] of Object.entries(NY_RECAPTURE_CONSTANTS)) {
      it(`${group}: holds across every band`, () => {
        for (let i = 0; i < c.bands.length - 1; i++) {
          expect(c.bands[i + 1].recaptureBase).toBe(
            c.bands[i].recaptureBase + c.bands[i].incrementalBenefit,
          );
        }
      });
    }
  });

  describe("first-principles anchors (first-band RecaptureBase)", () => {
    it("round(0.055 × 161,550 − rateScheduleTax(161,550)) = 333", () => {
      // rateScheduleTax(161550) MFJ = 686 + 290.25 + 225.75 + (161550-27900)*0.055 = 8552.75
      // 0.055 * 161550 - 8552.75 = 8885.25 - 8552.75 = 332.5 → published whole-dollar 333.
      expect(Math.round(0.055 * 161550 - 8552.75)).toBe(333);
      expect(NY_RECAPTURE_CONSTANTS.MFJ.bands[0].recaptureBase).toBe(333);
    });
    it("Single: round(0.06 × 215,400 − rateScheduleTax(215,400)) = 568", () => {
      // rateScheduleTax(215400) single = 340+144+115.5 + (80650-13900)*0.055 + (215400-80650)*0.06
      //   = 599.5 + 3671.25 + 8085 = 12355.75
      // 0.06 * 215400 - 12355.75 = 12924 - 12355.75 = 568.25 → published whole-dollar 568.
      expect(Math.round(0.06 * 215400 - 12355.75)).toBe(568);
      expect(NY_RECAPTURE_CONSTANTS.SINGLE.bands[0].recaptureBase).toBe(568);
    });
  });

  // ── FORM A — first-band recapture (taxable income ≤ first-band cap). ──
  describe("Form A — first-band phase-in + hard stop", () => {
    it("MFJ partial phase-in: NY AGI $130k (in $107,650–$157,650) → $6,083.38", () => {
      // wages = 130000 = NY AGI (between floor and hard-stop); taxable = 130000 - 16050 =
      // 113950 (≤ first-band cap 161550) → Form A partial phase-in:
      //   line3 = 113950 * 0.055 = 6267.25
      //   line4 = rateScheduleTax(113950)
      //         = 686 + 290.25 + 225.75 + (113950-27900)*0.055 = 5934.75
      //   line5 = 6267.25 - 5934.75 = 332.50
      //   line7 = round((130000-107650)/50000, 4) = round(0.447, 4) = 0.447
      //   tax   = 5934.75 + 332.50 * 0.447 = 6083.3775
      expect(stateTaxFor("MARRIED_FILING_JOINTLY", 130000)).toBeCloseTo(6083.3775, 2);
    });

    it("MFJ hard stop: NY AGI ≥ $157,650 → tax == taxable × 5.5%", () => {
      // wages = 160000 = NY AGI ≥ 157650; taxable = 160000 - 16050 = 143950 (≤ cap 161550).
      //   HARD STOP: tax = 143950 * 0.055 = 7917.25
      expect(stateTaxFor("MARRIED_FILING_JOINTLY", 160000)).toBeCloseTo(143950 * 0.055, 2);
    });

    it("Single hard stop: NY AGI ≥ $157,650 → tax == taxable × 6%", () => {
      // wages = 160000 = NY AGI ≥ 157650; taxable = 160000 - 8000 = 152000 (≤ cap 215400).
      //   HARD STOP: tax = 152000 * 0.06 = 9120
      expect(stateTaxFor("SINGLE", 160000)).toBeCloseTo(152000 * 0.06, 2);
    });
  });

  // ── FORM B — incremental bands (one per status). ──
  describe("Form B — incremental-band recapture", () => {
    it("MFJ band 1: taxable $250k, NY AGI ≥ band floor+50k → $14,999.75", () => {
      // wages = 266050 = NY AGI; taxable = 250000 (> cap 161550 → Form B band floor 161550).
      //   line3 = rateScheduleTax(250000)
      //         = 686+290.25+225.75 + (161550-27900)*0.055 + (250000-161550)*0.06
      //         = 1202 + 7350.75 + 5307 = 13859.75
      //   RecaptureBase 333, IncrementalBenefit 807, floor 161550
      //   line8 = round(min(266050-161550, 50000)/50000, 4) = 1.0
      //   tax   = 13859.75 + 333 + 807 * 1.0 = 14999.75
      expect(stateTaxFor("MARRIED_FILING_JOINTLY", 250000 + NY_MFJ_STD)).toBeCloseTo(
        14999.75,
        2,
      );
    });

    it("Single band 1: taxable $250k, NY AGI $258k → $16,853.86", () => {
      // wages = 258000 = NY AGI; taxable = 250000 (> cap 215400 → band floor 215400).
      //   line3 = rateScheduleTax(250000)
      //         = 599.5 + (80650-13900)*0.055 + (215400-80650)*0.06 + (250000-215400)*0.0685
      //         = 599.5 + 3671.25 + 8085 + 2370.10 = 14725.85
      //   RecaptureBase 568, IncrementalBenefit 1831, floor 215400
      //   line8 = round(min(258000-215400, 50000)/50000, 4) = round(0.852, 4) = 0.852
      //   tax   = 14725.85 + 568 + 1831 * 0.852 = 16853.862
      expect(stateTaxFor("SINGLE", 258000)).toBeCloseTo(16853.862, 2);
    });

    it("HoH band 1: taxable $396.8k, NY AGI ≥ floor+50k → Form B (HoH consts, HoH walk)", () => {
      expect(stateTaxFor("HEAD_OF_HOUSEHOLD", 408000)).toBeCloseTo(27180.875, 2);
    });
  });

  // ── FORM C — top (NY AGI > $25M → whole base flat 10.9%). ──
  describe("Form C — flat 10.9% above $25M NY AGI", () => {
    it("NY AGI $30M → taxable × 10.9%", () => {
      // wages = 30000000 = NY AGI > 25M; taxable = 30000000 - 16050 = 29983950.
      //   tax = 29983950 * 0.109 = 3268250.55
      expect(stateTaxFor("MARRIED_FILING_JOINTLY", 30000000)).toBeCloseTo(29983950 * 0.109, 0);
    });
  });

  describe("boundary at NY AGI $107,650", () => {
    it("at exactly $107,650 → plain rate schedule (no recapture)", () => {
      // wages = 107650 = NY AGI (NOT > 107650 → no recapture); taxable = 107650 - 16050 = 91600.
      //   plain rateScheduleTax(91600) MFJ
      //     = 686+290.25+225.75 + (91600-27900)*0.055 = 1202 + 3503.50 = 4705.50
      expect(stateTaxFor("MARRIED_FILING_JOINTLY", 107650)).toBeCloseTo(4705.5, 2);
    });

    it("just above $107,650 is continuous (phase-in fraction starts at 0)", () => {
      // wages = 107700 = NY AGI; taxable = 91650. line7 = round(50/50000,4) = 0.001.
      //   plain(91650) = 4705.50 + 50*0.055 = 4708.25
      //   line3 = 91650*0.055 = 5040.75 ; line4 = 4708.25 ; line5 = 332.50
      //   tax = 4708.25 + 332.50 * 0.001 = 4708.5825
      const justAbove = stateTaxFor("MARRIED_FILING_JOINTLY", 107700);
      expect(justAbove).toBeCloseTo(4708.5825, 2);
      // Strictly ≥ the plain schedule, by a tiny phase-in amount.
      expect(justAbove).toBeGreaterThan(4708.25 - 1e-9);
    });
  });

  describe("regression — NJ unaffected by the NY recapture", () => {
    it("NJ MFJ wages $250k → taxable $248k → plain Schedule II (no recapture add-back)", () => {
      // NJ has no std deduction; $1,000 × 2 exemptions → taxable = 248000. NJ Schedule II (MFJ):
      //   20000*0.014 = 280
      //   (50000-20000)*0.0175 = 525
      //   (70000-50000)*0.0245 = 490
      //   (80000-70000)*0.035  = 350
      //   (150000-80000)*0.05525 = 3867.50
      //   (248000-150000)*0.0637 = 6242.60
      //   = 280 + 525 + 490 + 350 + 3867.50 + 6242.60 = 11755.10
      const income = emptyTaxableIncome();
      income.w2Wages = 250000;
      expect(computeAnnualTax(income, "MARRIED_FILING_JOINTLY", "NJ", TAX_YEAR).stateTax).toBeCloseTo(
        11755.1,
        2,
      );
    });
  });
});
