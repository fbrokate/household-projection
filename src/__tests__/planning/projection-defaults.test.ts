import { describe, it, expect } from "vitest";
import { DEFAULT_PROJECTION_ASSUMPTIONS, defaultProjectionAssumptions } from "../../planning/projection-defaults.js";
import { PROJECTION_ASSUMPTION_KEYS } from "../../planning/assumption-register.js";

describe("the default projection assumptions ARE the schema defaults", () => {
  it("covers every engine assumption and nothing else", () => {
    expect(Object.keys(DEFAULT_PROJECTION_ASSUMPTIONS).sort()).toEqual(
      Object.keys(PROJECTION_ASSUMPTION_KEYS).sort(),
    );
  });

  it("hands out a fresh mutable copy, never the shared frozen object", () => {
    const a = defaultProjectionAssumptions();
    const b = defaultProjectionAssumptions();
    expect(a).not.toBe(b);
    expect(a).not.toBe(DEFAULT_PROJECTION_ASSUMPTIONS);
    a.inflationRate = 0.99;
    expect(defaultProjectionAssumptions().inflationRate).toBe(
      DEFAULT_PROJECTION_ASSUMPTIONS.inflationRate,
    );
  });

  it("is not the earlier code set — the one that was nearly 2× on equity", () => {
    expect(DEFAULT_PROJECTION_ASSUMPTIONS.returnUsLargeCap).not.toBe(0.1);
    expect(DEFAULT_PROJECTION_ASSUMPTIONS.spendingGrowthRate).not.toBe(0.025);
  });
});
