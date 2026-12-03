/** The roth gate. Calls the production allocator and worksheet. */
import { describe, expect, it } from "vitest";
import { allocateRothContribution, rothIraLimitAfterPhaseOut } from "../../planning/roth-contributions.js";
import { rothIraPhaseOut } from "../../tax/tax-data.js";
import { putAwayOf, putAwayTolerance } from "../../planning/put-away.js";

const JOINT_2026 = rothIraPhaseOut("MARRIED_FILING_JOINTLY", 2026);
const SINGLE_2026 = rothIraPhaseOut("SINGLE", 2026);
const sam = { memberId: "sam", age: 34, w2Wages: 129600, grossW2Wages: 129600 };
const alex = { memberId: "alex", age: 32, w2Wages: 156000, grossW2Wages: 156000 };
const IRA = [{ ownerId: "sam", planKind: "IRA" as const, balance: 51469.72 }];

describe("the table, read from Notice 2025-67", () => {
  it("2026 MFJ 242,000–252,000 · single 153,000–168,000 · MFS 0–10,000", () => {
    expect(JOINT_2026).toEqual({ lower: 242000, upper: 252000 });
    expect(SINGLE_2026).toEqual({ lower: 153000, upper: 168000 });
    expect(rothIraPhaseOut("MARRIED_FILING_SEPARATELY", 2026)).toEqual({ lower: 0, upper: 10000 });
    expect(rothIraPhaseOut("MARRIED_FILING_JOINTLY", 2025)).toEqual({ lower: 236000, upper: 246000 });
  });
  it("beyond 2026 the lower bound indexes to the nearest $1,000; the width is statutory", () => {
    const r = rothIraPhaseOut("MARRIED_FILING_JOINTLY", 2027, 0.025);
    expect(r.lower % 1000).toBe(0);
    expect(r.upper - r.lower).toBe(10000);
    expect(r.lower).toBe(248000);
  });
});

describe("the Pub. 590-A worksheet", () => {
  it("above the range → $0 (dual-earner's engine AGI 265,228)", () => {
    expect(rothIraLimitAfterPhaseOut(7500, 265228, JOINT_2026)).toBe(0);
  });
  it("inside the range → the reduced limit, rounded up to $10 (MAGI 245,000 → 5,250)", () => {
    expect(rothIraLimitAfterPhaseOut(7500, 245000, JOINT_2026)).toBe(5250);
    expect(rothIraLimitAfterPhaseOut(7500, 246333, JOINT_2026)).toBe(4260); // 4,250.25 → 4,260
  });
  it("a single filer inside the single range (MAGI 160,500 → 3,750)", () => {
    expect(rothIraLimitAfterPhaseOut(7500, 160500, SINGLE_2026)).toBe(3750);
  });
  it("the $200 floor (MAGI 251,990 → 7.50 → $200)", () => {
    expect(rothIraLimitAfterPhaseOut(7500, 251990, JOINT_2026)).toBe(200);
  });
  it("catch-up at 50 — 8,600 at MAGI 247,000 → $4,300", () => {
    expect(rothIraLimitAfterPhaseOut(8600, 247000, JOINT_2026)).toBe(4300);
  });
});

describe("allocateRothContribution", () => {
  const args = { year: 2026, inflationRate: 0.03, filingStatus: "MARRIED_FILING_JOINTLY", holdings: IRA, earners: [alex, sam] };
  it("dual-earner above the range → Sam's Roth takes $0; the share overflows to taxable", () => {
    expect(allocateRothContribution({ ...args, requested: 14325.25, magi: 265228 })).toEqual({ landedExempt: 0, overflowToTaxable: 14325.25 });
  });
  it("below the range the §219 limit caps it — never $14,325", () => {
    expect(allocateRothContribution({ ...args, requested: 14325.25, magi: 200000 }).landedExempt).toBe(7500);
  });
  it("the IRA limit is shared with a traditional IRA contribution this year", () => {
    expect(
      allocateRothContribution({ ...args, requested: 14325.25, magi: 200000, usedByEarner: [{ plan: 0, ira: 0 }, { plan: 0, ira: 3000 }] }).landedExempt,
    ).toBe(4500);
  });
  it("the earned-income limit (§219(b)(1)(B)): $3,000 of wages → a $3,000 Roth, never $7,500", () => {
    // A single filer far below the phase-out: only the compensation binds.
    const low = { memberId: "low", age: 30, w2Wages: 3000, grossW2Wages: 3000 };
    expect(
      allocateRothContribution({ ...args, filingStatus: "SINGLE", earners: [low], requested: 7500, magi: 3000 }),
    ).toEqual({ landedExempt: 3000, overflowToTaxable: 4500 });
    // A joint return whose ONLY compensation is $3,000 (§219(c)): the two IRAs together ≤
    // $3,000.
    const home = { memberId: "sam", age: 34, w2Wages: 0, grossW2Wages: 0 };
    expect(allocateRothContribution({ ...args, earners: [low, home], requested: 15000, magi: 3000 }).landedExempt).toBe(3000);
  });
  it("compensation: a spouse with no wages may contribute on a joint return (§219(c)), not on a single one", () => {
    const home = { memberId: "sam", age: 34, w2Wages: 0, grossW2Wages: 0 };
    expect(allocateRothContribution({ ...args, earners: [alex, home], requested: 7500, magi: 150000 }).landedExempt).toBe(7500);
    expect(allocateRothContribution({ ...args, filingStatus: "SINGLE", earners: [home], requested: 7500, magi: 50000 }).landedExempt).toBe(0);
  });
});

describe("putAwayOf", () => {
  it("plan 24,500 ÷ 12 = 2,041.67 vs observed 1,000 → disagree → the ask", () => {
    const pa = putAwayOf({ planYearOne: { taxDeferred: 24500, taxExempt: 0 }, observedMonthly: { employee: 1000, employer: null } });
    expect(pa.scope).toBe("EMPLOYEE_ONLY");
    expect(pa.plan?.monthly).toBe(2041.67);
    expect(pa.observed?.monthly).toBe(1000);
    expect(pa.agree).toBe(false);
    expect(pa.tolerance).toBeCloseTo(102.08, 2);
  });
  it("the plan's figure is the engine's, never the paystub's", () => {
    const pa = putAwayOf({ planYearOne: { taxDeferred: 24500, taxExempt: 0 }, observedMonthly: { employee: 1000, employer: 360 } });
    expect(pa.plan?.monthly).not.toBe(pa.observed?.monthly);
    expect(pa.plan?.basis).toBe("PLAN_YEAR_ONE");
  });
  it("with match IN (the scope of record) observed is $1,360 = {1,000, 360}", () => {
    const pa = putAwayOf({ planYearOne: null, observedMonthly: { employee: 1000, employer: 360 }, scope: "WITH_MATCH" });
    expect(pa.observed?.monthly).toBe(1360);
    expect(pa.agree).toBeNull();
  });
  it("(interim): the match never counts on one side — observed is Alex's own $1,000, not $1,360", () => {
    // The paystub carries the employer's $360; the plan carries no match stream.
    const pa = putAwayOf({ planYearOne: { taxDeferred: 24500, taxExempt: 0 }, observedMonthly: { employee: 1000, employer: 360 } });
    expect(pa.scope).toBe("EMPLOYEE_ONLY");
    expect(pa.observed?.monthly).toBe(1000);
    expect(pa.plan?.monthly).toBe(2041.67);
    expect(pa.agree).toBe(false);
  });
  it("with the match IN, a plan that carries no employer half is never compared (two scopes)", () => {
    const pa = putAwayOf({
      planYearOne: { taxDeferred: 24500, taxExempt: 0 },
      observedMonthly: { employee: 1000, employer: 360 },
      scope: "WITH_MATCH",
    });
    expect(pa.plan?.employer).toBeNull();
    expect(pa.observed?.monthly).toBe(1360);
    expect(pa.agree).toBeNull();
  });
  it("tolerance is max($50, 5% of the plan)", () => {
    expect(putAwayTolerance(500)).toBe(50);
    expect(putAwayTolerance(4000)).toBe(200);
  });
});

describe("the Roth phase-out reads each filer's own MAGI on more than one return", () => {
  const a = { memberId: "a", age: 36, w2Wages: 140_000, grossW2Wages: 140_000 };
  const b = { memberId: "b", age: 35, w2Wages: 40_000, grossW2Wages: 40_000 };
  const holdings = [
    { ownerId: "a", planKind: "IRA" as const, balance: 10_000 },
    { ownerId: "b", planKind: "IRA" as const, balance: 10_000 },
  ];
  const run = (magiByMember: ReadonlyMap<string, number> | null) =>
    allocateRothContribution({
      requested: 15_000,
      holdings,
      earners: [a, b],
      year: 2026,
      inflationRate: 0,
      filingStatus: "SINGLE",
      magi: 180_000,
      magiByMember,
    });
  it("per filer: 140,000 and 40,000 → both land in full (15,000)", () => {
    expect(run(new Map([["a", 140_000], ["b", 40_000]])).landedExempt).toBe(15_000);
  });
  it("one return (no per-filer MAGI): the household's 180,000 is above the range → nothing lands", () => {
    expect(run(null).landedExempt).toBe(0);
  });
});
