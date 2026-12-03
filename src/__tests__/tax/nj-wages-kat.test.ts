/** KAT — New jersey's wages KEEP every §125 / §132(f) AMOUNT IN. */
import { describe, expect, it } from "vitest";
import { buildHouseholdFacts, member } from "./fixtures/household-facts.js";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import { stateWageAddBack, type StateWageRow } from "../../tax/pre-tax-deductions.js";
import type { FilingStatus } from "../../tax/tax-data.js";

function household(seed: string, filingStatus: FilingStatus, taxState: string, salaries: readonly number[]) {
  return buildHouseholdFacts({
    seed: `nj-wages-kat/${seed}`,
    filingStatus,
    taxState,
    // The first earner keeps the default `self` ref the default accounts are owned by.
    members: salaries.map((s, i) => member({ ref: i === 0 ? "self" : `earner-${i}`, name: `Earner ${i}`, annualSalary: s })),
  });
}

function yearTax(
  h: ReturnType<typeof household>,
  taxYear: number,
  extra: Partial<TaxableIncome> = {},
) {
  const income: TaxableIncome = { ...emptyTaxableIncome(), ...extra };
  income.w2Wages = h.spec.members.reduce((sum, m) => sum + (m.annualSalary ?? 0), 0);
  return computeAnnualTax(income, h.spec.filingStatus as FilingStatus, h.spec.taxState ?? null, taxYear);
}

describe("the §125 / §132(f) figure comes back into New Jersey's base", () => {
  it("single $60,000, §125 $3,000 (premiums + commuter) → NJ base 60,000, taxable 59,000: $1,767.25", () => {
    // Federal AGI 57,000; NJ adds the 3,000 back → 60,000 − 1,000 exemption = 59,000.
    // 20,000 × 1.4% = 280.00 · 15,000 × 1.75% = 262.50 · 5,000 × 3.5% = 175.00
    // · 19,000 × 5.525% = 1,049.75 → 1,767.25  (Table A: 59,000 × .05525 − 1,492.50 ✓)
    // Without the add-back: taxable 56,000 → 280 + 262.50 + 175 + 16,000 × 5.525% (884) = 1,601.50.
    const r = yearTax(household("single-60k", "SINGLE", "NJ", [60_000]), 2026, { section125Deductions: 3_000 });
    expect(r.stateTax).toBeCloseTo(1767.25, 2);
  });

  it("MFJ $200,000, §125 $8,000 → NJ taxable 198,000: $8,570.10", () => {
    // 200,000 − 2 × 1,000 = 198,000. 280 + 525 + 490 + 350 + 70,000 × 5.525% (3,867.50) +
    // 48,000 × 6.37% (3,057.60) = 8,570.10 (Table B: 198,000 × .0637 − 4,042.50 ✓) Without the
    // add-back: 190,000 → 8,060.50.
    const r = yearTax(household("mfj-200k", "MARRIED_FILING_JOINTLY", "NJ", [120_000, 80_000]), 2026, {
      section125Deductions: 8_000,
    });
    expect(r.stateTax).toBeCloseTo(8570.1, 2);
  });

  it("single $120,000, 401(k) $10,000 + §125 $5,000 → the 401(k) stays out, the §125 comes back: $4,817.05", () => {
    // NJ base = 120,000 − 10,000 (54A:6-21) = 110,000 → taxable 109,000. 280 + 262.50 + 175 +
    // 35,000 × 5.525% (1,933.75) + 34,000 × 6.37% (2,165.80) = 4,817.05 (Table A: 109,000 ×
    // .0637 − 2,126.25 ✓). Federal AGI is 105,000.
    const r = yearTax(household("single-120k", "SINGLE", "NJ", [120_000]), 2026, {
      electiveDeferrals: 10_000,
      section125Deductions: 5_000,
    });
    expect(r.stateTax).toBeCloseTo(4817.05, 2);
    expect(r.agi).toBeCloseTo(105_000, 2);
  });

  it("the add-back is New Jersey's alone: federal tax and FICA do not move", () => {
    const h = household("single-60k-fed", "SINGLE", "NJ", [60_000]);
    const withS125 = yearTax(h, 2026, { section125Deductions: 3_000 });
    const asNy = computeAnnualTax({ ...emptyTaxableIncome(), w2Wages: 60_000, section125Deductions: 3_000 }, "SINGLE", "NY", 2026);
    expect(withS125.federalIncomeTax).toBeCloseTo(asNy.federalIncomeTax, 6);
    expect(withS125.ficaTax).toBeCloseTo(asNy.ficaTax, 6);
  });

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
  it("the New York city / state figures do not move with a §125 amount (every key leaves)", () => {
    const ny = household("ny-100k", "SINGLE", "NY", [100_000]);
    const a = yearTax(ny, 2026, { section125Deductions: 5_000 });
    const b = computeAnnualTax({ ...emptyTaxableIncome(), w2Wages: 95_000 }, "SINGLE", "NY", 2026);
    expect(a.stateTax).toBeCloseTo(b.stateTax, 6);
  });
  it("a row keeping every deferral key in takes the deferral channel back too (the table decides, not the state's name)", () => {
    const table: Record<string, StateWageRow> = {
      ZZ: { kind: "read", excludes: [], hsa: "notWorkedIn", source: "test", verifiedOn: "2026-10-27" },
    };
    expect(stateWageAddBack("ZZ", amounts, table)).toBe(14_000);
    expect(stateWageAddBack("ZZ", { electiveDeferrals: -5, section125Deductions: 0 }, table)).toBe(0);
  });
});
