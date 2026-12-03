import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import {
  STATE_SUPPLEMENTAL_WITHHOLDING,
  stateSupplementalRate,
  stateWithholdingGap,
} from "../../tax/supplemental-withholding.js";

const st = (wages: number, state: string) =>
  computeAnnualTax({ ...emptyTaxableIncome(), w2Wages: wages }, "SINGLE", state, 2026).stateTax;

describe("the state table", () => {
  it("every row is dated and sourced", () => {
    for (const r of STATE_SUPPLEMENTAL_WITHHOLDING) {
      expect(r.verifiedOn).toBe("2026-10-10");
      expect(r.source.length).toBeGreaterThan(0);
      expect(r.source.length).toBeLessThanOrEqual(60);
    }
  });
  it("CA: 10.23% on options and bonuses, 6.6% on an RSU and other pay; CA and NY in 2026 only; any other state null", () => {
    expect(stateSupplementalRate("CA", "OPTION", 2026)?.rate).toBe(0.1023);
    expect(stateSupplementalRate("CA", "BONUS", 2026)?.rate).toBe(0.1023);

    expect(stateSupplementalRate("CA", "BONUS", 2027)).toBeNull();
    expect(stateSupplementalRate("CA", "RSU", 2026)?.rate).toBe(0.066);
    expect(stateSupplementalRate("CA", "OTHER", 2026)?.rate).toBe(0.066);
    expect(stateSupplementalRate("NY", "RSU", 2026)?.rate).toBe(0.117);
    expect(stateSupplementalRate("NY", "RSU", 2027)).toBeNull();
    expect(stateSupplementalRate("MA", "RSU", 2026)).toBeNull();
    expect(stateSupplementalRate(null, "RSU", 2026)).toBeNull();
  });
});

describe("CA's supplemental rows hold 2026 only", () => {
  it("2026: RSU 6.6%, option 10.23% (DE 44 Rev 52 (4-26)); 2027: no CA row for any kind", () => {
    expect(stateSupplementalRate("CA", "RSU", 2026)?.rate).toBe(0.066);
    expect(stateSupplementalRate("CA", "OPTION", 2026)?.rate).toBe(0.1023);
    for (const kind of ["RSU", "OTHER", "OPTION", "BONUS"] as const) {
      expect(stateSupplementalRate("CA", kind, 2027)).toBeNull();
    }
    // One rule for every row: a rate is read for the years its edition proves, never carried
    // forward.
    for (const r of STATE_SUPPLEMENTAL_WITHHOLDING) expect(r.toYear).not.toBeNull();
  });
});

describe("CA, an RSU of $50,000 on a $250,000 salary, the flat rate unanswered", () => {
  it("withheld 6.6% × 50,000 = 3,300; gap = 4,752 − 3,300 = 1,452", () => {
    const taxOnPay = st(300_000, "CA") - st(250_000, "CA");

    expect(taxOnPay).toBeCloseTo(4_752, 6);
    const withheld = stateSupplementalRate("CA", "RSU", 2026)!.rate * 50_000;
    expect(withheld).toBeCloseTo(3_300, 9);
    const g = stateWithholdingGap(taxOnPay, withheld, "UNANSWERED");
    expect(g.dueFromPay).toBeCloseTo(1_452, 6);
    expect(g.excessWithheld).toBeNull();
    // *red when* 10.23% is assumed for an unanswered RSU (a smaller gap: 0)
    expect(g.dueFromPay).not.toBeCloseTo(0, 0);
  });
});

describe("NY, an RSU of $50,000 on a $250,000 salary (below the band)", () => {
  const taxOnPay = st(300_000, "NY") - st(250_000, "NY");
  const withheld = stateSupplementalRate("NY", "RSU", 2026)!.rate * 50_000;
  it("withheld 11.70% = 5,850 > the engine's 4,055.48 → unanswered: $0 due and no excess figure", () => {
    expect(taxOnPay).toBeCloseTo(4_055.476, 2);
    expect(withheld).toBeCloseTo(5_850, 9);
    const g = stateWithholdingGap(taxOnPay, withheld, "UNANSWERED");
    expect(g.dueFromPay).toBe(0);
    expect(g.excessWithheld).toBeNull();
  });
  it("yes: the excess is stated as theirs, 1,794.52; no: nothing computed (the W-4 method is not ours)", () => {
    expect(stateWithholdingGap(taxOnPay, withheld, "YES").excessWithheld).toBeCloseTo(1_794.524, 2);
    const no = stateWithholdingGap(taxOnPay, withheld, "NO");
    expect(no.withheld).toBeNull();
    expect(no.dueFromPay).toBeNull();
  });
});
