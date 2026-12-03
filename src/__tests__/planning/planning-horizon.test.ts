import { describe, expect, it } from "vitest";
import {
  PLANNING_HORIZON_AGE,
  PLANNING_HORIZON_SOURCE,
  resolveProjectionHorizon,
} from "../../planning/projection-horizon.js";

const FIN_SECTION_12_SOURCE =
  "Social Security Administration, Office of the Chief Actuary — Period Life Table, 2023, as used in the 2026 Trustees Report (ssa.gov/oact/STATS/table4c6.html, read 2026-10-22). Of those alive at 65, 14.4% of women and 8.0% of men reach 95, and 21% of couples have one who does. A planning horizon, not a forecast of any life.";

describe("the planning age and its source", () => {
  it("is 95, sourced to the SSA period life table, byte for byte", () => {
    expect(PLANNING_HORIZON_AGE).toBe(95);
    expect(PLANNING_HORIZON_SOURCE).toBe(FIN_SECTION_12_SOURCE);
  });
});

describe("the end year", () => {
  it("dual-earner: Alex b. 1994 governs → 2089, 64 rows; Sam is 97 then", () => {
    const h = resolveProjectionHorizon(
      [
        { memberId: "sam", name: "Sam", currentAge: 34, birthYear: 1992 },
        { memberId: "alex", name: "Alex", currentAge: 32, birthYear: 1994 },
      ],
      2026,
    );
    expect(h).toEqual({ years: 64, endYear: 2089, basis: "LIFE_EXPECTANCY", governedBy: { memberId: "alex", name: "Alex" } });
  });

  it("a 2 November birthday at the 29 September pin ends the year she turns 95 (tight-budget's Robin → 2076)", () => {
    // Robin b. 1981-11-02 is 44 on 2026-09-29: completed-age arithmetic says 2026 + 51 = 2077
    // — the year she turns 96.
    const h = resolveProjectionHorizon([{ memberId: "robin", name: "Robin", currentAge: 44, birthYear: 1981 }], 2026);
    expect(h.endYear).toBe(2076);
    expect(h.years).toBe(51);
  });

  it("with no birth year on the input, the age still derives it (the frozen inputs' shape)", () => {
    const h = resolveProjectionHorizon([{ memberId: "a", name: "A", currentAge: 32 }], 2026);
    expect(h.endYear).toBe(2026 + 95 - 32);
  });

  it("an adult of 20 → 2101, 76 rows, age-derived (the cap of 100 does not bind)", () => {
    const h = resolveProjectionHorizon([{ memberId: "a", name: "A", currentAge: 20, birthYear: 2006 }], 2026);
    expect([h.endYear, h.years, h.basis]).toEqual([2101, 76, "LIFE_EXPECTANCY"]);
  });

  it("every adult at 92 or past → the 5-year floor, not age-derived (the floor's boundary at 95)", () => {
    for (const age of [92, 94, 95, 99]) {
      const h = resolveProjectionHorizon([{ memberId: "a", name: "A", currentAge: age, birthYear: 2026 - age }], 2026);
      expect([h.years, h.basis]).toEqual([5, "PAST_LIFE_EXPECTANCY"]);
    }
  });

  it("an adult of 91 runs to the year they are 95 — 2030, age-derived (floored at 90, it prints now)", () => {
    const h = resolveProjectionHorizon([{ memberId: "a", name: "A", currentAge: 91, birthYear: 1935 }], 2026);
    expect([h.endYear, h.years, h.basis]).toEqual([2030, 5, "LIFE_EXPECTANCY"]);
  });
});

describe("the no-input fallback drops dependents before reading an age", () => {
  it("adults 40 and 38 with a child of 5, straight from the members → the year the 38-year-old turns 95 (2083)", async () => {
    const { horizonForHouseholdMembers } = await import("../../planning/projection-horizon.js");
    const h = horizonForHouseholdMembers(
      [
        { id: "a40", isDependent: false, dateOfBirth: new Date("1986-01-01T00:00:00Z") },
        { id: "a38", isDependent: false, dateOfBirth: new Date("1988-01-01T00:00:00Z") },
        { id: "kid", isDependent: true, dateOfBirth: new Date("2021-01-01T00:00:00Z") },
      ],
      new Date("2026-09-29T12:00:00Z"),
      2026,
    );
    // Red by revert: the child counted → 2021 + 95 = 2116, capped at 100 rows.
    expect([h.endYear, h.years, h.governedBy?.memberId]).toEqual([2083, 58, "a38"]);
  });
});
