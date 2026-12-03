import { describe, expect, it } from "vitest";
import { plannedChildDueMonth, qualifyingChildrenOfYear, withPlannedChildren } from "../../tax/dependent-age.js";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const babyParams = (when: string) => ({ kind: "CHILD_BIRTH", when, leaveWeeks: 0, leavePayShare: 1, leaveMemberId: null });
const baby = (when: string | null) => ({
  type: "CHILD_BIRTH",
  dueMonth: plannedChildDueMonth("CHILD_BIRTH", when == null ? null : babyParams(when)),
});
const MIA = { dateOfBirth: utc("2027-04-18"), relationship: "CHILD" };

/** The 2027 federal child credit for the merged set, MFJ, wages $150,000 (no phase-out). */
const credit2027 = (deps: ReturnType<typeof withPlannedChildren>) =>
  computeAnnualTax(
    {
      ...emptyTaxableIncome(),
      w2Wages: 150_000,
      earners: [{ w2Wages: 150_000, selfEmploymentIncome: 0 }],
      dependents: { ...qualifyingChildrenOfYear(deps, 2027, 2026) },
    },
    "MARRIED_FILING_JOINTLY",
    null,
    2027,
  ).credits.childTaxCredit;

describe("the committed Baby, through the one function", () => {
  it("a Baby due April 2027 and no typed child → nothing in 2026, one child from 2027 ($2,300)", () => {
    const deps = withPlannedChildren([], [baby("2027-04")]);
    expect(qualifyingChildrenOfYear(deps, 2026, 2026)).toEqual({ childrenUnder17: 0, childrenAge17Plus: 0 });
    expect(qualifyingChildrenOfYear(deps, 2027, 2026)).toEqual({ childrenUnder17: 1, childrenAge17Plus: 0 });
    expect(credit2027(deps)).toBe(2_300);
  });

  it("Mia (born 2027-04-18) + the committed Baby due April 2027 → ONE child, $2,300", () => {
    const deps = withPlannedChildren([MIA], [baby("2027-04")]);
    expect(deps).toEqual([MIA]);
    expect(credit2027(deps)).toBe(2_300);
  });

  it("the same child across the year end: due December 2026, typed born January 2027 → one child", () => {
    const typed = { dateOfBirth: utc("2027-01-09"), relationship: "CHILD" };
    expect(withPlannedChildren([typed], [baby("2026-12")])).toEqual([typed]);
  });

  it("EXACTLY six months either side is the same child", () => {
    // Mia's month is April 2027: October 2026 and October 2027 are six months away.
    expect(withPlannedChildren([MIA], [baby("2026-10")])).toEqual([MIA]);
    expect(withPlannedChildren([MIA], [baby("2027-10")])).toEqual([MIA]);
    expect(withPlannedChildren([MIA], [baby("2027-11")])).toHaveLength(2);
  });

  it("seven months apart is two children; a typed child stands for one goal only", () => {
    expect(withPlannedChildren([MIA], [baby("2026-09")])).toHaveLength(2);
    expect(withPlannedChildren([MIA], [baby("2027-04"), baby("2027-05")])).toHaveLength(2);
  });

  it("an undated Baby (no `when`), another goal type, or a non-CHILD dependent counts nothing new", () => {
    expect(withPlannedChildren([], [baby(null)])).toEqual([]);
    expect(plannedChildDueMonth("HOME_PURCHASE", babyParams("2027-04"))).toBeNull();
    expect(withPlannedChildren([], [{ type: "HOME_PURCHASE", dueMonth: "2027-04" }])).toEqual([]);
    const sibling = { dateOfBirth: utc("2027-04-01"), relationship: "SIBLING" };
    expect(withPlannedChildren([sibling], [baby("2027-04")])).toHaveLength(2);
  });
});
