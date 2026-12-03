/** Tests for the projection horizon authority. */
import { describe, it, expect } from "vitest";
import {
  resolveProjectionHorizon,
  MIN_HORIZON_YEARS,
  MAX_HORIZON_YEARS,
  NO_AGE_FALLBACK_YEARS,
  PLANNING_HORIZON_AGE,
  PLANNING_HORIZON_SOURCE,
  type HorizonMemberInput,
} from "../../planning/projection-horizon.js";

function member(overrides?: Partial<HorizonMemberInput>): HorizonMemberInput {
  return {
    memberId: "primary",
    name: "Alex",
    currentAge: 32,
    ...overrides,
  };
}

describe("the horizon guard bands, as literals", () => {
  it("floor 5 · cap 100 · no-age fallback 35", () => {
    // If you are changing one of these, change the LITERAL in every assertion below too, and
    // argue the new value in the module header. Do not point these assertions back at the
    // constants — that is the defect this replaced.
    expect(MIN_HORIZON_YEARS).toBe(5);
    expect(MAX_HORIZON_YEARS).toBe(100);
    expect(NO_AGE_FALLBACK_YEARS).toBe(35);
  });
});

describe("resolveProjectionHorizon", () => {
  it("reaches the year the primary member turns 95 — the demo case that was 24 years short at 35", () => {
    const h = resolveProjectionHorizon([member()], 2026);

    // Alex: 32 today, and the plan runs to 95 → 2026 + 63 = 2089.
    expect(h.endYear).toBe(2089);
    expect(h.basis).toBe("LIFE_EXPECTANCY");
    // Inclusive of the current year: the engine emits index 0 for 2026.
    expect(h.years).toBe(64);
    // The incumbent value must NOT be what comes back.
    expect(h.years).not.toBe(35);
  });

  it("emits exactly enough years for the engine to reach endYear inclusive", () => {
    const currentYear = 2026;
    const h = resolveProjectionHorizon([member()], currentYear);

    // The engine loops `for (i = 0; i < projectionYears; i++)` with `year = currentYear + i`,
    // so the last year it emits is this.
    const lastEngineYear = currentYear + h.years - 1;
    expect(lastEngineYear).toBe(h.endYear);
  });

  it("is governed by the YOUNGEST member, not the first one", () => {
    const sam = member({ memberId: "sam", name: "Sam", currentAge: 34 });

    const alex = member({ memberId: "alex", name: "Alex", currentAge: 32 });

    const h = resolveProjectionHorizon([sam, alex], 2026);

    expect(h.endYear).toBe(2089); // 2026 + (95 - 32), Alex's, not Sam's 2087 (was 2084 at 90)
    expect(h.governedBy).toEqual({ memberId: "alex", name: "Alex" });
  });

  it("skips members with no known age rather than treating them as age 0", () => {
    const known = member({ memberId: "alex", currentAge: 32 });
    const unknown = member({ memberId: "ghost", name: "?", currentAge: null });

    const h = resolveProjectionHorizon([known, unknown], 2026);

    // If `null` were coerced to 0 the horizon would run to 2121.
    expect(h.endYear).toBe(2089);
    expect(h.governedBy?.memberId).toBe("alex");
  });

  it("falls back to the legacy 35 ONLY when no member has a known age", () => {
    const h = resolveProjectionHorizon(
      [member({ currentAge: null }), member({ memberId: "b", currentAge: null })],
      2026,
    );

    expect(h.basis).toBe("NO_KNOWN_AGE");
    expect(h.years).toBe(35);
    expect(h.endYear).toBe(2060); // 2026 + 35 − 1, inclusive of the current year
    expect(h.governedBy).toBeNull();
  });

  it("falls back when handed no members at all", () => {
    const h = resolveProjectionHorizon([], 2026);
    expect(h.basis).toBe("NO_KNOWN_AGE");
    expect(h.years).toBe(35);
  });

  it("floors a household already past the age the plan runs to, instead of returning a dead horizon", () => {
    // 99 against a plan that runs to 95 — a real case, and one that would otherwise ask the
    // engine for -3 years and draw no curve at all.
    const h = resolveProjectionHorizon([member({ currentAge: 99 })], 2026);

    expect(h.basis).toBe("PAST_LIFE_EXPECTANCY");
    expect(h.years).toBe(5);
    expect(h.endYear).toBe(2030); // 2026 + 5 − 1
  });

  it("floors rather than returning a horizon too short to plot", () => {
    // 93 against a horizon age of 95 → derived 3 years, under the floor (was 88 against 90).
    const h = resolveProjectionHorizon([member({ currentAge: 93 })], 2026);
    expect(h.years).toBe(5);
    expect(h.basis).toBe("PAST_LIFE_EXPECTANCY");
  });

  it("every member runs to PLANNING_HORIZON_AGE — the per-member column is gone", () => {
    const a = resolveProjectionHorizon([member({ memberId: "a", currentAge: 40 })], 2026);
    const b = resolveProjectionHorizon([member({ memberId: "b", currentAge: 40 })], 2026);
    expect(a.endYear).toBe(b.endYear);
    expect(a.endYear).toBe(2026 + (PLANNING_HORIZON_AGE - 40));
  });

  it("caps a nonsense AGE instead of running a million-iteration simulation", () => {
    const h = resolveProjectionHorizon([member({ currentAge: -12 })], 2026);

    expect(h.basis).toBe("CAPPED");
    expect(h.years).toBe(100);
    expect(h.endYear).toBe(2125); // 2026 + 100 − 1
    // The cap is a data-quality signal, so it still names who triggered it.
    expect(h.governedBy?.memberId).toBe("primary");
  });

  it("does not cap a long but plausible horizon", () => {
    // 20 today → 76 years. Long, entirely real, and inside the cap.
    const h = resolveProjectionHorizon([member({ currentAge: 20 })], 2026);
    expect(h.basis).toBe("LIFE_EXPECTANCY");
    expect(h.years).toBe(76);
    expect(h.endYear).toBe(2101);
  });

  it("admits the longest horizon the constant can produce, right up to the cap", () => {
    const h = resolveProjectionHorizon([member({ currentAge: 0 })], 2026);
    expect(h.years).toBe(96);
    expect(h.basis).toBe("LIFE_EXPECTANCY");
  });

  it("one year past the cap IS reported as capped — the boundary in both directions", () => {
    const h = resolveProjectionHorizon([member({ currentAge: -5 })], 2026);
    expect(h.years).toBe(100);
    expect(h.basis).toBe("CAPPED");
  });

  it("the horizon age is stated, and its source is named", () => {
    // A LITERAL, deliberately: this is the one number that decides how long every curve runs,
    // and pointing the assertion at the constant would make it unfalsifiable.
    expect(PLANNING_HORIZON_AGE).toBe(95);
    expect(PLANNING_HORIZON_SOURCE).not.toMatch(/PROVISIONAL/);
    expect(PLANNING_HORIZON_SOURCE).toMatch(/^Social Security Administration, Office of the Chief Actuary/);
  });
});
