import { describe, expect, it } from "vitest";
import {
  MEDICARE_AGE,
  preMedicareAnnualInYear,
  preMedicareHealthLine,
  premiumBasisByAdult,
  premiumSharesOf,
  type PreMedicareCover,
} from "../../planning/pre-medicare-health.js";
import { runProjection, type ProjectionInput } from "../../planning/projection-engine.js";
import { HOUSEHOLD_INPUTS } from "./fixtures/sample-household-inputs.js";

describe("the share per adult and where it was seen", () => {
  it("dual-earner: by the paying account's owner — Alex $420 (Blue Cross), Sam $380 (UnitedHealth); $800 in all", () => {
    const shares = premiumSharesOf(["member-alex", "member-sam"], new Map([["member-alex", 420], ["member-sam", 380]]));
    expect(shares).toEqual([
      { memberId: "member-alex", monthly: 420, attribution: "OWNER" },
      { memberId: "member-sam", monthly: 380, attribution: "OWNER" },
    ]);
  });
  it("an account naming no adult splits equally ($800 → $400 / $400)", () => {
    expect(premiumSharesOf(["a", "b"], new Map([[null, 800]]))).toEqual([
      { memberId: "a", monthly: 400, attribution: "EQUAL" },
      { memberId: "b", monthly: 400, attribution: "EQUAL" },
    ]);
  });
  it("no premium → no shares (the engine's untouched path)", () => {
    expect(premiumSharesOf(["a", "b"], new Map())).toEqual([]);
  });
  it("basis per adult: OBSERVED_SPEND · PAYROLL_DEDUCTED · NONE_SEEN — never a $0 dressed as a figure", () => {
    const shares = premiumSharesOf(["a", "b", "c"], new Map([["a", 300]]));
    expect(premiumBasisByAdult(["a", "b", "c"], shares, new Set(["b"]))).toEqual({
      a: "OBSERVED_SPEND",
      b: "PAYROLL_DEDUCTED",
      c: "NONE_SEEN",
    });
  });
});

describe("the engine's read, by year", () => {
  const shares = [{ memberId: "a", monthly: 500, attribution: "OWNER" as const }];
  const at = (age: number | null, retired: boolean) => preMedicareAnnualInYear(shares, [{ memberId: "a", age, retired }]);

  it("a single adult stopped at 60 — carried at 60, 61, 62, 63, 64; nothing at 65", () => {
    expect([60, 61, 62, 63, 64].map((age) => at(age, true))).toEqual([6000, 6000, 6000, 6000, 6000]);
    expect(at(MEDICARE_AGE, true)).toBe(0);
    expect(at(80, true)).toBe(0);
  });
  it("still working, or no date of birth → nothing", () => {
    expect(at(60, false)).toBe(0);
    expect(at(null, true)).toBe(0);
  });
});

describe("the line for a surface: spans, sources, provenance", () => {
  const adults = [
    { memberId: "a", currentAge: 50, retirementAge: 60 },
    { memberId: "b", currentAge: 50, retirementAge: 64 },
  ];
  const shares = [
    { memberId: "a", monthly: 400, attribution: "EQUAL" as const },
    { memberId: "b", monthly: 400, attribution: "EQUAL" as const },
  ];

  it("both stop at 66 → no line", () => {
    const line = preMedicareHealthLine({
      currentYear: 2026,
      stepDownStartYear: 2042,
      adults: [
        { memberId: "a", currentAge: 50, retirementAge: 66 },
        { memberId: "b", currentAge: 50, retirementAge: 66 },
      ],
      shares,
    });
    expect(line.spans).toEqual([]);
  });

  it("PARTNER: A stops at 60, B works until A is 64 → B's plan 60–63, then today's share at 64; carried from the step-down (64)", () => {
    const line = preMedicareHealthLine({
      currentYear: 2026,
      stepDownStartYear: 2040, // B stops at 64 → 2040; A is 64 then too
      adults,
      shares,
      covers: { a: "PARTNER" },
    });
    const a = line.spans.find((s) => s.memberId === "a")!;
    expect(a.fromYear).toBe(2036); // A stops at 60
    expect(a.untilYear).toBe(2041); // A is 65 in 2041 (exclusive)
    expect(a.carriedFromYear).toBe(2040);
    expect(a.sourceByYear.map((y) => y.source)).toEqual(["PARTNER", "PARTNER", "PARTNER", "PARTNER", "PAID_TODAY"]);
    expect(a.monthlyToday).toBe(400); // the arithmetic is today's share throughout
  });

  it("no answer → DEFAULT (never SET); an answer → SET", () => {
    const none = preMedicareHealthLine({ currentYear: 2026, stepDownStartYear: 2040, adults, shares });
    expect(none.spans.map((s) => s.provenance)).toEqual(["DEFAULT", "DEFAULT"]);
    const answered = preMedicareHealthLine({ currentYear: 2026, stepDownStartYear: 2040, adults, shares, covers: { a: "WORK" } });
    expect(answered.spans.find((s) => s.memberId === "a")!.provenance).toBe("SET");
  });

  it("every cover answer carries today's share — MARKETPLACE prints no premium estimate", () => {
    for (const cover of ["WORK", "PARTNER", "MARKETPLACE", "PAID_TODAY"] as PreMedicareCover[]) {
      const line = preMedicareHealthLine({ currentYear: 2026, stepDownStartYear: 2040, adults, shares, covers: { a: cover, b: cover } });
      for (const s of line.spans) expect(s.monthlyToday, cover).toBe(400);
    }
  });
});

describe("in the engine — dual-earner's frozen shape, inflation and spending growth at 0, no stages", () => {
  const demo = HOUSEHOLD_INPUTS["dual-earner"]!.input;
  const flat: ProjectionInput = {
    ...demo,
    milestones: [],
    assumptions: { ...demo.assumptions, inflationRate: 0, spendingGrowthRate: 0 },
  };
  const withLine: ProjectionInput = {
    ...flat,
    preMedicareHealth: {
      shares: [
        { memberId: "member-alex", monthly: 420, attribution: "OWNER" },
        { memberId: "member-sam", monthly: 380, attribution: "OWNER" },
      ],
    },
  };
  const living = (input: ProjectionInput) =>
    new Map(runProjection(input, { currentYear: 2026 }).years.map((y) => [y.year, y.expensesByKind.living]));

  it("Alex's $420 at 100% in 2057–2058: +$420 × 12 × (1 − f) a year; Sam (65 in 2057) none; every other year unchanged", () => {
    const f = flat.assumptions.retirementSpendingPct;
    const a = living(flat);
    const b = living(withLine);
    // Sam (b. 1992) stops at 63 in 2055; Alex (b. 1994) in 2057 → the step-down starts 2057.
    expect(b.get(2057)! - a.get(2057)!).toBeCloseTo(420 * 12 * (1 - f), 6);
    expect(b.get(2058)! - a.get(2058)!).toBeCloseTo(420 * 12 * (1 - f), 6);
    for (const year of [2026, 2040, 2055, 2056, 2059, 2060, 2070, 2084]) {
      expect(b.get(year)! - a.get(year)!, `${year}`).toBe(0);
    }
  });

  it("a household with no premium has no field — the run is byte-identical", () => {
    expect(JSON.stringify(runProjection(flat, { currentYear: 2026 }).years)).toBe(
      JSON.stringify(runProjection({ ...flat, preMedicareHealth: undefined }, { currentYear: 2026 }).years),
    );
  });
});
