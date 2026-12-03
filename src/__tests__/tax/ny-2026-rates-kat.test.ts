/** KAT — New york at the law, 2026 And every YEAR the statute fixes. */
import { describe, expect, it } from "vitest";
import { stateBracketsFor } from "../../tax/tax-engine.js";
import { NY_RECAPTURE_BY_YEAR, STATE_TAX_RULES, nyRecaptureFor } from "../../tax/tax-data.js";

const NY = STATE_TAX_RULES.NY!;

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

describe("New York never rolls", () => {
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
