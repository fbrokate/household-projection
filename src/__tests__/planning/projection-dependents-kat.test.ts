import { describe, it, expect } from "vitest";
import { runProjection, type ProjectionInput, type ProjectionDependent } from "../../planning/projection-engine.js";
import { qualifyingChildrenOfYear } from "../../tax/dependent-age.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const child = (iso: string | null): ProjectionDependent => ({ dateOfBirth: iso == null ? null : utc(iso), relationship: "CHILD" });
const sibling = (iso: string): ProjectionDependent => ({ dateOfBirth: utc(iso), relationship: "SIBLING" });
const NONE = { childrenUnder17: 0, childrenAge17Plus: 0 };
const MIA = child("2027-04-18"); // dual-earner's child on file

/**
 * dual-earner's shape, constructed: MFJ, NYC, one earner's wages, no balances, every return 0.
 */
function household(wages: number, dependents: readonly ProjectionDependent[], years = 3): ProjectionInput {
  return {
    assumptions: {
      inflationRate: 0,
      ssBenefitReduction: 0,
      returnUsLargeCap: 0,
      returnUsSmallCap: 0,
      returnIntlDeveloped: 0,
      returnEmergingMarkets: 0,
      returnUsAggregateBonds: 0,
      returnRealEstate: 0,
      returnCash: 0,
      returnListedReits: 0,
      retirementSpendingPct: 1,
      spendingGrowthRate: 0,
      savingsToInvestmentsPct: 0.6,
    },
    members: [
      {
        memberId: "alex",
        name: "Alex",
        currentAge: 36,
        retirementAge: 95,
        currentAnnualSalary: wages,
        salaryGrowthRate: 0,
        annualBonusEstimate: 0,
        ssBenefitMonthly: 0,
        ssClaimingAge: 70,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    milestones: [],
    snapshot: {
      totalAssets: 0,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 0,
      currentAnnualSpending: 100_000,
      currentAnnualIncome: wages,
      assetAllocation: { equities: 0.6, fixedIncome: 0.3, realEstate: 0, cash: 0.1, other: 0 },
    },
    projectionYears: years,
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "NY", "NYC"),
    dependents,
  };
}

/**
 * Each year's tax WITHOUT the children less WITH them: the federal and state differences, by
 * year.
 */
function credits(wages: number, dependents: readonly ProjectionDependent[], years = 3, currentYear = 2026) {
  const without = runProjection(household(wages, [], years), { currentYear }).years;
  const withKids = runProjection(household(wages, dependents, years), { currentYear }).years;
  return without.map((y, i) => ({
    year: y.year,
    agi: y.adjustedGrossIncome,
    federal: Math.round((y.federalTax - withKids[i]!.federalTax) * 100) / 100,
    state: Math.round((y.stateTax - withKids[i]!.stateTax) * 100) / 100,
    total: Math.round((y.totalTax - withKids[i]!.totalTax) * 100) / 100,
  }));
}

describe("the year's qualifying children: the ONE function both paths call", () => {
  /** A LATER projection year (the plan began in 2020): the under-19 rule applies. */
  const later = (deps: readonly ProjectionDependent[], year: number) => qualifyingChildrenOfYear(deps, year, 2020);
  /** The FIRST year: the stated fact stands. */
  const first = (deps: readonly ProjectionDependent[], year: number) => qualifyingChildrenOfYear(deps, year, year);

  it("under 17 at 31 December takes the credit; the year the child turns 17 they move to 17-plus", () => {
    const c = child("2010-06-01");
    expect(later([c], 2026)).toEqual({ childrenUnder17: 1, childrenAge17Plus: 0 });
    expect(later([c], 2027)).toEqual({ childrenUnder17: 0, childrenAge17Plus: 1 });
    expect(later([c], 2028)).toEqual({ childrenUnder17: 0, childrenAge17Plus: 1 });
  });

  it("in a later year, 19 or more at 31 December counts for nothing — no dependent counts forever", () => {
    const c = child("2010-06-01");
    expect(later([c], 2029)).toEqual(NONE);
    expect(later([c], 2060)).toEqual(NONE);
  });

  it("in the first year a stated dependent child counts at any age (a disabled child, a student)", () => {
    expect(first([child("2005-01-01")], 2026)).toEqual({ childrenUnder17: 0, childrenAge17Plus: 1 });
    expect(first([child("1980-01-01")], 2026)).toEqual({ childrenUnder17: 0, childrenAge17Plus: 1 });
    expect(later([child("2005-01-01")], 2026)).toEqual(NONE);
  });

  it("the 31 December edges: born 31 Dec 2009 is 17 in 2026; born 1 Jan 2010 is 16; 31 Dec 2007 is 19", () => {
    expect(later([child("2009-12-31")], 2026)).toEqual({ childrenUnder17: 0, childrenAge17Plus: 1 });
    expect(later([child("2010-01-01")], 2026)).toEqual({ childrenUnder17: 1, childrenAge17Plus: 0 });
    expect(later([child("2007-12-31")], 2026)).toEqual(NONE);
    expect(later([child("2008-01-01")], 2026)).toEqual({ childrenUnder17: 0, childrenAge17Plus: 1 });
  });

  it("an unborn child, an undated child and a dependent who is not a child count for nothing — first year or later", () => {
    for (const q of [first, later]) {
      expect(q([MIA], 2026)).toEqual(NONE);
      expect(q([child(null)], 2026)).toEqual(NONE);
      expect(q([sibling("2016-03-10")], 2026)).toEqual(NONE);
      expect(q([{ dateOfBirth: utc("1960-03-10"), relationship: "PARENT" }], 2026)).toEqual(NONE);
      expect(q([{ dateOfBirth: utc("2016-03-10"), relationship: null }], 2026)).toEqual(NONE);
      expect(q([], 2026)).toEqual(NONE);
    }
    expect(later([MIA], 2027)).toEqual({ childrenUnder17: 1, childrenAge17Plus: 0 });
  });

  it("several children are counted by age", () => {
    const kids = [child("2016-03-10"), child("2020-11-30"), child("2009-02-01"), child("2001-01-01"), sibling("2018-01-01")];
    expect(later(kids, 2026)).toEqual({ childrenUnder17: 2, childrenAge17Plus: 1 });
    expect(first(kids, 2026)).toEqual({ childrenUnder17: 2, childrenAge17Plus: 2 });
  });
});

describe("dual-earner's shape: the §24 credit reaches the projection, $2,200.00 a child", () => {
  it("one child of 10, MFJ, AGI $285,600 (under $400,000): federal −2,200.00 in the year", () => {
    const [y] = credits(285_600, [child("2016-03-10")]);
    expect(y!.agi).toBe(285_600);
    expect(y!.federal).toBe(2_200);
  });

  it("two children: −4,400.00", () => {
    const [y] = credits(285_600, [child("2016-03-10"), child("2020-11-30")]);
    expect(y!.federal).toBe(4_400);
  });
});

describe("the phase-out at its threshold (§24(b), $400,000 MFJ, not indexed)", () => {
  it("AGI $412,345.67: 13 steps of $1,000 or fraction × $50 = $650 off → $1,550.00", () => {
    const [y] = credits(412_345.67, [child("2016-03-10")]);
    expect(y!.agi).toBe(412_345.67);
    expect(y!.federal).toBe(1_550);
  });

  it("AGI exactly $400,000: no reduction → $2,200.00; $400,000.01 → one step → $2,150.00", () => {
    expect(credits(400_000, [child("2016-03-10")])[0]!.federal).toBe(2_200);
    expect(credits(400_000.01, [child("2016-03-10")])[0]!.federal).toBe(2_150);
  });

  it("AGI $444,000.00: 44 steps × $50 = $2,200 → fully phased out, 0.00", () => {
    expect(credits(444_000, [child("2016-03-10")])[0]!.federal).toBe(0);
  });
});

describe("Mia's years: the engine's year-by-year ages (dual-earner's child, born 2027-04-18)", () => {
  const byYear = new Map(credits(285_600, [MIA], 20).map((r) => [r.year, r.federal]));

  it("2026 — not yet born: 0.00 (the unborn credit stays closed)", () => {
    expect(byYear.get(2026)).toBe(0);
  });

  const INDEXED: Readonly<Record<number, number>> = {
    2027: 2_300, 2028: 2_300, 2029: 2_400, 2030: 2_400, 2031: 2_500, 2032: 2_600, 2033: 2_600, 2034: 2_700,
    2035: 2_800, 2036: 2_800, 2037: 2_900, 2038: 3_000, 2039: 3_100, 2040: 3_100, 2041: 3_200, 2042: 3_300, 2043: 3_400,
  };

  it("2027 through 2043 — under 17 on 31 December: the indexed credit", () => {
    for (let y = 2027; y <= 2043; y++) expect(byYear.get(y), `${y}`).toBe(INDEXED[y]);
  });

  it("2044 and 2045 — 17 and 18: the $500 other-dependent credit, not the child credit", () => {
    expect(byYear.get(2044)).toBe(500);
    expect(byYear.get(2045)).toBe(500);
  });
});

describe("only the household's children are counted (isDependent AND CHILD)", () => {
  it("a dependent who is not a child (a 10-year-old sibling): 0.00", () => {
    expect(credits(285_600, [sibling("2016-03-10")])[0]!.federal).toBe(0);
  });

  it("an undated child: 0.00", () => {
    expect(credits(285_600, [child(null)])[0]!.federal).toBe(0);
  });
});

describe("New York's dependent exemption reaches the projection", () => {
  it("one child: stateTax Δ 59.00 (1,000 × 5.90%), totalTax Δ 2,297.76 (2,200 + 59.00 + NYC 38.76)", () => {
    const [y] = credits(285_600, [child("2016-03-10")]);
    expect(y!.state).toBe(59);
    expect(y!.total).toBe(2_297.76);
  });
});
