/** KAT — New york at the law, 2026 And every YEAR the statute fixes. */
import { describe, expect, it } from "vitest";
import { buildHouseholdFacts, member } from "./fixtures/household-facts.js";
import { computeAnnualTax, emptyTaxableIncome, stateBracketsFor } from "../../tax/tax-engine.js";
import { NY_RECAPTURE_BY_YEAR, STATE_TAX_RULES, nyRecaptureFor, type FilingStatus } from "../../tax/tax-data.js";

const NY = STATE_TAX_RULES.NY!;

/** A constructed NY household: its members' salaries are its wages. */
function nyHousehold(seed: string, filingStatus: FilingStatus, salaries: readonly number[]) {
  return buildHouseholdFacts({
    seed: `ny-2026-kat/${seed}`,
    filingStatus,
    taxState: "NY",
    // The first earner keeps the default `self` ref the default accounts are owned by.
    members: salaries.map((s, i) => member({ ref: i === 0 ? "self" : `earner-${i}`, name: `Earner ${i}`, annualSalary: s })),
  });
}

/** The engine's NY tax for that household's year — wages only, so NY AGI = the wages. */
function nyTax(
  h: ReturnType<typeof nyHousehold>,
  taxYear: number,
  dependents?: { childrenUnder17: number; childrenAge17Plus: number },
): number {
  const income = emptyTaxableIncome();
  income.w2Wages = h.spec.members.reduce((sum, m) => sum + (m.annualSalary ?? 0), 0);
  if (dependents) income.dependents = dependents;
  return computeAnnualTax(income, h.spec.filingStatus as FilingStatus, h.spec.taxState ?? null, taxYear).stateTax;
}

describe("the statute's 2026 schedule ([601](a)–(c)(1)(vii); [2105] p. 10)", () => {
  const rates2026 = [0.039, 0.044, 0.0515, 0.054, 0.059, 0.0685, 0.0965, 0.103, 0.109];
  const cases = [
    ["SINGLE", [0, 8500, 11700, 13900, 80650, 215400, 1077550, 5_000_000, 25_000_000]],
    ["MFJ", [0, 17150, 23600, 27900, 161550, 323200, 2155350, 5_000_000, 25_000_000]],
    ["HOH", [0, 12800, 17650, 20900, 107650, 269300, 1616450, 5_000_000, 25_000_000]],
  ] as const;
  for (const [group, floors] of cases) {
    it(`${group}: 3.90 / 4.40 / 5.15 / 5.40 / 5.90% on the unchanged bands`, () => {
      const b = stateBracketsFor(NY, group, 2026, 0.025)!;
      expect(b.map((x) => x.rate)).toEqual(rates2026);
      expect(b.map((x) => x.min)).toEqual(floors);
    });
  }
  it("2025 keeps the TY2023–2025 law (4 / 4.5 / 5.25 / 5.5 / 6%) — the change is 2026's, not a re-read of 2025", () => {
    expect(stateBracketsFor(NY, "SINGLE", 2025, 0.025)!.slice(0, 5).map((x) => x.rate)).toEqual([0.04, 0.045, 0.0525, 0.055, 0.06]);
  });
});

describe("NY 2026 — single at three incomes (std deduction $8,000, [2105] p. 2)", () => {
  it("$60,000 → TI 52,000, plain schedule (NY AGI ≤ $107,650): $2,643.00", () => {
    // 8,500 × 3.90% = 331.50 · 3,200 × 4.40% = 140.80 · 2,200 × 5.15% = 113.30
    // · (52,000 − 13,900) = 38,100 × 5.40% = 2,057.40 → 2,643.00
    expect(nyTax(nyHousehold("single-60k", "SINGLE", [60_000]), 2026)).toBeCloseTo(2643.0, 2);
  });
  it("$150,000 → TI 142,000, worksheet 7 (Form A): $8,291.06", () => {
    // line 3: 142,000 × 5.90% = 8,378.00 line 4: 331.50 + 140.80 + 113.30 + 66,750 × 5.40%
    // (3,604.50) + 61,350 × 5.90% (3,619.65) = 7,809.75 line 5: 8,378.00 − 7,809.75 = 568.25 ·
    // line 7: (150,000 − 107,650) ÷ 50,000 = 0.8470 line 8: 568.25 × 0.8470 = 481.30775 · line
    // 9: 7,809.75 + 481.30775 = 8,291.05775
    expect(nyTax(nyHousehold("single-150k", "SINGLE", [150_000]), 2026)).toBeCloseTo(8291.05775, 4);
  });
  it("$400,000 → TI 392,000, worksheet 8 (Form B, band $215,400): $26,851.45", () => {
    // line 3: to 215,400 = 331.50 + 140.80 + 113.30 + 3,604.50 + 134,750 × 5.90% (7,950.25) = 12,140.35;
    //         + 176,600 × 6.85% = 12,097.10 → 24,237.45
    // line 4: 567 (Recapture Base) · line 5: 2,047 (Incremental Benefit) · line 8: min(184,600, 50,000) ÷ 50,000 = 1
    // line 10: 24,237.45 + 567 + 2,047 = 26,851.45
    expect(nyTax(nyHousehold("single-400k", "SINGLE", [400_000]), 2026)).toBeCloseTo(26851.45, 2);
  });
});

describe("NY 2026 — married filing jointly at three incomes (std deduction $16,050)", () => {
  it("$100,000 (two earners) → TI 83,950, plain schedule: $4,200.80", () => {
    // 17,150 × 3.90% = 668.85 · 6,450 × 4.40% = 283.80 · 4,300 × 5.15% = 221.45
    // · (83,950 − 27,900) = 56,050 × 5.40% = 3,026.70 → 4,200.80
    expect(nyTax(nyHousehold("mfj-100k", "MARRIED_FILING_JOINTLY", [60_000, 40_000]), 2026)).toBeCloseTo(4200.8, 2);
  });
  it("$150,000 → TI 133,950, worksheet 1 (Form A at 5.40%): $7,182.43", () => {
    // line 3: 133,950 × 5.40% = 7,233.30 line 4: 668.85 + 283.80 + 221.45 + 106,050 × 5.40%
    // (5,726.70) = 6,900.80 line 5: 332.50 · line 7: 0.8470 · line 8: 281.6275 · line 9:
    // 6,900.80 + 281.6275 = 7,182.4275
    expect(nyTax(nyHousehold("mfj-150k", "MARRIED_FILING_JOINTLY", [90_000, 60_000]), 2026)).toBeCloseTo(7182.4275, 4);
  });
  it("$500,000 → TI 483,950, worksheet 3 (Form B, band $323,200): $33,150.93", () => {
    // line 3: to 161,550 = 668.85 + 283.80 + 221.45 + 133,650 × 5.40% (7,217.10) = 8,391.20;
    //         + 161,650 × 5.90% (9,537.35) = 17,928.55; + 160,750 × 6.85% (11,011.375) = 28,939.925
    // line 4: 1,140 · line 5: 3,071 · line 8: min(176,800, 50,000) ÷ 50,000 = 1
    // line 10: 28,939.925 + 1,140 + 3,071 = 33,150.925
    expect(nyTax(nyHousehold("mfj-500k", "MARRIED_FILING_JOINTLY", [300_000, 200_000]), 2026)).toBeCloseTo(33150.925, 3);
  });
});

describe("NY 2026 — head of household and dependents", () => {
  it("HOH $120,000 → TI 108,800 ($11,200 deduction), HOH bands, worksheet 12: $5,826.68", () => {
    // line 3: 108,800 × 5.90% = 6,419.20
    // line 4: 12,800 × 3.90% (499.20) + 4,850 × 4.40% (213.40) + 3,250 × 5.15% (167.375)
    //         + 86,750 × 5.40% (4,684.50) + 1,150 × 5.90% (67.85) = 5,632.325
    // line 5: 786.875 · line 7: (120,000 − 107,650) ÷ 50,000 = 0.2470 · line 8: 194.358125
    // line 9: 5,632.325 + 194.358125 = 5,826.683125
    expect(nyTax(nyHousehold("hoh-120k", "HEAD_OF_HOUSEHOLD", [120_000]), 2026)).toBeCloseTo(5826.683125, 5);
  });
  it("single $60,000 with two dependents → TI 50,000 ($1,000 each, [2105] p. 9 line 4): $2,535.00", () => {
    // 2,643.00 (TI 52,000) − 2,000 × 5.40% = 2,535.00
    expect(
      nyTax(nyHousehold("single-60k-2dep", "SINGLE", [60_000]), 2026, { childrenUnder17: 1, childrenAge17Plus: 1 }),
    ).toBeCloseTo(2535.0, 2);
  });
});

describe("NY after 2026 — the statute's later years, never a roll", () => {
  it("2027 (§601(c)(1)(viii)): single $60,000 → 3.80 / 4.30 / 5.05 / 5.30%: $2,591.00", () => {
    // 8,500 × 3.80% = 323.00 · 3,200 × 4.30% = 137.60 · 2,200 × 5.05% = 111.10 · 38,100 ×
    // 5.30% = 2,019.30
    expect(nyTax(nyHousehold("single-60k-2027", "SINGLE", [60_000]), 2027)).toBeCloseTo(2591.0, 2);
  });
  it("2033 (§601(c)(1)(ix), (d-7)): single $1,200,000 → 8.82% top band, d-7 worksheet: $105,133.72", () => {
    // TI 1,192,000. Schedule: to 215,400 = 323 + 137.60 + 111.10 + 66,750 × 5.30% (3,537.75)
    //   + 134,750 × 5.80% (7,815.50) = 11,924.95; + 862,150 × 6.85% (59,057.275) = 70,982.225;
    //   + 114,450 × 8.82% (10,094.49) = 81,076.715
    // (d-7) band 1,077,550: base 2,829 + incremental 21,228 × min(122,450, 50,000) ÷ 50,000 (= 1)
    // → 81,076.715 + 2,829 + 21,228 = 105,133.715
    expect(nyTax(nyHousehold("single-1200k-2033", "SINGLE", [1_200_000]), 2033)).toBeCloseTo(105133.715, 3);
  });
  it("Form C (whole base at 10.9% above $25M NY AGI) holds through 2032 and is gone in 2033 ((d-7) has none)", () => {
    const h = nyHousehold("single-30m", "SINGLE", [30_000_000]);
    expect(nyTax(h, 2032)).toBeCloseTo((30_000_000 - 8000) * 0.109, 2);
    expect(nyTax(h, 2033)).not.toBeCloseTo((30_000_000 - 8000) * 0.109, 0);
    // Fully phased in, (d-7) lands on 8.82% of the whole base, within the statute's $1
    // rounding.
    expect(Math.abs(nyTax(h, 2033) - (30_000_000 - 8000) * 0.0882)).toBeLessThanOrEqual(1);
  });
});

describe("New York never rolls", () => {
  it("2030's bands and deduction are 2027–2032's statute, at any CPI", () => {
    for (const cpi of [0.025, 0.06]) {
      const b = stateBracketsFor(NY, "SINGLE", 2030, cpi)!;
      expect(b.map((x) => x.min)).toEqual([0, 8500, 11700, 13900, 80650, 215400, 1077550, 5_000_000, 25_000_000]);
    }
    // Same TI 52,000 as 2027 — the $8,000 deduction did not roll either.
    expect(nyTax(nyHousehold("single-60k-2030", "SINGLE", [60_000]), 2030)).toBeCloseTo(2591.0, 2);
  });
  it("2040 reads the after-2032 schedule, unrolled", () => {
    const b = stateBracketsFor(NY, "MFJ", 2040, 0.025)!;
    expect(b.at(-1)).toEqual({ min: 2155350, max: Infinity, rate: 0.0882 });
  });
});

describe("the recapture constants are the statute's, transcribed — within $2 of the arithmetic", () => {
  // Each statutory Recapture Base is (rate of the band below × band floor − scheduled tax at
  // the floor), and base + Incremental Benefit is (the band's own rate × floor − scheduled
  // tax). The statute computes on its own whole-dollar tax bases and truncates, so the two
  // land within $2 — a transcription slip (a dropped or swapped digit) lands far off.
  for (const law of NY_RECAPTURE_BY_YEAR) {
    for (const group of ["SINGLE", "MFJ", "HOH"] as const) {
      it(`${law.fromYear} ${group} (${law.source})`, () => {
        const sched = stateBracketsFor(NY, group, law.fromYear, 0.025)!;
        const tax = (x: number) =>
          sched.reduce((t, b) => (x > b.min ? t + (Math.min(x, b.max) - b.min) * b.rate : t), 0);
        const rateBelow = (f: number) => sched.find((b) => b.max === f)!.rate;
        const rateAt = (f: number) => sched.find((b) => b.min === f)!.rate;
        for (const band of law.groups[group].bands) {
          const f = band.bandFloor;
          expect(Math.abs(rateBelow(f) * f - tax(f) - band.recaptureBase)).toBeLessThanOrEqual(2);
          expect(Math.abs(rateAt(f) * f - tax(f) - (band.recaptureBase + band.incrementalBenefit))).toBeLessThanOrEqual(2);
        }
        expect(law.groups[group].firstRate).toBe(rateBelow(law.groups[group].firstBandCap));
      });
    }
  }
  it("2026 reads (d-5), 2031 reads (d-6), 2050 reads (d-7)", () => {
    expect(nyRecaptureFor(2026).fromYear).toBe(2026);
    expect(nyRecaptureFor(2031).fromYear).toBe(2027);
    expect(nyRecaptureFor(2050).fromYear).toBe(2033);
  });
});
