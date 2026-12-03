import { describe, it, expect, afterAll } from "vitest";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import { STATE_TAX_RULES, type StateTaxRule } from "../../tax/tax-data.js";

const TAX_YEAR = 2025;

const REAL_STATE_CODES = Object.keys(STATE_TAX_RULES);

/** Run the engine and return ONLY the state tax for a wage-only income with optional LTCG. */
function stateTaxFor(
  state: string,
  filing: "SINGLE" | "MARRIED_FILING_JOINTLY",
  wages: number,
  ltcg = 0,
): number {
  const income = emptyTaxableIncome();

  income.w2Wages = wages;
  income.longTermCapitalGains = ltcg;
  return computeAnnualTax(income, filing, state, TAX_YEAR).stateTax;
}

describe("behavior-preserving state-tax KAT", () => {
  const CASES: Array<{
    label: string;
    state: string;
    filing: "SINGLE" | "MARRIED_FILING_JOINTLY";
    wages: number;
    expected: number;
  }> = [
    // ── Flat states ──
    { label: "AZ single $120k (flat 2.5%, stdDed 14600)", state: "AZ", filing: "SINGLE", wages: 120000, expected: 2635 },
    { label: "AZ MFJ $500k (flat 2.5%, stdDed 29200)", state: "AZ", filing: "MARRIED_FILING_JOINTLY", wages: 500000, expected: 11770 },
    { label: "CO single $40k (flat 4.4%, stdDed 14600)", state: "CO", filing: "SINGLE", wages: 40000, expected: 1117.6 },

    // ── Progressive, mfjMultiplier = 2 ──
    // CA re-scored at FTB's TY2025 law: Schedule X / Y,
    // std 5,706 / 11,412, exemption credit 153 / 306 (phase-out over 252,203 / 504,411),
    // the 1% BHST over $1M of taxable income for every status.
    //   single 120k: taxable 114,294 → 3,201.97 + 9.3% × 41,570 = 7,067.98 − 153 = 6,914.98 (was 7,297.63)
    //   MFJ 500k: taxable 488,588 → 6,403.94 + 9.3% × 343,140 = 38,315.96 − 306 = 38,009.96 (was 38,775.26)
    //   MFJ 2M: taxable 1,988,588 → 144,439.65 + 12.3% × 502,682 = 206,269.54 (credit 0)
    //           + 1% × 988,588 = 9,885.88 → 216,155.42 (was 208,615.48 — the surtax started at $2M)
    { label: "CA single $120k (Schedule X, std 5,706, credit 153)", state: "CA", filing: "SINGLE", wages: 120000, expected: 6914.98 },
    { label: "CA MFJ $500k (Schedule Y, std 11,412, credit 306)", state: "CA", filing: "MARRIED_FILING_JOINTLY", wages: 500000, expected: 38009.96 },
    { label: "CA MFJ $2M (Schedule Y top band + 1% BHST over $1M)", state: "CA", filing: "MARRIED_FILING_JOINTLY", wages: 2000000, expected: 216155.42 },
    { label: "MN MFJ $500k (×2 brackets, stdDed 29150)", state: "MN", filing: "MARRIED_FILING_JOINTLY", wages: 500000, expected: 36099.135 },

    // ── Progressive — NY single rate cut + NY MFJ dedicated schedule + recapture ──
    // NY single: 13900-80650 now 5.5% (was 5.85%), 80650-215400 now 6% (was 6.25%).
    //   plain rateScheduleTax(112000) = 4951.75 (first 92k) + 20000*0.06 = 6151.75
    // AGI = wages = 120000 > 107650 → Form A recapture (taxable 112000 ≤ cap 215400):
    //   line3 = 112000 * 0.06 = 6720 ; line4 = 6151.75 ; line5 = 568.25
    //   line7 = round((120000-107650)/50000, 4) = round(0.247, 4) = 0.247
    //   tax = 6151.75 + 568.25 * 0.247 = 6292.10775
    { label: "NY single $120k (9-br rate-cut + Form A recapture, stdDed 8000)", state: "NY", filing: "SINGLE", wages: 120000, expected: 6292.10775 },
    // NY MFJ uses mfjBrackets; AGI 500000 > 107650 → Form B recapture. taxable 483950 = 500000 - 16050.
    //   line3 = rateScheduleTax(483950) = 29263.125
    //   band floor 323200, RecaptureBase 1140, IncrementalBenefit 2747
    //   line8 = round(min(500000-323200, 50000)/50000, 4) = 1.0
    //   tax = 29263.125 + 1140 + 2747 * 1.0 = 33150.125 (was 29263.125 pre-recapture)
    { label: "NY MFJ $500k (mfjBrackets + Form B recapture)", state: "NY", filing: "MARRIED_FILING_JOINTLY", wages: 500000, expected: 33150.125 },
    { label: "OH single $120k (3-br, mult 1, stdDed 0)", state: "OH", filing: "SINGLE", wages: 120000, expected: 2782.3175 },
  ];

  for (const c of CASES) {
    it(`${c.label} → $${c.expected}`, () => {
      expect(stateTaxFor(c.state, c.filing, c.wages)).toBeCloseTo(c.expected, 2);
    });
  }

  it("no real state declares a non-ordinary capGains mode (shape only)", () => {
    for (const code of REAL_STATE_CODES) {
      expect(STATE_TAX_RULES[code].capGains.mode, `${code} should be ordinary`).toBe("ordinary");
    }
  });

  it("only CA, NY and NJ declare mfjBrackets", () => {
    // NY (wider-but-not-flat-2× schedule) + NJ (Schedule II) + CA (FTB's Schedule Y, CA-TABLE)
    // carry explicit MFJ tables; every other real state still resolves MFJ via mfjMultiplier
    // (×1 or ×2).
    const withMfjBrackets = REAL_STATE_CODES.filter(
      (code) => STATE_TAX_RULES[code].mfjBrackets !== undefined,
    );
    expect(withMfjBrackets.sort()).toEqual(["CA", "NJ", "NY"]);
  });
});

// ── Group 2 — NEW-MODE UNIT KATs (synthetic fixtures, fake states) ──

describe("new capGains-mode consumer math (synthetic states)", () => {
  // Fake state codes that do NOT collide with any real entry.
  const FIXTURES: Record<string, StateTaxRule> = {
    // Flat 5%, exclude 50% of LTCG, scope "all" → LTCG halved before tax.
    ZA: {
      name: "Testland-ExcludeAll",
      type: "flat",
      flatRate: 0.05,
      standardDeduction: 0,
      capGains: { mode: "excludePct", pct: 0.5, assetScope: "all" },
    },
    // Same exclusion but scope excludesSecurities → exclusion does NOT reach a brokerage
    // portfolio → treated as ordinary (no subtraction). Mirrors VT.
    ZB: {
      name: "Testland-ExcludeSecurities",
      type: "flat",
      flatRate: 0.05,
      standardDeduction: 0,
      capGains: { mode: "excludePct", pct: 0.5, assetScope: "excludesSecurities" },
    },
    // realPropertyOnly scope → also ordinary for securities. Mirrors ID.
    ZR: {
      name: "Testland-RealPropertyOnly",
      type: "flat",
      flatRate: 0.05,
      standardDeduction: 0,
      capGains: { mode: "excludePct", pct: 0.6, assetScope: "realPropertyOnly" },
    },
    // Ordinary income at flat 6%, LTCG at a flat preferential 3%. Mirrors MT shape.
    ZP: {
      name: "Testland-Preferential",
      type: "flat",
      flatRate: 0.06,
      standardDeduction: 0,
      capGains: { mode: "preferentialRate", rate: 0.03 },
    },
    // Progressive [0–50k @ 2%, 50k+ @ 10%], LTCG capped at 5%. Mirrors HI alt-tax cap.
    ZC: {
      name: "Testland-FlatCap",
      type: "progressive",
      brackets: [
        { min: 0, max: 50000, rate: 0.02 },
        { min: 50000, max: Infinity, rate: 0.1 },
      ],
      mfjMultiplier: 2,
      standardDeduction: 0,
      capGains: { mode: "flatCap", maxRate: 0.05 },
    },
    // Progressive state with an EXPLICIT MFJ schedule that is NOT 2× the single one. Single:
    // [0–50k @ 4%, 50k+ @ 8%]; MFJ: [0–60k @ 4%, 60k+ @ 8%] (a 1.2× edge, not 2×).
    ZM: {
      name: "Testland-ExplicitMFJ",
      type: "progressive",
      brackets: [
        { min: 0, max: 50000, rate: 0.04 },
        { min: 50000, max: Infinity, rate: 0.08 },
      ],
      mfjBrackets: [
        { min: 0, max: 60000, rate: 0.04 },
        { min: 60000, max: Infinity, rate: 0.08 },
      ],
      mfjMultiplier: 2, // present but MUST be ignored when mfjBrackets exists
      standardDeduction: 0,
      capGains: { mode: "ordinary" },
    },
  };

  // Inject the fakes; STATE_TAX_RULES is a plain object so this is a clean runtime mount.
  Object.assign(STATE_TAX_RULES, FIXTURES);
  afterAll(() => {
    for (const code of Object.keys(FIXTURES)) {
      delete STATE_TAX_RULES[code];
    }
  });

  it("excludePct scope=all: 50% of LTCG excluded → (200k − 0.5·100k)·5% = $7,500", () => {
    // stateTaxable = 200000 − 50000 = 150000; ×5% = 7500
    expect(stateTaxFor("ZA", "SINGLE", 100000, 100000)).toBeCloseTo(7500, 2);
  });

  it("excludePct scope=excludesSecurities: exclusion does NOT reach securities → 200k·5% = $10,000", () => {
    expect(stateTaxFor("ZB", "SINGLE", 100000, 100000)).toBeCloseTo(10000, 2);
  });

  it("excludePct scope=realPropertyOnly: ordinary for securities → 200k·5% = $10,000", () => {
    expect(stateTaxFor("ZR", "SINGLE", 100000, 100000)).toBeCloseTo(10000, 2);
  });

  it("preferentialRate: ordinary 100k·6% + LTCG 100k·3% = $9,000", () => {
    // ordinaryBase = 200000 − 100000 (LTCG) − 0 (stdDed) = 100000 → 6000
    // ltcgTax = 100000 × 3% = 3000 → total 9000
    expect(stateTaxFor("ZP", "SINGLE", 100000, 100000)).toBeCloseTo(9000, 2);
  });

  it("flatCap: LTCG marginal rate (10%) exceeds 5% cap → tax = $11,000 (vs $16,000 uncapped)", () => {
    // base = 50000·2% + 150000·10% = 1000 + 15000 = 16000 LTCG slice (top 100k) marginal cost
    // = 16000 − applyBrackets(100k) = 16000 − 6000 = 10000 capped cost = 100000 × 5% = 5000 <
    // 10000 → refund 5000 → 11000
    expect(stateTaxFor("ZC", "SINGLE", 100000, 100000)).toBeCloseTo(11000, 2);
  });

  it("flatCap: when LTCG marginal rate is already below the cap, no adjustment", () => {
    // AGI = 40000 wages + 0 LTCG... use small LTCG fully inside the 2% bracket. wages=10000,
    // LTCG=20000 → stateTaxable=30000, all in 2% bracket. base = 30000·2% = 600. LTCG slice
    // marginal = 600 − applyBrackets(10000)=600−200=400. capped = 20000·5% = 1000 > 400 → NO
    // refund → tax stays 600.
    expect(stateTaxFor("ZC", "SINGLE", 10000, 20000)).toBeCloseTo(600, 2);
  });

  it("mfjBrackets: explicit MFJ schedule used directly, mfjMultiplier ignored", () => {
    expect(stateTaxFor("ZM", "MARRIED_FILING_JOINTLY", 200000)).toBeCloseTo(13600, 2);
  });

  it("mfjBrackets: single filer still uses the single schedule (mfjBrackets inert)", () => {
    expect(stateTaxFor("ZM", "SINGLE", 200000)).toBeCloseTo(14000, 2);
  });
});
