/** KAT — New jersey's wages KEEP every §125 / §132(f) AMOUNT IN. */
import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import { stateWageAddBack, type StateWageRow } from "../../tax/pre-tax-deductions.js";

describe("the §125 / §132(f) figure comes back into New Jersey's base", () => {
  it("a FL → NJ move year, home NJ: the §125 figure changes nothing in New Jersey's tax", () => {
    const residency = { periods: [{ stateCode: "FL", cityCode: null, fromMonth: 1 }, { stateCode: "NJ", cityCode: null, fromMonth: 7 }] };
    const base = { ...emptyTaxableIncome(), w2Wages: 90_000, residency };
    const without = computeAnnualTax(base, "SINGLE", "NJ", 2026);
    const withS125 = computeAnnualTax({ ...base, section125Deductions: 6_000 }, "SINGLE", "NJ", 2026);
    expect(without.stateTax).toBeGreaterThan(0);
    expect(withS125.stateTax).toBeCloseTo(without.stateTax, 6);
  });
});

describe("each state walked reads ITS OWN wages", () => {
  // Single, wages 90,000, §125 6,000, 2026. Federal AGI 84,000.
  const NJ_THEN_NY = [
    { stateCode: "NJ", cityCode: null, fromMonth: 1 },
    { stateCode: "NY", cityCode: "NYC", fromMonth: 7 },
  ];
  const NJ_THEN_FL = [
    { stateCode: "NJ", cityCode: null, fromMonth: 1 },
    { stateCode: "FL", cityCode: null, fromMonth: 7 },
  ];
  const moveYear = (periods: typeof NJ_THEN_NY, home: string, city: string | undefined, section125Deductions: number) =>
    computeAnnualTax(
      { ...emptyTaxableIncome(), w2Wages: 90_000, section125Deductions, residency: { periods } },
      "SINGLE",
      home,
      2026,
      undefined,
      city,
    );

  it("NJ → NY/NYC, home NY: New Jersey's add-back never reaches New York's or NYC's tax", () => {
    const r = moveYear(NJ_THEN_NY, "NY", "NYC", 6_000);
    expect(r.stateTax).toBeCloseTo(3939.0, 2);
    expect(r.cityTax).toBeCloseTo(2820.93, 2);
  });

  it("NJ → FL, home FL: New Jersey's walk still adds its own §125 back — NJ on 90,000: $3,543.05", () => {
    const r = moveYear(NJ_THEN_FL, "FL", undefined, 6_000);
    expect(r.stateTax).toBeCloseTo(3543.05, 2);
  });
});

describe("stateWageAddBack — one source, the four-state table", () => {
  const amounts = { electiveDeferrals: 10_000, section125Deductions: 4_000 };
  it("NJ takes back the whole §125 figure and none of the deferral channel (403(b)/457 OWED)", () => {
    expect(stateWageAddBack("NJ", amounts)).toBe(4_000);
    expect(stateWageAddBack("nj", amounts)).toBe(4_000);
  });
  it("NY and FL take nothing back; CA (HSA only) and an unread state cannot be placed → nothing", () => {
    for (const s of ["NY", "FL", "CA", "PA", "IL", null]) expect(stateWageAddBack(s, amounts), String(s)).toBe(0);
  });
  it("a row keeping every deferral key in takes the deferral channel back too (the table decides, not the state's name)", () => {
    const table: Record<string, StateWageRow> = {
      ZZ: { kind: "read", excludes: [], hsa: "notWorkedIn", source: "test", verifiedOn: "2026-10-27" },
    };
    expect(stateWageAddBack("ZZ", amounts, table)).toBe(14_000);
    expect(stateWageAddBack("ZZ", { electiveDeferrals: -5, section125Deductions: 0 }, table)).toBe(0);
  });
});
