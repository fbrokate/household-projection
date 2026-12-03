/** §1202 — The tiers, the one cap, the states. */
import { describe, it, expect } from "vitest";
import {
  SALE_SAID,
  SECTION_1202_STATE_CONFORMITY,
  section1202StateAddBack,
  section1202StateHasEngineRow,
  section1202StateSaid,
  section1202Standing,
  splitSection1202,
} from "../../tax/section-1202.js";

const MFJ = "MARRIED_FILING_JOINTLY" as const;

describe("the tiers — the statute's words decide the day, the regime reads the first day", () => {
  it("acquired 15 Aug 2025: 75% from 15 Aug 2029 (on the anniversary); sold 1 Nov 2029 → 75%, next 100% from 15 Aug 2030", () => {
    expect(section1202Standing("2025-08-15", false, "2029-08-14", MFJ).pct).toBe(0.5);
    expect(section1202Standing("2025-08-15", false, "2029-08-15", MFJ).pct).toBe(0.75);
    const s = section1202Standing("2025-08-15", false, "2029-11-01", MFJ);
    expect(s).toMatchObject({ era: "OBBBA_2025", computed: true, pct: 0.75, dollarCap: 15_000_000 });
    expect(s.nextTier).toEqual({ pct: 1, from: "2030-08-15" });
  });

  it("'August 2025' month-only, sold 1 Jun 2028: 0%, the 50% tier begins 31 Aug 2028", () => {
    const s = section1202Standing("2025-08-01", true, "2028-06-01", MFJ);
    expect(s.pct).toBe(0);
    expect(s.nextTier).toEqual({ pct: 0.5, from: "2028-08-31" });
  });

  it("old law — more than 5 years: acquired 1 Mar 2019 → 100% from 2 Mar 2024 (the day after)", () => {
    expect(section1202Standing("2019-03-01", false, "2024-03-01", MFJ).pct).toBe(0);
    expect(section1202Standing("2019-03-01", false, "2024-03-02", MFJ)).toMatchObject({ era: "SBJA_2010", pct: 1, dollarCap: 10_000_000 });
  });

  it("a month-only 'July 2025' is the OLD regime (first day 1 Jul ≤ 4 Jul): 0% at 3 years, $10M", () => {
    const s = section1202Standing("2025-07-01", true, "2028-09-01", MFJ);
    expect(s.era).toBe("SBJA_2010");
    expect(s.pct).toBe(0);
    expect(s.dollarCap).toBe(10_000_000);
    // …and its 5-year clock reads the LAST day: more than 5 years from 31 Jul 2025.
    expect(s.nextTier).toEqual({ pct: 1, from: "2030-08-01" });
  });

  it("before 28 Sep 2010 is not computed (said); no date is not computed; MFS halves the cap", () => {
    expect(section1202Standing("2010-09-27", false, "2026-06-01", MFJ)).toMatchObject({ era: "PRE_SBJA_2010", computed: false, pct: 0 });
    expect(section1202Standing(null, false, "2026-06-01", MFJ)).toMatchObject({ era: null, computed: false, pct: 0 });
    expect(section1202Standing("2015-01-01", false, "2026-06-01", "MARRIED_FILING_SEPARATELY").dollarCap).toBe(5_000_000);
  });
});

describe("the year's ONE cap", () => {
  const sale = (gain: number, basis: number, pct = 1, dollarCap = 10_000_000) => ({ gain, basis, pct, dollarCap });

  it("gain 13.5M, basis 500K: cap max(10M, 5M) = 10M excluded, 3.5M long-term", () => {
    expect(splitSection1202([sale(13_500_000, 500_000)], 0)).toEqual([
      { excluded: 10_000_000, section1202Gain: 0, longTerm: 3_500_000, takenIntoAccount: 10_000_000 },
    ]);
  });

  it("basis 1.5M: cap max(10M, 15M) = 15M ≥ the 12.5M gain, all excluded", () => {
    expect(splitSection1202([sale(12_500_000, 1_500_000)], 0)[0]).toMatchObject({ excluded: 12_500_000, longTerm: 0 });
  });

  it("75% of 340K inside the 15M cap: 255K excluded, 85K at 28%", () => {
    expect(splitSection1202([sale(340_000, 10_000, 0.75, 15_000_000)], 0)[0]).toEqual({
      excluded: 255_000,
      section1202Gain: 85_000,
      longTerm: 0,
      takenIntoAccount: 340_000,
    });
  });

  it("split — the 50% tier above the cap: gain 20M, basis 0 → 7.5M excluded, 7.5M at 28%, 5M long-term", () => {
    expect(splitSection1202([sale(20_000_000, 0, 0.5, 15_000_000)], 0)[0]).toEqual({
      excluded: 7_500_000,
      section1202Gain: 7_500_000,
      longTerm: 5_000_000,
      takenIntoAccount: 15_000_000,
    });
  });

  it("the cap carried: 8M taken in 2026 leaves 2M of the 10M for 2027", () => {
    expect(splitSection1202([sale(8_000_000, 0)], 0)[0]!.excluded).toBe(8_000_000);
    expect(splitSection1202([sale(8_000_000, 0)], 8_000_000)[0]).toMatchObject({ excluded: 2_000_000, longTerm: 6_000_000 });
  });

  it("ONE cap across lots: two lots of 8M each in one year share 10M, the lower percentage first", () => {
    const [a, b] = splitSection1202([sale(8_000_000, 0, 1, 10_000_000), sale(8_000_000, 0, 0.5, 15_000_000)], 0);
    // dollar cap = the lower (10M); the 50% lot takes 8M first, the 100% lot the remaining 2M.
    expect(b).toMatchObject({ excluded: 4_000_000, section1202Gain: 4_000_000, longTerm: 0 });
    expect(a).toMatchObject({ excluded: 2_000_000, section1202Gain: 0, longTerm: 6_000_000 });
  });

  it("a 0% tier takes no cap and stays long-term", () => {
    expect(splitSection1202([sale(500_000, 0, 0)], 0)[0]).toEqual({ excluded: 0, section1202Gain: 0, longTerm: 500_000, takenIntoAccount: 0 });
  });
});

describe("an unverified state never lowers the qualified column", () => {
  it("no-tax states and WA add nothing back", () => {
    for (const s of ["TX", "FL", "NV", "WA", "AK", "SD", "TN", "WY", "NH"]) expect(section1202StateAddBack(s, 2026, 1_000)).toBe(0);
  });

  it("the non-conforming, the partial, the unverified and any state not in the table add the whole excluded gain back", () => {
    for (const s of ["CA", "PA", "IL", "MA", "HI", "CO", "GA", "ZZ"]) expect(section1202StateAddBack(s, 2026, 1_000)).toBe(1_000);
  });

  it("the CONFORMS rows are exactly the two read on primary text: NY from 2025, NJ from 2026", () => {
    const conforms = Object.entries(SECTION_1202_STATE_CONFORMITY).filter(([, r]) => r.class === "CONFORMS");
    expect(conforms.map(([k, r]) => [k, r.fromYear])).toEqual([
      ["NJ", 2026],
      ["NY", 2025],
    ]);
    expect(section1202StateAddBack("NJ", 2026, 1_000)).toBe(0);
    expect(section1202StateAddBack("NJ", 2025, 1_000)).toBe(1_000);
    expect(section1202StateAddBack("NY", 2026, 1_000)).toBe(0);
    expect(section1202StateAddBack("NY", 2024, 1_000)).toBe(1_000);
  });

  it("the CONFORMS arm, for the day a row is verified: nothing added back from its first year, all of it before", () => {
    const table = { XX: { class: "CONFORMS" as const, fromYear: 2026, source: "test", verifiedOn: "2026-10-09" } };
    expect(section1202StateAddBack("XX", 2026, 1_000, table)).toBe(0);
    expect(section1202StateAddBack("XX", 2025, 1_000, table)).toBe(1_000);
  });

  it("AL, MS, HI, OR have no engine row: said 'not computed'; CA unverified-free; NY and NJ said nothing once they conform, unverified before; WA the excise", () => {
    for (const s of ["AL", "MS", "HI", "OR"]) {
      expect(section1202StateHasEngineRow(s)).toBe(false);
      expect(section1202StateSaid(s, 2026)).toEqual([SALE_SAID.stateNoRow]);
    }
    expect(section1202StateSaid("CA", 2026)).toEqual([]);
    expect(section1202StateSaid("NY", 2026)).toEqual([]);
    expect(section1202StateSaid("NY", 2024)).toEqual([SALE_SAID.stateUnverified]);
    expect(section1202StateSaid("NJ", 2026)).toEqual([]);
    expect(section1202StateSaid("NJ", 2025)).toEqual([SALE_SAID.stateUnverified]);
    expect(section1202StateSaid("WA", 2026)).toEqual([SALE_SAID.waExcise]);
    expect(section1202StateSaid("TX", 2026)).toEqual([]);
  });
});
