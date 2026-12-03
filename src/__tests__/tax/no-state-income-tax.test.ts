import { describe, expect, it } from "vitest";
import { PART_YEAR_METHODS, hasNoStateIncomeTax, noIncomeTaxLinePrints } from "../../tax/part-year-residency.js";

describe("hasNoStateIncomeTax / noIncomeTaxLinePrints", () => {
  it("the nine NONE rows are exactly the predicate's states", () => {
    const none = Object.entries(PART_YEAR_METHODS).filter(([, r]) => r.method === "NONE").map(([c]) => c).sort();
    expect(none).toEqual(["AK", "FL", "NH", "NV", "SD", "TN", "TX", "WA", "WY"]);
    for (const c of none) expect(hasNoStateIncomeTax(c)).toBe(true);
    expect(hasNoStateIncomeTax("CA")).toBe(false);
    expect(hasNoStateIncomeTax(null)).toBe(false);
    expect(hasNoStateIncomeTax(" tx ")).toBe(true);
  });
  it("the sentence prints for AK FL NV SD TN TX WY only — WA and NH are held", () => {
    const prints = ["AK", "FL", "NV", "SD", "TN", "TX", "WY"];
    for (const c of prints) expect(noIncomeTaxLinePrints(c)).toBe(true);
    for (const c of ["WA", "NH", "CA", "NY"]) expect(noIncomeTaxLinePrints(c)).toBe(false);
    expect(noIncomeTaxLinePrints(null)).toBe(false);
  });
});
