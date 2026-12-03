import { describe, it, expect } from "vitest";
import {
  CAPITAL_GAINS_BRACKETS_BY_YEAR,
  FEDERAL_BRACKETS_BY_YEAR,
  getCapitalGainsBrackets,
  getFederalBrackets,
  inflateFromYear,
  latestKnownYear,
} from "../../tax/tax-data.js";

describe("memoised federal brackets", () => {
  it("equal a fresh inflation, for two CPI rates asked in turn — the rate is part of the key", () => {
    // From the table's OWN latest row, not TAX_DATA_LATEST_YEAR.
    const base = latestKnownYear(FEDERAL_BRACKETS_BY_YEAR);
    expect(base).toBe(2026);
    for (const cpi of [0.025, 0.03, 0.025]) {
      const got = getFederalBrackets("MARRIED_FILING_JOINTLY", 2040, cpi);
      const fresh = FEDERAL_BRACKETS_BY_YEAR[base]!.MARRIED_FILING_JOINTLY.map((b) => ({
        min: inflateFromYear(b.min, base, 2040, cpi),
        max: b.max === Infinity ? Infinity : inflateFromYear(b.max, base, 2040, cpi),
        rate: b.rate,
      }));
      expect(got).toEqual(fresh);
    }
    expect(getFederalBrackets("SINGLE", 2040, 0.025)).not.toEqual(getFederalBrackets("SINGLE", 2040, 0.03));
  });

  it("the year is part of the key", () => {
    expect(getFederalBrackets("SINGLE", 2040, 0.025)).not.toEqual(getFederalBrackets("SINGLE", 2041, 0.025));
  });

  it("a repeat ask returns the shared table", () => {
    expect(getFederalBrackets("SINGLE", 2050, 0.025)).toBe(getFederalBrackets("SINGLE", 2050, 0.025));
  });
});

describe("memoised capital-gains brackets", () => {
  it("equal a fresh inflation, for two CPI rates asked in turn", () => {
    const base = latestKnownYear(CAPITAL_GAINS_BRACKETS_BY_YEAR);
    for (const cpi of [0.03, 0.025, 0.03]) {
      const got = getCapitalGainsBrackets("SINGLE", 2045, cpi);
      const fresh = CAPITAL_GAINS_BRACKETS_BY_YEAR[base]!.SINGLE.map((b) => ({
        min: inflateFromYear(b.min, base, 2045, cpi),
        max: b.max === Infinity ? Infinity : inflateFromYear(b.max, base, 2045, cpi),
        rate: b.rate,
      }));
      expect(got).toEqual(fresh);
    }
  });
});
