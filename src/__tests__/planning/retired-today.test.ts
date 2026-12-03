import { describe, it, expect } from "vitest";
import { isRetiredToday, memberRetiredInYear } from "../../planning/retired-today.js";
import { alreadyRetiredArms, isAlreadyRetired } from "../../planning/already-retired.js";

describe("isRetiredToday", () => {
  it("a retirement year at or before the plan's first year is retired (retired: 2012 vs 2026)", () => {
    expect(
      isRetiredToday({
        retirementYear: 2012,
        firstYear: 2026,
        members: [{ currentAge: 77, retirementAge: 63 }, { currentAge: 75, retirementAge: 66 }],
      }),
    ).toBe(true);
    expect(isRetiredToday({ retirementYear: 2026, firstYear: 2026, members: [] })).toBe(true);
  });

  it("a retirement year ahead is not — whatever the local age rule would have said (dual-earner: 2057)", () => {
    expect(
      isRetiredToday({
        retirementYear: 2057,
        firstYear: 2026,
        members: [{ currentAge: 32, retirementAge: 63 }, { currentAge: 34, retirementAge: 63 }],
      }),
    ).toBe(false);
  });

  it("with no stated year, every earner with a known age at or past their stop age is retired", () => {
    expect(
      isRetiredToday({
        retirementYear: null,
        firstYear: 2026,
        members: [{ currentAge: 70, retirementAge: 65 }, { currentAge: null, retirementAge: 65 }],
      }),
    ).toBe(true);
    expect(
      isRetiredToday({
        retirementYear: null,
        firstYear: 2026,
        members: [{ currentAge: 70, retirementAge: 65 }, { currentAge: 50, retirementAge: 65 }],
      }),
    ).toBe(false);
  });

  it("no known age at all is not retired (thin) — the absence of a fact is not a fact", () => {
    expect(
      isRetiredToday({ retirementYear: null, firstYear: null, members: [{ currentAge: null, retirementAge: 65 }] }),
    ).toBe(false);
  });
});

describe("memberRetiredInYear — one rule for every reader", () => {
  it("at the stop age is retired (>=), one year short is not, and the index moves the age", () => {
    expect(memberRetiredInYear({ currentAge: 65, retirementAge: 65 }, 0)).toBe(true);
    expect(memberRetiredInYear({ currentAge: 64, retirementAge: 65 }, 0)).toBe(false);
    expect(memberRetiredInYear({ currentAge: 64, retirementAge: 65 }, 1)).toBe(true);
    expect(memberRetiredInYear({ currentAge: 55, retirementAge: 65 }, 9)).toBe(false);
    expect(memberRetiredInYear({ currentAge: 55, retirementAge: 65 }, 10)).toBe(true);
  });

  it("an unknown age is never retired, in any year", () => {
    expect(memberRetiredInYear({ currentAge: null, retirementAge: 65 }, 0)).toBe(false);
    expect(memberRetiredInYear({ currentAge: null, retirementAge: 65 }, 40)).toBe(false);
  });

  it("is monotonic in the year index — once retired, retired for the plan", () => {
    const m = { currentAge: 60, retirementAge: 63 };
    let seen = false;
    for (let i = 0; i < 30; i++) {
      const r = memberRetiredInYear(m, i);
      if (seen) expect(r, `year ${i}`).toBe(true);
      seen = seen || r;
    }
    expect(seen).toBe(true);
  });
});

/**
 * G-ret-rule — the retirement plan's ONE rule: every adult SAID *Already retired* (the room's exit)
 * OR every adult is past their stop age. Red by revert, each arm: drop `stated` from `isAlreadyRetired` → the
 * 62-year-old who said so is planned a stop at 65; drop `byAge` → retired's shape with no work status is planned one.
 */
describe("isAlreadyRetired — the person's own word first, the age second", () => {
  const said62 = { currentAge: 62, retirementAge: 65, employmentStatus: "RETIRED" };
  const working62 = { currentAge: 62, retirementAge: 65, employmentStatus: "EMPLOYED" };
  const past77 = { currentAge: 77, retirementAge: 65, employmentStatus: null };
  it("the stated arm: said *Already retired* under the stop age → retired", () => {
    expect(alreadyRetiredArms([said62])).toEqual({ stated: true, byAge: false });
    expect(isAlreadyRetired([said62])).toBe(true);
  });
  it("the age arm: past every stop age with no work status (retired's shape) → retired", () => {
    expect(alreadyRetiredArms([past77])).toEqual({ stated: false, byAge: true });
    expect(isAlreadyRetired([past77])).toBe(true);
  });
  it("neither: working, under the stop age → not retired; a couple needs EVERY adult on one arm", () => {
    expect(isAlreadyRetired([working62])).toBe(false);
    expect(isAlreadyRetired([said62, working62])).toBe(false);
    expect(isAlreadyRetired([said62, { ...said62, currentAge: 60 }])).toBe(true);
  });
  it("no adults → neither arm (nobody to plan a retirement for)", () => {
    expect(alreadyRetiredArms([])).toEqual({ stated: false, byAge: false });
  });
});
