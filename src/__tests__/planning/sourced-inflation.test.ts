/** Inflation opens on a dated source — One constant, three consumers. */

import { describe, it, expect } from "vitest";
import {
  DEFAULT_PROJECTION_ASSUMPTIONS,
  SOURCED_INFLATION,
} from "../../planning/projection-defaults.js";
import { ASSUMPTION_REGISTER } from "../../planning/assumption-register.js";

const entry = () => ASSUMPTION_REGISTER.find((e) => e.id === "inflation")!;

describe("SOURCED_INFLATION", () => {
  it("the engine's default IS the sourced rate — not a copy of it", () => {
    expect(DEFAULT_PROJECTION_ASSUMPTIONS.inflationRate).toBe(SOURCED_INFLATION.rate);

    expect(SOURCED_INFLATION.rate).toBe(0.025);
  });

  it("the register's default and its provenance both READ the constant", () => {
    const e = entry();
    expect(e.currentDefault).toBe(`${(SOURCED_INFLATION.rate * 100).toFixed(1)}%`);
    expect(e.currentDefault).toBe("2.5%");
    expect(e.source).toContain(SOURCED_INFLATION.source);
    expect(e.source).toContain(SOURCED_INFLATION.vintage);
  });

  it("the whole struct is frozen — a consumer cannot edit the source out from under the register", () => {
    expect(Object.isFrozen(SOURCED_INFLATION)).toBe(true);
  });
});
