import { describe, it, expect } from "vitest";
import {
  divorceWriteRefusal,
  filingStatusAfterDivorce,
  type DivorceRuleMember,
} from "../../planning/divorce-rules.js";
import { resolveTaxBasis } from "../../tax/tax-basis.js";

const NOW = new Date("2026-09-29T12:00:00.000Z");
const adult = (id: string, dob: string, relationship: string | null = null): DivorceRuleMember => ({
  id,
  isDependent: false,
  relationship,
  dateOfBirth: new Date(dob),
});
const child = (id: string, dob: string): DivorceRuleMember => ({
  id,
  isDependent: true,
  relationship: "CHILD",
  dateOfBirth: new Date(dob),
});

/** The writer's call: the resolved status, then the rule. */
function refuse(stated: string | null, members: DivorceRuleMember[], departing: string | null) {
  const basis = resolveTaxBasis({
    taxFilingStatus: stated,
    taxState: null,
    taxCity: null,
    members,
    plansMarriage: false,
    now: NOW,
  });
  return divorceWriteRefusal({ filingStatus: basis.filingStatus, members, departingMemberId: departing, now: NOW })?.code ?? null;
}

// The seeded households.
const DEMO = [adult("member-alex", "1994-03-12"), adult("member-sam", "1992-08-25"), child("member-mia", "2027-04-18")];
const TIGHT = [adult("wei", "1979-04-18"), adult("robin", "1981-11-02")];
const UNDERWATER = [adult("sol", "1998-09-14")];

describe("who can divorce", () => {
  it("dual-earner (stated MFJ, two unstated adults) is accepted, Sam leaving", () => {
    expect(refuse("MARRIED_FILING_JOINTLY", DEMO, "member-sam")).toBeNull();
  });
  it("tight-budget (stated MFJ) is accepted, Robin leaving", () => {
    expect(refuse("MARRIED_FILING_JOINTLY", TIGHT, "robin")).toBeNull();
  });
  it("underwater (SINGLE, one adult) is refused no_partner_on_file", () => {
    expect(refuse("SINGLE", UNDERWATER, "sol")).toBe("no_partner_on_file");
  });
  it("SELF + PARTNER is refused no_partner_on_file — even stated MFJ (a partner is not a filing-unit candidate)", () => {
    const m = [adult("a", "1985-01-01", "SELF"), adult("b", "1986-01-01", "PARTNER")];
    expect(refuse("MARRIED_FILING_JOINTLY", m, "b")).toBe("no_partner_on_file");
    expect(refuse(null, m, "b")).toBe("no_partner_on_file");
  });

  it("two unstated adults, nothing stated (two returns by default) are refused no_partner_on_file", () => {
    expect(refuse(null, TIGHT, "robin")).toBe("no_partner_on_file");
  });
  it("two unstated adults with a stated SINGLE are refused no_partner_on_file", () => {
    expect(refuse("SINGLE", TIGHT, "robin")).toBe("no_partner_on_file");
  });
  it("three unstated adults, nothing stated (the default is SINGLE) are refused no_partner_on_file", () => {
    const m = [adult("p1", "1960-01-01"), adult("p2", "1962-01-01"), adult("kid", "1995-01-01")];
    expect(refuse(null, m, "p2")).toBe("no_partner_on_file");
  });
  it("a departing member outside the married pair is refused departing_member_invalid", () => {
    expect(refuse("MARRIED_FILING_JOINTLY", DEMO, "member-mia")).toBe("departing_member_invalid");
    expect(refuse("MARRIED_FILING_JOINTLY", DEMO, null)).toBe("departing_member_invalid");
    expect(refuse("MARRIED_FILING_JOINTLY", DEMO, "someone-else")).toBe("departing_member_invalid");
    // A stated spouse narrows the pair to the spouse and the self: a parent on file is not in
    // it.
    const withParent = [adult("me", "1980-01-01", "SELF"), adult("sp", "1981-01-01", "SPOUSE"), adult("mum", "1955-01-01")];
    expect(refuse("MARRIED_FILING_JOINTLY", withParent, "mum")).toBe("departing_member_invalid");
    expect(refuse("MARRIED_FILING_JOINTLY", withParent, "sp")).toBeNull();
    expect(refuse("MARRIED_FILING_JOINTLY", withParent, "me")).toBeNull();
  });
});

describe("filing after (§7703(a)(1), §2(b), §152(c)(3)): head of household while a dependent is under 19 on 31 Dec", () => {
  const MIA = new Date("2027-04-18T00:00:00.000Z");
  it("tight-budget (no dependents): SINGLE every year from the divorce", () => {
    for (const y of [2028, 2029, 2050]) expect(filingStatusAfterDivorce(y, [])).toBe("SINGLE");
  });
  it("dual-earner (Mia born 2027): HOH 2028–2045, SINGLE from 2046", () => {
    expect(filingStatusAfterDivorce(2028, [MIA])).toBe("HEAD_OF_HOUSEHOLD");
    expect(filingStatusAfterDivorce(2045, [MIA])).toBe("HEAD_OF_HOUSEHOLD");
    expect(filingStatusAfterDivorce(2046, [MIA])).toBe("SINGLE");
  });
  it("a dependent not yet born, or with no birth year on file, does not qualify", () => {
    expect(filingStatusAfterDivorce(2026, [MIA])).toBe("SINGLE");
    expect(filingStatusAfterDivorce(2030, [null])).toBe("SINGLE");
  });
});
