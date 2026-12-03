import { describe, expect, it } from "vitest";
import {
  ASSUMPTION_REGISTER,
  PROJECTION_ASSUMPTION_KEYS,
  findAssumption,
} from "../../planning/assumption-register.js";
import { DEFAULT_PROJECTION_ASSUMPTIONS } from "../../planning/projection-defaults.js";

describe("the assumption register", () => {
  it("has exactly one entry for every field the engine reads", () => {
    const fields = ASSUMPTION_REGISTER.map((e) => e.field).filter((f) => f != null);
    expect([...fields].sort()).toEqual(Object.keys(PROJECTION_ASSUMPTION_KEYS).sort());
    expect(Object.keys(DEFAULT_PROJECTION_ASSUMPTIONS).sort()).toEqual([...fields].sort());
  });

  it("has unique ids and a source on every entry", () => {
    const ids = ASSUMPTION_REGISTER.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of ASSUMPTION_REGISTER) expect(e.source.length, e.id).toBeGreaterThan(20);
  });

  it("dates every cited entry", () => {
    for (const e of ASSUMPTION_REGISTER) {
      if (e.citation.status === "cited") expect(e.citation.asOf, e.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("states each default as the figure the engine actually runs", () => {
    for (const e of ASSUMPTION_REGISTER) {
      if (e.field == null) continue;
      const pct = `${+(DEFAULT_PROJECTION_ASSUMPTIONS[e.field] * 100).toFixed(4)}%`;
      expect(e.currentDefault.startsWith(pct), e.id).toBe(true);
    }
  });

  it("is found by id or by field", () => {
    expect(findAssumption("inflation")?.field).toBe("inflationRate");
    expect(findAssumption("inflationRate")?.id).toBe("inflation");
    expect(findAssumption("nothing")).toBeNull();
  });
});
