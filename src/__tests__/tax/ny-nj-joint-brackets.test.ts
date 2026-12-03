/** KAT — NY + NJ MFJ launch-blocker tranche. */

import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import { STATE_TAX_RULES } from "../../tax/tax-data.js";

const TAX_YEAR = 2025; // TAX_DATA_LATEST_YEAR → no bracket/std-ded inflation

/** State tax for a wage-only return (federalAgi == wages → state base = wages − stateStdDed). */
function stateTaxFor(
  state: string,
  filing: "SINGLE" | "MARRIED_FILING_JOINTLY",
  wages: number,
): number {
  const income = emptyTaxableIncome();
  income.w2Wages = wages;
  return computeAnnualTax(income, filing, state, TAX_YEAR).stateTax;
}

// NY std deductions (federalAGI conformity): single $8,000, MFJ $16,050. NJ: $0.
const NY_SINGLE_STD = 8000;
const NY_MFJ_STD = 16050;

describe("NY + NJ MFJ launch-blocker — vs published DOR schedules", () => {
  // ── NY MFJ — CLEAN BAND (NY AGI ≤ $107,650): engine MUST equal published NY MFJ tax. ──
  describe("NY MFJ — clean band (≤ $107,650 AGI), engine == published", () => {
    it("NY MFJ taxable $60,000 → $2,967.50 (published)", () => {
      // wages = 60000 + 16050 std ded = 76050 → state taxable = 60000
      // NY MFJ schedule (mfjBrackets):
      //   17150 * 0.04                    = 686
      //   (23600-17150) * 0.045  = 6450  * 0.045  = 290.25
      //   (27900-23600) * 0.0525 = 4300  * 0.0525 = 225.75
      //   (60000-27900) * 0.055  = 32100 * 0.055  = 1765.50
      // Total = 2967.50
      expect(stateTaxFor("NY", "MARRIED_FILING_JOINTLY", 60000 + NY_MFJ_STD)).toBeCloseTo(
        2967.5,
        2,
      );
    });

    it("NY MFJ taxable $100,000 → $5,223.36 (Form A recapture, AGI $116,050)", () => {
      // wages = 100000 + 16050 std ded = 116050 = NY AGI → recapture fires (>$107,650).
      // Form A (taxable income 100000 ≤ first-band cap 161550), AGI 116050 in 107650–157650:
      //   line3 = 100000 * 0.055                                  = 5500
      //   line4 = rateScheduleTax(100000)
      //         = 686 + 290.25 + 225.75 + (100000-27900)*0.055    = 5167.50
      //   line5 = 5500 - 5167.50                                  = 332.50
      //   line7 = round((116050 - 107650) / 50000, 4) = round(0.168, 4) = 0.168
      //   tax   = 5167.50 + 332.50 * 0.168                        = 5223.36
      expect(stateTaxFor("NY", "MARRIED_FILING_JOINTLY", 100000 + NY_MFJ_STD)).toBeCloseTo(
        5223.36,
        2,
      );
    });
  });

  it("over-tax bug closed: NY MFJ < NY single for the same $90k base (sub-recapture)", () => {
    // The old mfjMultiplier:1 applied SINGLE brackets to MFJ → over-tax. The dedicated (wider)
    // MFJ schedule must produce a LOWER tax than the single schedule. Held below the recapture
    // floor on both sides to isolate the schedule difference.
    const mfj = stateTaxFor("NY", "MARRIED_FILING_JOINTLY", 90000 + NY_MFJ_STD);
    const single = stateTaxFor("NY", "SINGLE", 90000 + NY_SINGLE_STD);
    expect(mfj).toBeLessThan(single);
    // MFJ taxable 90000: 686 + 290.25 + 225.75 + (90000-27900)*0.055 = 1202 + 3415.50 =
    // 4617.50
    expect(mfj).toBeCloseTo(4617.5, 2);
    // Single taxable 90000: 340 + 144 + 115.50 + (80650-13900)*0.055 + (90000-80650)*0.06
    //   = 599.50 + 3671.25 + 561 = 4831.75
    expect(single).toBeCloseTo(4831.75, 2);
  });

  // ── NY single — rate cut (5.85→5.5%, 6.25→6%) lowers single tax vs the old rates. ──
  describe("NY single — post-2023 middle-class rate cut", () => {
    it("NY single taxable $120,000 → $6,863.03 (corrected rates + Form A recapture, AGI $128,000)", () => {
      // wages = 120000 + 8000 std = 128000 = NY AGI → Form A recapture (>$107,650).
      // plain rateScheduleTax(120000) on the rate-cut single schedule:
      //   0-8500   @0.04   = 340
      //   8500-11700 @0.045 = 144
      //   11700-13900 @0.0525 = 115.50
      //   13900-80650 @0.055 (was 0.0585) = 66750 * 0.055 = 3671.25
      //   80650-120000 @0.06 (was 0.0625) = 39350 * 0.06  = 2361
      //   line4 = 6631.75
      // Form A (taxable 120000 ≤ first-band cap 215400), AGI 128000 in 107650–157650:
      //   line3 = 120000 * 0.06 = 7200 ; line5 = 7200 - 6631.75 = 568.25
      //   line7 = round((128000 - 107650) / 50000, 4) = round(0.407, 4) = 0.407
      //   tax   = 6631.75 + 568.25 * 0.407 = 6863.02775
      expect(stateTaxFor("NY", "SINGLE", 120000 + NY_SINGLE_STD)).toBeCloseTo(6863.03, 2);
    });

    it("rate cut still lowers tax: recapture-inclusive $6,863.03 < old-rate-no-recapture $6,963.75", () => {
      // Old stale rates (5.85% / 6.25%) on the same $120k base, no recapture:
      //   599.50 + 66750*0.0585 + 39350*0.0625 = 599.50 + 3904.875 + 2459.375 = 6963.75
      // Even with the recapture add-back, the rate cut keeps the corrected schedule lower.
      const corrected = stateTaxFor("NY", "SINGLE", 120000 + NY_SINGLE_STD);
      expect(corrected).toBeLessThan(6963.75);
    });
  });

  // ── NJ MFJ — Schedule II (no recapture → engine == published everywhere). ──
  describe("NJ MFJ — Schedule II vs Schedule I (single)", () => {
    it("NJ MFJ wages $60,000 → taxable $58,000 → $1,001.00 (Schedule II, published)", () => {
      // NJ std ded = 0; $1,000 × 2 exemptions → state taxable = 58000
      // Schedule II:
      //   20000 * 0.014                   = 280
      //   (50000-20000) * 0.0175 = 30000 * 0.0175 = 525
      //   (58000-50000) * 0.0245 = 8000 * 0.0245 = 196
      // Total = 1001.00
      expect(stateTaxFor("NJ", "MARRIED_FILING_JOINTLY", 60000)).toBeCloseTo(1001.0, 2);
    });

    it("NJ MFJ wages $120,000 → taxable $118,000 → $3,744.50 (Schedule II, published)", () => {
      // Schedule II on 120000 − $1,000 × 2 exemptions = 118000:
      //   280 + 525 + (70000-50000)*0.0245 + (80000-70000)*0.035 + (118000-80000)*0.05525
      //   = 280 + 525 + 490 + 350 + 38000*0.05525 = 1645 + 2099.50 = 3744.50
      expect(stateTaxFor("NJ", "MARRIED_FILING_JOINTLY", 120000)).toBeCloseTo(3744.5, 2);
    });

    it("Schedule II (MFJ) differs from Schedule I (single) in the $50k–$150k range", () => {
      // At $120k: Schedule I (single) = 1822.50 region tax higher than Schedule II.
      //   Single on 120000 − $1,000 exemption = 119000:
      //   280 + (35000-20000)*0.0175 + (40000-35000)*0.035 + (75000-40000)*0.05525
      //           + (119000-75000)*0.0637 = 280 + 262.50 + 175 + 1933.75 + 2802.80 = 5454.05
      const mfj = stateTaxFor("NJ", "MARRIED_FILING_JOINTLY", 120000);
      const single = stateTaxFor("NJ", "SINGLE", 120000);
      expect(single).toBeCloseTo(5454.05, 2);
      expect(mfj).toBeLessThan(single);
    });
  });

  // ── Recapture-inclusive — engine now matches published NY tax above $107,650. ──
  describe("NY MFJ > $107,650 — RECAPTURE", () => {
    it("NY MFJ taxable $534,433 → $36,608.21 (Form B recapture, matches published)", () => {
      // wages = 534433 + 16050 std = 550483 = NY AGI. Form B band (taxable 534433 in
      // 323200–2155350 → bandFloor 323200, RecaptureBase 1140, IncrementalBenefit 2747):
      //   line3 = rateScheduleTax(534433)
      //         = 686 + 290.25 + 225.75 + (161550-27900)*0.055 + (323200-161550)*0.06
      //           + (534433-323200)*0.0685
      //         = 1202 + 7350.75 + 9699 + 14469.4605                 = 32721.2105
      //   line8 = round(min(550483 - 323200, 50000) / 50000, 4)      = 1.0000
      //   tax   = 32721.2105 + 1140 + 2747 * 1.0                      = 36608.2105
      // Published NY MFJ tax on this return ≈ $36,608 — the recapture closes the gap.
      expect(stateTaxFor("NY", "MARRIED_FILING_JOINTLY", 534433 + NY_MFJ_STD)).toBeCloseTo(
        36608.21,
        2,
      );
    });
  });

  // ── Schema invariant — only NY + NJ carry explicit mfjBrackets. ──
  it("NY and NJ declare mfjBrackets; VA and OH (genuine single-schedule) do not", () => {
    expect(STATE_TAX_RULES.NY.mfjBrackets).toBeDefined();
    expect(STATE_TAX_RULES.NJ.mfjBrackets).toBeDefined();
    // VA + OH genuinely use one schedule for all statuses (mfjMultiplier:1) — must NOT sprout
    // an mfjBrackets table.
    expect(STATE_TAX_RULES.VA.mfjBrackets).toBeUndefined();
    expect(STATE_TAX_RULES.OH.mfjBrackets).toBeUndefined();
  });
});
