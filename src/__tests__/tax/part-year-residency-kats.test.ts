import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import { RESIDENCY_COPY, type MoveMonthSide, type YearResidency } from "../../tax/part-year-residency.js";
import { stateBasisForYear } from "../../tax/tax-basis.js";
import type { TaxBasis } from "../../types/tax-basis.js";

const income = (wages: number, ltcg = 0, extra: Partial<TaxableIncome> = {}): TaxableIncome => ({
  ...emptyTaxableIncome(),
  w2Wages: wages,
  longTermCapitalGains: ltcg,
  ...extra,
});
const tax = (i: TaxableIncome, home: string | null, residency?: YearResidency, city: string | null = null) =>
  computeAnnualTax(residency ? { ...i, residency } : i, "SINGLE", home, 2026, undefined, city);
const julyMove = (
  from: string | null,
  to: string | null,
  gain?: { month: number; amount: number },
  moveMonth?: MoveMonthSide,
): YearResidency => ({
  periods: [
    { stateCode: from, cityCode: null, fromMonth: 1 },
    { stateCode: to, cityCode: null, fromMonth: 7 },
  ],
  ...(gain ? { datedGains: [{ month: gain.month, longTerm: gain.amount, shortTerm: 0 }] } : {}),
  ...(moveMonth ? { moveMonth } : {}),
});

const figures = ({ residency: _r, ...rest }: ReturnType<typeof tax>) => rest;

describe("IL → TX in July; $240,000 wages; a $1,000,000 gain sold 1 Sep (flat class)", () => {
  const inc = income(240_000, 1_000_000);
  it("full-year IL: 4.95% × 1,240,000 = 61,380", () => {
    expect(tax(inc, "IL").stateTax).toBeCloseTo(61_380, 6);
  });
  it("part-year: July to Illinois (the higher) → 4.95% × 140,000 = 6,930; the gain is Texas's ($0); the difference 54,450", () => {
    const r = tax(inc, "IL", julyMove("IL", "TX", { month: 9, amount: 1_000_000 }));
    expect(r.stateTax).toBeCloseTo(6_930, 6);
    expect(tax(inc, "IL").stateTax - r.stateTax).toBeCloseTo(54_450, 6);
    expect(r.residency?.rule).toBe("PART_YEAR");
    expect(r.residency?.moveMonth).toBe("OLD");
    expect(r.residency?.periods.map((p) => [p.stateCode, p.months, Math.round(p.stateTax * 100) / 100])).toEqual([
      ["IL", 7, 6_930],
      ["TX", 5, 0],
    ]);
    expect(r.residency?.says).toContainEqual({ key: RESIDENCY_COPY.moveMonthHigher, slots: { side: "OLD" } });
  });
  it("the side is the HIGHER: July counted to Texas would print 5,940", () => {
    expect(tax(inc, "IL", julyMove("IL", "TX", { month: 9, amount: 1_000_000 }, "NEW")).stateTax).toBeCloseTo(5_940, 6);
    expect(tax(inc, "IL", julyMove("IL", "TX", { month: 9, amount: 1_000_000 }, "OLD")).stateTax).toBeCloseTo(6_930, 6);
  });
  it("a sale dated IN the move month goes with the month — to Illinois, the higher", () => {
    const r = tax(inc, "IL", julyMove("IL", "TX", { month: 7, amount: 1_000_000 }));
    // OLD: 4.95% × (140,000 + 1,000,000) = 56,430 > NEW 5,940
    expect(r.stateTax).toBeCloseTo(56_430, 6);
  });
  it("the federal figures do not move with the residency", () => {
    const r = tax(inc, "IL", julyMove("IL", "TX", { month: 9, amount: 1_000_000 }));
    const s = tax(inc, "IL");
    expect(r.federalTotalTax).toBe(s.federalTotalTax);
    expect(r.agi).toBe(s.agi);
  });
});

describe("(engine form) and IL → TX in July, $300,000 wages", () => {
  it("full-year IL 14,850; part-year 4.95% × 175,000 = 8,662.50", () => {
    expect(tax(income(300_000), "IL").stateTax).toBeCloseTo(14_850, 6);
    expect(tax(income(300_000), "IL", julyMove("IL", "TX")).stateTax).toBeCloseTo(8_662.5, 6);
  });
  it("+ $10,000 of interest splits by months like wages → 4.95% × 7/12 × 310,000 = 8,951.25, said", () => {
    const r = tax(income(300_000, 0, { investmentIncome: 10_000 }), "IL", julyMove("IL", "TX"));
    expect(r.stateTax).toBeCloseTo(8_951.25, 6);
    expect(r.residency?.says.map((s) => s.key)).toContain(RESIDENCY_COPY.undatedByPeriod);
  });
});

describe("no residency is today, byte-identical", () => {
  it("an income without `residency` returns no `residency` key and today's figures", () => {
    const r = tax(income(300_000, 50_000), "CA");
    expect("residency" in r).toBe(false);
  });
  it("a residency that is the home all year computes exactly today's figures", () => {
    const r = tax(income(300_000, 50_000), "NY", { periods: [{ stateCode: "NY", cityCode: "NYC", fromMonth: 1 }] }, "NYC");
    expect(figures(r)).toEqual(figures(tax(income(300_000, 50_000), "NY", undefined, "NYC")));
    expect(r.residency?.rule).toBe("SAME_AS_HOME");
    expect(r.residency?.moveMonth).toBeNull();
  });
});

describe("CA → TX in July, $300,000 wages (the proration class)", () => {
  // Engine full-year CA, single 2026, re-scored at FTB's TY2025 law × 1.025, rounded to the
  // dollar: std 5,849; taxable 294,151; Schedule X
  // indexed (11,356 · 26,921 · 42,488 · 58,981 · 74,542) → 3,282.00 + 9.3% × 219,609
  // = 23,705.637; credit 157 − ceil((300,000 − 258,508) ÷ 2,500) = 17 × 6 = 55 → 23,650.637
  // (was 23,941.119 on the TY2023 bands, no credit).
  it("CA = exactly 7/12 × the engine's own full-year CA tax = 13,796.20; TX $0", () => {
    const full = tax(income(300_000), "CA").stateTax;
    expect(full).toBeCloseTo(23_650.637, 3);
    const r = tax(income(300_000), "CA", julyMove("CA", "TX"));
    expect(r.stateTax).toBeCloseTo((full * 7) / 12, 9);
    expect(r.stateTax).toBeCloseTo(13_796.2, 2);
    // *red when* CA's brackets are applied to the resident-period income alone
    expect(r.stateTax).not.toBeCloseTo(tax(income(175_000), "CA").stateTax, 0);
  });
  it("over $1M of AGI, the prorated surtax is said", () => {
    const r = tax(income(300_000, 900_000), "CA", julyMove("CA", "TX"));
    expect(r.residency?.says.map((s) => s.key)).toContain(RESIDENCY_COPY.surtaxProrated);
  });
});

describe("a state the table has not verified: the year whole in the higher", () => {
  it("MA → TX: Massachusetts' full year (15,000), not Texas's $0", () => {
    const r = tax(income(300_000), "MA", julyMove("MA", "TX"));
    const ma = tax(income(300_000), "MA").stateTax;
    expect(ma).toBeGreaterThan(0);
    expect(r.stateTax).toBe(ma);
    expect(r.residency?.rule).toBe("UNVERIFIED_HIGHER");
    expect(r.residency?.says).toContainEqual({ key: RESIDENCY_COPY.unverifiedHigher, slots: { states: "MA, TX", taken: "MA" } });
  });
  it("TX → MA: the same — the higher, whichever side it is", () => {
    expect(tax(income(300_000), "TX", julyMove("TX", "MA")).stateTax).toBe(tax(income(300_000), "MA").stateTax);
  });
});

describe("two moves in one year take the year whole in the higher state", () => {
  it("CA → NV → TX, both in July: California's full year 23,650.64 — not 7/12 of it (13,796.20)", () => {
    const r = tax(income(300_000), "CA", {
      periods: [
        { stateCode: "CA", cityCode: null, fromMonth: 1 },
        { stateCode: "NV", cityCode: null, fromMonth: 7 },
        { stateCode: "TX", cityCode: null, fromMonth: 7 },
      ],
    });
    expect(r.stateTax).toBeCloseTo(23_650.637, 3);
    expect(r.residency?.rule).toBe("UNVERIFIED_HIGHER");
    expect(r.residency?.says).toContainEqual({ key: RESIDENCY_COPY.unverifiedHigher, slots: { states: "CA, NV, TX", taken: "CA" } });
  });
  it("CA → TX in April, TX → IL in September: the higher of the three, whole", () => {
    const r = tax(income(300_000), "CA", {
      periods: [
        { stateCode: "CA", cityCode: null, fromMonth: 1 },
        { stateCode: "TX", cityCode: null, fromMonth: 4 },
        { stateCode: "IL", cityCode: null, fromMonth: 9 },
      ],
    });
    expect(r.stateTax).toBe(Math.max(tax(income(300_000), "CA").stateTax, tax(income(300_000), "IL").stateTax));
  });
});

describe("a state with no row (Oregon)", () => {
  it("CA → OR: byte-identical to no move, and the sentence names Oregon", () => {
    const r = tax(income(300_000), "CA", julyMove("CA", "OR"));
    expect(figures(r)).toEqual(figures(tax(income(300_000), "CA")));
    expect(r.residency?.rule).toBe("CAUTIOUS_NO_MOVE");
    expect(r.residency?.says).toContainEqual({ key: RESIDENCY_COPY.noRow, slots: { state: "OR" } });
    // a later year wholly in Oregon keeps California too
    const later = tax(income(300_000), "CA", { periods: [{ stateCode: "OR", cityCode: null, fromMonth: 1 }] });
    expect(figures(later)).toEqual(figures(tax(income(300_000), "CA")));
  });
  it("OR → CA: California from July (the higher side: 6/12), a full CA year after", () => {
    const fullCa = tax(income(300_000), "CA").stateTax;
    const r = tax(income(300_000), "OR", julyMove("OR", "CA"));
    expect(r.stateTax).toBeCloseTo(fullCa / 2, 9);
    expect(r.residency?.rule).toBe("CAUTIOUS_MOVE");
    expect(r.residency?.moveMonth).toBe("NEW");
    const later = tax(income(300_000), "OR", { periods: [{ stateCode: "CA", cityCode: null, fromMonth: 1 }] });
    expect(later.stateTax).toBe(fullCa);
  });
  it("no state on file → CA follows the same rule", () => {
    expect(tax(income(300_000), null, julyMove(null, "CA")).stateTax).toBeCloseTo(tax(income(300_000), "CA").stateTax / 2, 9);
  });
});

describe("Washington in the move year, a dated long-term gain", () => {
  const inc = income(300_000, 1_000_000);
  it("CA → WA in July, $1,000,000 gain sold 1 Sep: 2026 byte-identical to no move", () => {
    const r = tax(inc, "CA", julyMove("CA", "WA", { month: 9, amount: 1_000_000 }));
    expect(figures(r)).toEqual(figures(tax(inc, "CA")));
    // CA-TABLE re-score (TY2025 × 1.025): taxable 1,294,151 → 139,538.087 on Schedule X
    // indexed (credit 0) + 1% × 294,151 = 2,941.51 → 142,479.597 (was 143,433.719)
    expect(r.stateTax).toBeCloseTo(142_479.597, 3);
    expect(r.residency?.says).toContainEqual({ key: RESIDENCY_COPY.washingtonGain, slots: { state: "WA" } });
  });
  it("WA → CA in July, the gain sold in March (Washington): California keeps its post-move wages", () => {
    const r = tax(inc, "WA", julyMove("WA", "CA", { month: 3, amount: 1_000_000 }));
    // July to California (the higher): CA's share = 150,000 ÷ 1,300,000 × CA's resident tax on
    // 1,300,000
    const caFull = tax(inc, "CA").stateTax;
    expect(r.stateTax).toBeCloseTo((caFull * 150_000) / 1_300_000, 6);
    expect(r.stateTax).toBeGreaterThan(0);
    expect(r.residency?.rule).toBe("CAUTIOUS_MOVE");
  });
});

describe("the city in a move year, and after", () => {
  it("NYC → TX in July: the full-year city tax, said; NY prorated 7/12 (July to New York, the higher)", () => {
    const r = tax(
      income(300_000),
      "NY",
      { periods: [{ stateCode: "NY", cityCode: "NYC", fromMonth: 1 }, { stateCode: "TX", cityCode: null, fromMonth: 7 }] },
      "NYC",
    );
    const home = tax(income(300_000), "NY", undefined, "NYC");
    expect(r.cityTax).toBe(home.cityTax);
    expect(r.stateTax).toBeCloseTo((home.stateTax * 7) / 12, 9);
    expect(r.residency?.says).toContainEqual({ key: RESIDENCY_COPY.cityFullYear, slots: { city: "NYC" } });
  });
  it("a year after leaving New York carries no city tax", () => {
    const r = tax(income(300_000), "NY", { periods: [{ stateCode: "TX", cityCode: null, fromMonth: 1 }] }, "NYC");
    expect(r.cityTax).toBe(0);
    expect(r.stateTax).toBe(0);
  });
});

describe("the per-year state label (tax-basis.ts) reads the engine's own outcome", () => {
  const basis = (stateCode: string | null): TaxBasis => ({
    filingStatus: "SINGLE",
    stateCode,
    cityCode: null,
    filing: "STATED",
    state: stateCode == null ? "NOT_INCLUDED" : "STATED",
    city: "NONE",
    unrecognizedCity: null,
  });
  it("no move: the household's own basis, no sentence", () => {
    expect(stateBasisForYear(basis("IL"), tax(income(300_000), "IL").residency)).toEqual({ stateCodes: ["IL"], state: "STATED", says: [] });
  });
  it("IL → TX: both states, stated, the sentences the engine owed", () => {
    const r = tax(income(300_000), "IL", julyMove("IL", "TX"));
    const y = stateBasisForYear(basis("IL"), r.residency);
    expect(y.stateCodes).toEqual(["IL", "TX"]);
    expect(y.state).toBe("STATED");
    expect(y.says).toBe(r.residency?.says);
  });
  it("OR → CA: Oregon is in the year and has no rules → UNSUPPORTED, said", () => {
    const r = tax(income(300_000), "OR", julyMove("OR", "CA"));
    expect(stateBasisForYear(basis("OR"), r.residency).state).toBe("UNSUPPORTED");
  });
});

describe("CO → TX in July, $300,000 wages (CO joins the proration class, DR 0104PN)", () => {
  // Engine full-year CO, single 2026: 12,541.54 (flat 4.4%, its own std deduction).
  it("CO = exactly 7/12 × the engine's own full-year CO tax = 7,315.90; TX $0", () => {
    const full = tax(income(300_000), "CO").stateTax;
    expect(full).toBeCloseTo(12_541.54, 2);
    const r = tax(income(300_000), "CO", julyMove("CO", "TX"));
    expect(r.residency?.rule).toBe("PART_YEAR");
    expect(r.stateTax).toBeCloseTo((full * 7) / 12, 9);
    expect(r.stateTax).toBeCloseTo(7_315.9, 2);
    // *red when* the row is reverted: CO is unverified and the year is taken whole (12,541.54)
    expect(r.stateTax).not.toBeCloseTo(full, 0);
  });

  it("cpi 0, July to the new state: CO = ½ × 12,557.60 = 6,278.80", () => {
    const at = (residency?: YearResidency) =>
      computeAnnualTax(residency ? { ...income(300_000), residency } : income(300_000), "SINGLE", "CO", 2026, 0).stateTax;
    const full = at();
    expect(full).toBeCloseTo(12_557.6, 2);
    const r = at(julyMove("CO", "TX", undefined, "NEW"));
    expect(r).toBeCloseTo(full / 2, 9);
    expect(r).toBeCloseTo(6_278.8, 2);
    expect(r).not.toBeCloseTo(12_557.6, 0);
  });
});
