/**
 * GUARDS. Red: (a) let `resolveSelfMember` take the FIRST unstated adult instead of requiring
 * exactly one; (b) restore a `PARTNER → SPOUSE` fold in `normalizeRelationship`; (c) make
 * `isSpouse` read `PARTNER` too; (d) drop an option from `RELATIONSHIP_OPTIONS` or give the
 * partnered slot a second shape.
 */
import { describe, it, expect } from "vitest";
import { isPartnered, isSpouse, normalizeRelationship, resolveSelfMember } from "../../common/household-members.js";

const NOW = new Date("2026-09-29T12:00:00.000Z");
const m = (id: string, relationship: string | null, extra: Partial<{ isDependent: boolean; dateOfBirth: Date }> = {}) => ({
  id,
  relationship,
  isDependent: extra.isDependent ?? false,
  dateOfBirth: extra.dateOfBirth ?? null,
});

describe("resolveSelfMember — one definition of you", () => {
  it("returns the SELF member when there is one, without promotion", () => {
    expect(resolveSelfMember([m("a", null), m("b", "SELF")], NOW)).toEqual({ member: m("b", "SELF"), promote: false });
  });

  it("a household with ONE unstated adult resolves to that adult, to be promoted (new-household's shape)", () => {
    const r = resolveSelfMember([m("fresh", null)], NOW);
    expect(r?.member.id).toBe("fresh");
    expect(r?.promote).toBe(true);
  });

  it("two unstated adults resolve to NOBODY — never a guess", () => {
    expect(resolveSelfMember([m("alex", null), m("sam", null)], NOW)).toBeNull();
  });

  it("dependents and known minors are never 'you'", () => {
    expect(
      resolveSelfMember(
        [m("alex", null), m("mia", "CHILD", { isDependent: true }), m("kid", null, { dateOfBirth: new Date("2015-01-01") })],
        NOW,
      )?.member.id,
    ).toBe("alex");
    expect(resolveSelfMember([m("kid", null, { isDependent: true })], NOW)).toBeNull();
  });

  it("a memberless household has no 'you'", () => {
    expect(resolveSelfMember([], NOW)).toBeNull();
  });
});

describe("normalizeRelationship — the one translation", () => {
  it.each([
    ["spouse", "SPOUSE"],
    // "partner" is its own word now. Red: restore `PARTNER → SPOUSE`.
    ["Partner", "PARTNER"],
    [" child ", "CHILD"],
    ["SELF", "SELF"],
    ["other", "OTHER"],
  ])("%s → %s", (input, word) => {
    expect(normalizeRelationship(input)).toBe(word);
  });

  it("blank or null is unstated; an unknown word is refused (undefined), never cast", () => {
    expect(normalizeRelationship(null)).toBeNull();
    expect(normalizeRelationship("  ")).toBeNull();
    expect(normalizeRelationship("roommate")).toBeUndefined();
  });
});

describe("isPartnered / isSpouse — one meaning each", () => {
  it("SPOUSE is partnered AND a spouse; PARTNER is partnered and NOT a spouse", () => {
    expect([isPartnered({ relationship: "SPOUSE" }), isSpouse({ relationship: "SPOUSE" })]).toEqual([true, true]);
    expect([isPartnered({ relationship: "PARTNER" }), isSpouse({ relationship: "PARTNER" })]).toEqual([true, false]);
  });

  it("nobody else is either", () => {
    for (const relationship of ["SELF", "CHILD", "PARENT", "SIBLING", "OTHER", null]) {
      expect([isPartnered({ relationship }), isSpouse({ relationship })]).toEqual([false, false]);
    }
  });
});
