import { describe, it, expect } from "vitest";
import { resolveTaxBasis, defaultFilingStatus, normalizeCityCode, taxFactPresent, statusDependentFiguresWithheld, type TaxBasisMember, type TaxBasisInput } from "../../tax/tax-basis.js";
import { DETERMINABLE_FACTS } from "../../planning/projection-completeness.js";
import type { ProjectionInput } from "../../planning/projection-engine.js";
import type { TaxBasis } from "../../types/tax-basis.js";

const NOW = new Date("2026-09-14T12:00:00Z");
const adult = (over: Partial<TaxBasisMember> = {}): TaxBasisMember => ({
  isDependent: false,
  relationship: null,
  dateOfBirth: new Date("1990-03-12"),
  ...over,
});

const input = (over: Partial<TaxBasisInput> = {}): TaxBasisInput => ({
  taxFilingStatus: null,
  taxState: null,
  taxCity: null,
  members: [adult(), adult()],
  plansMarriage: false,
  now: NOW,
  ...over,
});

describe("the default filing status, derived from who is in the plan", () => {
  it.each([
    ["no members", [], "SINGLE"],
    ["one adult", [adult()], "SINGLE"],

    ["two adults with no relationship on file", [adult(), adult()], "SINGLE"],
    ["three unrelated adults — no joint return to assume", [adult(), adult(), adult()], "SINGLE"],
    ["three adults, one recorded as SPOUSE", [adult({ relationship: "SELF" }), adult({ relationship: "SPOUSE" }), adult({ relationship: null })], "MARRIED_FILING_JOINTLY"],
    ["an adult plus a DEPENDENT adult (the dependent filter)", [adult(), adult({ isDependent: true })], "SINGLE"],
    ["an adult plus a non-dependent PARENT (not on a joint return)", [adult(), adult({ relationship: "PARENT" })], "SINGLE"],
    ["an adult plus an adult CHILD", [adult(), adult({ relationship: "CHILD" })], "SINGLE"],
    ["an adult plus a known under-18, not marked dependent", [adult(), adult({ dateOfBirth: new Date("2010-01-01") })], "SINGLE"],
    ["an adult plus a member with no date of birth (counts as an adult — two returns)", [adult(), adult({ dateOfBirth: null })], "SINGLE"],
    // A child born in a LATER year does not qualify for head of household this year
    // (`qualifiesHeadOfHousehold`).
    ["two unstated adults + a dependent child born next year", [adult(), adult(), adult({ isDependent: true, relationship: "CHILD", dateOfBirth: new Date("2027-04-18") })], "SINGLE"],
    ["SELF + a stated SPOUSE + a dependent child", [adult({ relationship: "SELF" }), adult({ relationship: "SPOUSE" }), adult({ isDependent: true, relationship: "CHILD", dateOfBirth: new Date("2020-04-18") })], "MARRIED_FILING_JOINTLY"],
    ["one adult + a dependent child (8)", [adult(), adult({ isDependent: true, relationship: "CHILD", dateOfBirth: new Date("2018-04-18") })], "HEAD_OF_HOUSEHOLD"],
  ] as const)("%s → %s", (_label, members, expected) => {
    expect(defaultFilingStatus(members as readonly TaxBasisMember[], false, NOW)).toBe(expected);
  });

  it("the under-18 test is read at `now` — a birthday moves the filing UNIT (one return → two)", () => {
    const turning18 = adult({ dateOfBirth: new Date("2008-09-20") });
    const before = resolveTaxBasis(input({ members: [adult(), turning18], now: new Date("2026-09-14T12:00:00Z") }));
    const after = resolveTaxBasis(input({ members: [adult(), turning18], now: new Date("2026-09-21T12:00:00Z") }));
    expect(before.filingStatus).toBe("SINGLE");
    expect(before.filingUnit).toBeUndefined();
    expect(after.filingStatus).toBe("SINGLE");
    expect(after.filingUnit?.returns).toHaveLength(2);
  });

  it("SELF + PARTNER never files jointly; SELF + SPOUSE does; two unstated adults do not", () => {
    expect(defaultFilingStatus([adult({ relationship: "SELF" }), adult({ relationship: "PARTNER" })], false, NOW)).toBe(
      "SINGLE",
    );
    expect(defaultFilingStatus([adult({ relationship: "SELF" }), adult({ relationship: "SPOUSE" })], false, NOW)).toBe(
      "MARRIED_FILING_JOINTLY",
    );
    expect(defaultFilingStatus([adult(), adult()], false, NOW)).toBe("SINGLE");
  });

  it("a PARTNER household still reads as partnered while it defaults to single", async () => {
    const { isPartnered } = await import("../../common/household-members.js");
    const members = [adult({ relationship: "SELF" }), adult({ relationship: "PARTNER" })];
    expect(members.some(isPartnered)).toBe(true);
    expect(resolveTaxBasis(input({ members })).filingStatus).toBe("SINGLE");
  });

  it("a MARRIAGE the plan models means the adults are not married today → SINGLE", () => {
    expect(defaultFilingStatus([adult(), adult()], true, NOW)).toBe("SINGLE");
  });

  it("STATED WINS over the derivation, both ways", () => {
    const one = resolveTaxBasis(input({ members: [adult()], taxFilingStatus: "MARRIED_FILING_JOINTLY" }));
    expect(one).toMatchObject({ filingStatus: "MARRIED_FILING_JOINTLY", filing: "STATED" });
    const two = resolveTaxBasis(input({ taxFilingStatus: "SINGLE" }));
    expect(two).toMatchObject({ filingStatus: "SINGLE", filing: "STATED" });
  });

  it("a null status is DEFAULTED, never absent", () => {
    expect(resolveTaxBasis(input())).toMatchObject({ filingStatus: "SINGLE", filing: "DEFAULTED" });
    expect(resolveTaxBasis(input({ members: [adult({ relationship: "SELF" }), adult({ relationship: "SPOUSE" })] }))).toMatchObject({
      filingStatus: "MARRIED_FILING_JOINTLY",
      filing: "DEFAULTED",
    });
  });

  it("the IRS name QUALIFYING_SURVIVING_SPOUSE reads as the schema's QUALIFYING_WIDOW", () => {
    expect(resolveTaxBasis(input({ taxFilingStatus: "QUALIFYING_SURVIVING_SPOUSE" }))).toMatchObject({
      filingStatus: "QUALIFYING_WIDOW",
      filing: "STATED",
    });
  });
});

describe("state and city", () => {
  it("no state → NOT_INCLUDED; a supported state → STATED; a stated state with no rules → UNSUPPORTED", () => {
    expect(resolveTaxBasis(input()).state).toBe("NOT_INCLUDED");
    expect(resolveTaxBasis(input({ taxState: "nc" }))).toMatchObject({ stateCode: "NC", state: "STATED" });
    expect(resolveTaxBasis(input({ taxState: "OR" }))).toMatchObject({ stateCode: "OR", state: "UNSUPPORTED" });
  });

  it("a state NAME from a parsed return maps to its code; unknown text stays UNSUPPORTED", () => {
    expect(resolveTaxBasis(input({ taxState: "New York" }))).toMatchObject({ stateCode: "NY", state: "STATED" });
    expect(resolveTaxBasis(input({ taxState: " north  carolina " }))).toMatchObject({ stateCode: "NC", state: "STATED" });
    expect(resolveTaxBasis(input({ taxState: "Washington D.C." }))).toMatchObject({ stateCode: "DC", state: "UNSUPPORTED" });
    expect(resolveTaxBasis(input({ taxState: "Narnia" }))).toMatchObject({ stateCode: "NARNIA", state: "UNSUPPORTED" });
    // NYC pairs with a NAMED New York, too.
    expect(resolveTaxBasis(input({ taxState: "New York", taxCity: "NYC" }))).toMatchObject({ cityCode: "NYC", city: "STATED" });
  });

  it.each([
    ["NYC", "NYC"],
    ["nyc", "NYC"],
    ["New York City", "NYC"],
    ["new york", "NYC"],
    ["  New  York  City. ", "NYC"],
    ["Yonkers", null],
    ["", null],
  ])("normalizeCityCode(%j) → %j", (text, expected) => {
    expect(normalizeCityCode(text)).toBe(expected);
  });

  it("a recognised city beside ITS state is STATED and carried", () => {
    expect(resolveTaxBasis(input({ taxState: "NY", taxCity: "New York City" }))).toMatchObject({
      cityCode: "NYC",
      city: "STATED",
      unrecognizedCity: null,
    });
  });

  it("NYC with New Jersey, or with no state, is UNRECOGNIZED — no city tax, disclosed", () => {
    for (const taxState of ["NJ", null]) {
      expect(resolveTaxBasis(input({ taxState, taxCity: "NYC" }))).toMatchObject({
        cityCode: null,
        city: "UNRECOGNIZED",
        unrecognizedCity: "NYC",
      });
    }
  });

  it("unknown city text is UNRECOGNIZED; no city is NONE (not disclosed)", () => {
    expect(resolveTaxBasis(input({ taxState: "NY", taxCity: "Yonkers" })).city).toBe("UNRECOGNIZED");
    expect(resolveTaxBasis(input({ taxState: "NY", taxCity: "  " })).city).toBe("NONE");
  });
});

describe("the completeness predicate reads the basis", () => {
  it("a defaulted status is still MISSING; a stated one is present", () => {
    expect(taxFactPresent(resolveTaxBasis(input()), "tax_filing_status")).toBe(false);
    expect(taxFactPresent(resolveTaxBasis(input({ taxFilingStatus: "SINGLE" })), "tax_filing_status")).toBe(true);
  });
  it("a state is present when stated — supported or not", () => {
    expect(taxFactPresent(resolveTaxBasis(input()), "tax_state")).toBe(false);
    expect(taxFactPresent(resolveTaxBasis(input({ taxState: "OR" })), "tax_state")).toBe(true);
  });
});

describe("one predicate for the narrow withhold", () => {
  it("withholds exactly when the status is not stated", () => {
    expect(statusDependentFiguresWithheld({ filing: "DEFAULTED" })).toBe(true);
    expect(statusDependentFiguresWithheld({ filing: "STATED" })).toBe(false);
  });
});

describe("the completeness predicates read the basis's DISCLOSURE, not its codes", () => {
  // The projection's `tax_state` fact is present iff the basis does NOT say
  // NOT_INCLUDED. On every basis the resolver emits that coincides with "a state
  // code is set", so reverting the predicate to `stateCode !== ""` is EQUIVALENT
  // on real data — this pins the contract on the basis field the label reads.
  const fact = (id: "tax_state" | "tax_filing_status", taxConfig: Partial<TaxBasis>) =>
    DETERMINABLE_FACTS[id]({ taxConfig } as unknown as ProjectionInput);

  it("tax_state follows `state`, whatever `stateCode` carries", () => {
    expect(fact("tax_state", { stateCode: "NY", state: "NOT_INCLUDED" })).toBe(false);
    expect(fact("tax_state", { stateCode: null, state: "STATED" })).toBe(true);
    expect(fact("tax_state", { stateCode: "OR", state: "UNSUPPORTED" })).toBe(true);
  });

  it("tax_filing_status follows `filing`", () => {
    expect(fact("tax_filing_status", { filingStatus: "SINGLE", filing: "DEFAULTED" })).toBe(false);
    expect(fact("tax_filing_status", { filingStatus: "SINGLE", filing: "STATED" })).toBe(true);
  });
});
