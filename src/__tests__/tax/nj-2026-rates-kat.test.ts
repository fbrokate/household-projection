/** KAT — NEW JERSEY 2026: The unindexed tables, head of household on table b, the exemptions. */
import { describe, expect, it } from "vitest";
import { buildHouseholdFacts, member } from "./fixtures/household-facts.js";
import { computeAnnualTax, emptyTaxableIncome, stateBracketsFor } from "../../tax/tax-engine.js";
import { STATE_TAX_RULES, type FilingStatus } from "../../tax/tax-data.js";

const NJ = STATE_TAX_RULES.NJ!;

const TABLE_A_FLOORS = [0, 20000, 35000, 40000, 75000, 500000, 1000000];
const TABLE_B_FLOORS = [0, 20000, 50000, 70000, 80000, 150000, 500000, 1000000];

function njHousehold(seed: string, filingStatus: FilingStatus, salaries: readonly number[]) {
  return buildHouseholdFacts({
    seed: `nj-2026-kat/${seed}`,
    filingStatus,
    taxState: "NJ",
    // The first earner keeps the default `self` ref the default accounts are owned by.
    members: salaries.map((s, i) => member({ ref: i === 0 ? "self" : `earner-${i}`, name: `Earner ${i}`, annualSalary: s })),
  });
}

function njTax(
  h: ReturnType<typeof njHousehold>,
  taxYear: number,
  dependents?: { childrenUnder17: number; childrenAge17Plus: number },
): number {
  const income = emptyTaxableIncome();
  income.w2Wages = h.spec.members.reduce((sum, m) => sum + (m.annualSalary ?? 0), 0);
  if (dependents) income.dependents = dependents;
  return computeAnnualTax(income, h.spec.filingStatus as FilingStatus, h.spec.taxState ?? null, taxYear).stateTax;
}

describe("NJ 2026 — single (Table A) at three incomes, $1,000 exemption ([1040] p. 7 line 6)", () => {
  it("$60,000 → taxable 59,000: $1,767.25", () => {
    // 20,000 × 1.4% = 280.00 · 15,000 × 1.75% = 262.50 · 5,000 × 3.5% = 175.00
    // · 19,000 × 5.525% = 1,049.75 → 1,767.25  (Table A: 59,000 × .05525 − 1,492.50 = 1,767.25 ✓)
    expect(njTax(njHousehold("single-60k", "SINGLE", [60_000]), 2026)).toBeCloseTo(1767.25, 2);
  });
  it("$120,000 → taxable 119,000: $5,454.05", () => {
    // 280 + 262.50 + 175 + 35,000 × 5.525% (1,933.75) + 44,000 × 6.37% (2,802.80) = 5,454.05
    // (Table A: 119,000 × .0637 − 2,126.25 = 5,454.05 ✓)
    expect(njTax(njHousehold("single-120k", "SINGLE", [120_000]), 2026)).toBeCloseTo(5454.05, 2);
  });
  it("$600,000 → taxable 599,000: $38,604.05", () => {
    // … + 425,000 × 6.37% (27,072.50) + 99,000 × 8.97% (8,880.30) = 38,604.05 (Table A:
    // 599,000 × .0897 − 15,126.25 = 38,604.05 ✓)
    expect(njTax(njHousehold("single-600k", "SINGLE", [600_000]), 2026)).toBeCloseTo(38604.05, 2);
  });
});

describe("NJ 2026 — married filing jointly (Table B) at three incomes, $1,000 × 2 exemptions", () => {
  it("$90,000 → taxable 88,000: $2,087.00", () => {
    // 20,000 × 1.4% = 280 · 30,000 × 1.75% = 525 · 20,000 × 2.45% = 490 · 10,000 × 3.5% = 350
    // · 8,000 × 5.525% = 442 → 2,087.00  (Table B: 88,000 × .05525 − 2,775 = 2,087.00 ✓)
    expect(njTax(njHousehold("mfj-90k", "MARRIED_FILING_JOINTLY", [50_000, 40_000]), 2026)).toBeCloseTo(2087.0, 2);
  });
  it("$200,000 → taxable 198,000: $8,570.10", () => {
    // 280 + 525 + 490 + 350 + 70,000 × 5.525% (3,867.50) + 48,000 × 6.37% (3,057.60) =
    // 8,570.10 (Table B: 198,000 × .0637 − 4,042.50 = 8,570.10 ✓)
    expect(njTax(njHousehold("mfj-200k", "MARRIED_FILING_JOINTLY", [120_000, 80_000]), 2026)).toBeCloseTo(8570.1, 2);
  });
  it("$1,200,000 → taxable 1,198,000: $93,942.50", () => {
    // … + 350,000 × 6.37% (22,295) + 500,000 × 8.97% (44,850) + 198,000 × 10.75% (21,285) =
    // 93,942.50 (Table B: 1,198,000 × .1075 − 34,842.50 = 93,942.50 ✓)
    expect(njTax(njHousehold("mfj-1200k", "MARRIED_FILING_JOINTLY", [700_000, 500_000]), 2026)).toBeCloseTo(93942.5, 2);
  });
});

describe("NJ 2026 — head of household and dependents", () => {
  it("HOH files on Table B ([1040] p. 63): $90,000 with one dependent → taxable 87,500: $2,059.375", () => {
    // 90,000 − 1,000 (filer) − 1,500 (dependent, line 10) = 87,500 Table B: 280 + 525 + 490 +
    // 350 + 7,500 × 5.525% (414.375) = 2,059.375
    expect(
      njTax(njHousehold("hoh-90k", "HEAD_OF_HOUSEHOLD", [90_000]), 2026, { childrenUnder17: 1, childrenAge17Plus: 0 }),
    ).toBeCloseTo(2059.375, 3);
  });
  it("MFJ $90,000 with two dependents → taxable 85,000: $1,921.25", () => {
    // 90,000 − 2,000 − 3,000 = 85,000 · Table B: 1,645 + 5,000 × 5.525% (276.25) = 1,921.25
    expect(
      njTax(njHousehold("mfj-90k-2dep", "MARRIED_FILING_JOINTLY", [50_000, 40_000]), 2026, {
        childrenUnder17: 1,
        childrenAge17Plus: 1,
      }),
    ).toBeCloseTo(1921.25, 2);
  });
});

describe("New Jersey never rolls", () => {
  it("2026, 2030 and 2045 walk Table A / Table B's statutory bands at any CPI", () => {
    for (const year of [2026, 2030, 2045]) {
      for (const cpi of [0.025, 0.06]) {
        expect(stateBracketsFor(NJ, "SINGLE", year, cpi)!.map((b) => b.min)).toEqual(TABLE_A_FLOORS);
        expect(stateBracketsFor(NJ, "MFJ", year, cpi)!.map((b) => b.min)).toEqual(TABLE_B_FLOORS);
        expect(stateBracketsFor(NJ, "HOH", year, cpi)!.map((b) => b.min)).toEqual(TABLE_B_FLOORS);
      }
    }
  });
  it("the exemptions do not roll either: 2035 single $60,000 is 2026's $1,767.25", () => {
    expect(njTax(njHousehold("single-60k-2035", "SINGLE", [60_000]), 2035)).toBeCloseTo(1767.25, 2);
  });
  it("every row that says `indexed: false` holds its schedule from its last enacted year on", () => {
    for (const [code, rules] of Object.entries(STATE_TAX_RULES)) {
      if (rules.indexed !== false || rules.type !== "progressive") continue;
      const last = Math.max(2025, ...(rules.enactedSchedules ?? []).map((e) => e.fromYear));
      for (const group of ["SINGLE", "MFJ", "HOH"] as const) {
        const at = stateBracketsFor(rules, group, last, 0.025);
        expect(stateBracketsFor(rules, group, last + 15, 0.04), `${code} ${group}`).toEqual(at);
      }
    }
  });
});
