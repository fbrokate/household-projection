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

describe("no real state declares any new field (behavior-preserving)", () => {
  it("no real state declares conformityBase", () => {
    for (const code of REAL_STATE_CODES) {
      expect(STATE_TAX_RULES[code].conformityBase, `${code} must not set conformityBase in Build B`).toBeUndefined();
    }
  });
  it("no real state declares localTax", () => {
    for (const code of REAL_STATE_CODES) {
      expect(STATE_TAX_RULES[code].localTax, `${code} must not set localTax in Build B`).toBeUndefined();
    }
  });
  it("no real state declares stateAMT", () => {
    for (const code of REAL_STATE_CODES) {
      expect(STATE_TAX_RULES[code].stateAMT, `${code} must not set stateAMT in Build B`).toBeUndefined();
    }
  });
  it("only CA declares surtax — the 1% BHST over $1M of taxable income (CA-TABLE, R&TC §17043)", () => {
    // CA-TABLE moved CA's §17043 tax out of a 13.3% bracket into this field. Every other real
    // state still declares none.
    for (const code of REAL_STATE_CODES) {
      if (code === "CA") continue;
      expect(STATE_TAX_RULES[code].surtax, `${code} must not set surtax`).toBeUndefined();
    }
    expect(STATE_TAX_RULES.CA.surtax).toEqual({ rate: 0.01, threshold: 1_000_000, base: "taxableIncome" });
  });
});

// ── Group 2 — NEW-FIELD UNIT KATs (synthetic fixtures, fake states) ──

describe("new-field consumer math (synthetic states)", () => {
  const FIXTURES: Record<string, StateTaxRule> = {
    // conformityBase: federalTaxableIncome — the state std deduction must NOT be
    // re-subtracted. Flat 5%. stdDed declared (10000) to PROVE it is ignored under this
    // conformity base. Mirrors ND/CO/SC shape.
    YT: {
      name: "Testland-FederalTaxableIncome",
      type: "flat",
      flatRate: 0.05,
      standardDeduction: 10000,
      conformityBase: "federalTaxableIncome",
      capGains: { mode: "ordinary" },
    },
    // Control twin of YT with DEFAULT conformity (federalAGI) — same flatRate + stdDed, so the
    // only difference is whether the state std deduction is subtracted.
    YA: {
      name: "Testland-FederalAGI-control",
      type: "flat",
      flatRate: 0.05,
      standardDeduction: 10000,
      capGains: { mode: "ordinary" },
    },
    // localTax county layer — flat 5% state + 2% defaultRate county on the same base. Mirrors
    // MD/IN county piggyback shape.
    YL: {
      name: "Testland-LocalTax",
      type: "flat",
      flatRate: 0.05,
      standardDeduction: 0,
      capGains: { mode: "ordinary" },
      localTax: { kind: "county", rateByCounty: { Alpha: 0.03, Beta: 0.01 }, defaultRate: 0.02 },
    },
    // surtax on taxableIncome — flat 5% + 1% surtax above 1,000,000 (CA MHS shape).
    YS: {
      name: "Testland-SurtaxTaxableIncome",
      type: "flat",
      flatRate: 0.05,
      standardDeduction: 0,
      capGains: { mode: "ordinary" },
      surtax: { rate: 0.01, threshold: 1_000_000, base: "taxableIncome" },
    },
    // surtax on agi — flat 5% + 2% surtax above 500,000 (base:"agi" path).
    YG: {
      name: "Testland-SurtaxAGI",
      type: "flat",
      flatRate: 0.05,
      standardDeduction: 0,
      capGains: { mode: "ordinary" },
      surtax: { rate: 0.02, threshold: 500_000, base: "agi" },
    },
    // stateAMT — DORMANT seam. Flat 5% + a stateAMT:{rate} that must be INERT (no AMTI).
    YM: {
      name: "Testland-StateAMT-dormant",
      type: "flat",
      flatRate: 0.05,
      standardDeduction: 0,
      capGains: { mode: "ordinary" },
      stateAMT: { rate: 0.07 },
    },
    // ownClasses GUARD — must NOT silently produce a generic bracket number; must throw.
    YO: {
      name: "Testland-OwnClasses-guard",
      type: "progressive",
      brackets: [
        { min: 0, max: 50000, rate: 0.04 },
        { min: 50000, max: Infinity, rate: 0.08 },
      ],
      mfjMultiplier: 1,
      standardDeduction: 0,
      conformityBase: "ownClasses",
      capGains: { mode: "ordinary" },
    },
  };

  Object.assign(STATE_TAX_RULES, FIXTURES);
  afterAll(() => {
    for (const code of Object.keys(FIXTURES)) {
      delete STATE_TAX_RULES[code];
    }
  });

  // ── conformityBase: federalTaxableIncome ──
  it("conformityBase=federalTaxableIncome: state std deduction NOT re-subtracted", () => {
    // SINGLE, wages 100000, 2025 federal std deduction (SINGLE) = 15750.
    // federalTaxableIncome = 100000 − 15750 = 84250. State base = 84250 (NO state stdDed).
    //   84250 × 5% = 4212.50.
    expect(stateTaxFor("YT", "SINGLE", 100000)).toBeCloseTo(4212.5, 2);
  });

  it("conformityBase=federalTaxableIncome vs federalAGI control: the −state-stdDed delta is exactly stdDed·rate", () => {
    // YA (federalAGI): base = federalAgi(100000) − state stdDed(10000) = 90000 → ×5% = 4500.
    // YT (federalTaxableIncome): base = 84250 (fed-taxable) → ×5% = 4212.50.
    // The control proves the federalTaxableIncome path skipped the 10000 state stdDed.
    expect(stateTaxFor("YA", "SINGLE", 100000)).toBeCloseTo(4500, 2);
    expect(stateTaxFor("YT", "SINGLE", 100000)).toBeCloseTo(4212.5, 2);
  });

  // ── localTax county layer ──
  it("localTax: defaultRate added to the state result on the same base", () => {
    // SINGLE, wages 200000, stdDed 0 → state base = 200000.
    //   state: 200000 × 5% = 10000; county: 200000 × 2% (defaultRate) = 4000 → total 14000.
    expect(stateTaxFor("YL", "SINGLE", 200000)).toBeCloseTo(14000, 2);
  });

  // ── surtax ──
  it("surtax base=taxableIncome: fires only ABOVE threshold", () => {
    // SINGLE, wages 1,500,000, stdDed 0 → base = 1,500,000.
    //   state: 1,500,000 × 5% = 75,000.
    //   surtax: 1% × (1,500,000 − 1,000,000) = 5,000 → total 80,000.
    expect(stateTaxFor("YS", "SINGLE", 1_500_000)).toBeCloseTo(80_000, 2);
  });

  it("surtax: does NOT fire at or below threshold", () => {
    // SINGLE, wages 1,000,000 → exactly at threshold → surtax = 0.
    //   state: 1,000,000 × 5% = 50,000; surtax 1% × max(0, 0) = 0 → total 50,000.
    expect(stateTaxFor("YS", "SINGLE", 1_000_000)).toBeCloseTo(50_000, 2);
  });

  it("surtax threshold does NOT double for MFJ (CA MHS is the same $1M all statuses)", () => {
    // MFJ, wages 1,500,000, stdDed 0 → base = 1,500,000. Threshold stays 1,000,000 (NOT 2M).
    //   state: 1,500,000 × 5% = 75,000; surtax: 1% × 500,000 = 5,000 → total 80,000.
    // If the threshold had wrongly doubled to 2,000,000, surtax would be 0 → total 75,000.
    expect(stateTaxFor("YS", "MARRIED_FILING_JOINTLY", 1_500_000)).toBeCloseTo(80_000, 2);
  });

  it("surtax base=agi: surtax computed against federal AGI", () => {
    // SINGLE, wages 800,000, stdDed 0 → state base = 800,000; federalAgi = 800,000.
    //   state: 800,000 × 5% = 40,000; surtax: 2% × (800,000 − 500,000) = 6,000 → total 46,000.
    expect(stateTaxFor("YG", "SINGLE", 800_000)).toBeCloseTo(46_000, 2);
  });

  // ── stateAMT dormant seam ──
  it("stateAMT seam is INERT: a stateAMT state computes the SAME as a plain flat state", () => {
    // YM declares stateAMT:{rate:0.07} but no AMTI exists → seam adds 0.
    //   SINGLE, wages 300,000, stdDed 0 → 300,000 × 5% = 15,000 (NO state AMT added).
    expect(stateTaxFor("YM", "SINGLE", 300_000)).toBeCloseTo(15_000, 2);
  });

  it("conformityBase=ownClasses GUARD: throws rather than silently producing a bracket number", () => {
    const income = emptyTaxableIncome();
    income.w2Wages = 200000;
    expect(() => computeAnnualTax(income, "SINGLE", "YO", TAX_YEAR)).toThrow(/ownClasses/);
  });
});
