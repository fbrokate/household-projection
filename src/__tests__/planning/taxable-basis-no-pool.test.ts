import { describe, expect, it } from "vitest";
import { resolveTaxableBasis } from "../../planning/taxable-basis.js";
import { DETERMINABLE_FACTS } from "../../planning/projection-completeness.js";

const holds = (source: string | undefined) => DETERMINABLE_FACTS.taxable_cost_basis!({ snapshot: { taxableBasisSource: source } } as never);

describe("the basis sentence only over a taxable pool", () => {
  it("no taxable pool (a tax-deferred-only household): NO_POOL, and the fact holds — no sentence", () => {
    expect(resolveTaxableBasis([]).source).toBe("NO_POOL");
    expect(resolveTaxableBasis([{ label: "Closed", balance: 0, holdings: [] }]).source).toBe("NO_POOL");
    expect(holds("NO_POOL")).toBe(true);
  });
  it("a brokerage with no basis on file: ASSUMED, and the fact is missing — the sentence is true there", () => {
    expect(resolveTaxableBasis([{ label: "Brokerage", balance: 10_000, holdings: [{ value: 10_000, costBasis: null, isCash: false }] }]).source).toBe("ASSUMED");
    expect(holds("ASSUMED")).toBe(false);
    expect(holds("PARTIAL")).toBe(false);
    expect(holds("HOLDINGS")).toBe(true);
  });
});
