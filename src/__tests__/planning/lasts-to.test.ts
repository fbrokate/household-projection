/** How long it lasts — the typical age and the poor-markets age. */
import { describe, expect, it } from "vitest";
import { runDepletionOf, summarizeRunDepletions, type RunDepletion } from "../../planning/depletion.js";
import { lastsTo, lastsToMembersOf, lastsToPair, type LastsToArgs } from "../../planning/lasts-to.js";
import { runMonteCarloSimulation, monteCarloSeedForHousehold } from "../../planning/monte-carlo-engine.js";
import { HOUSEHOLD_INPUTS } from "./fixtures/sample-household-inputs.js";

const RIO_PEPE = [
  { memberId: "alex", birthYear: 1994 },
  { memberId: "sam", birthYear: 1992 },
];
const base: LastsToArgs = {
  licence: "OBSERVED",
  horizonBasis: "LIFE_EXPECTANCY",
  members: RIO_PEPE,
  typicalDepletionYear: null,
  lastYearSpendable: 1,
};
const runs = (spec: readonly [number | null, number][]): RunDepletion[] =>
  spec.flatMap(([year, n]) => Array.from({ length: n }, () => (year == null ? { kind: "never" as const } : { kind: "year" as const, year })));
const series = (values: readonly number[], from = 2076) => values.map((v, i) => ({ year: from + i, investmentAssets: v, cashAssets: 0 }));

describe("lastsTo.v1 — the typical age", () => {
  it("runs out in 2080 → lasts until Alex 85, Sam 87 (the last year paid in full)", () => {
    expect(lastsTo({ ...base, typicalDepletionYear: 2080 })).toEqual({
      kind: "until",
      depletionYear: 2080,
      lastFullYear: 2079,
      ages: [{ memberId: "alex", age: 85 }, { memberId: "sam", age: 87 }],
    });
  });
  it("money left at the horizon → past 95 (the planning age)", () => {
    expect(lastsTo({ ...base, typicalDepletionYear: null, lastYearSpendable: 64_536_422 })).toEqual({ kind: "past", horizonAge: 95 });
  });
  it("never anything → withheld, never *past 95*", () => {
    expect(lastsTo({ ...base, typicalDepletionYear: null, lastYearSpendable: 0 })).toEqual({ kind: "withheld", reason: "NEVER_ANYTHING" });
  });
  it("a recovery never governs — the first crossing (ix)", () => {
    expect(runDepletionOf(series([5, 4, 3, 0, 2, 9]))).toEqual({ kind: "year", year: 2079 });
  });
  it("STATED → withheld", () => {
    expect(lastsTo({ ...base, licence: "STATED", typicalDepletionYear: 2080 })).toEqual({ kind: "withheld", reason: "STATED_BASIS" });
  });
  it("Sam with no date of birth → only Alex's age", () => {
    const f = lastsTo({ ...base, members: [RIO_PEPE[0]!, { memberId: "sam", birthYear: null }], typicalDepletionYear: 2080 });
    expect(f).toMatchObject({ kind: "until", ages: [{ memberId: "alex", age: 85 }] });
  });
  it("vi: a floored, capped or age-unknown horizon → withheld", () => {
    for (const horizonBasis of ["PAST_LIFE_EXPECTANCY", "CAPPED", "NO_KNOWN_AGE"] as const) {
      expect(lastsTo({ ...base, horizonBasis })).toEqual({ kind: "withheld", reason: "HORIZON_NOT_AGE_DERIVED" });
    }
  });
});

describe("lastsToPoor.v1 — the worst 1 in 10 of the runs", () => {
  const pair = (mc: RunDepletion[], typicalDepletionYear: number | null = null) =>
    lastsToPair({ ...base, typicalDepletionYear, monteCarlo: summarizeRunDepletions(mc) });

  it("N 1,000 — 50 in 2075, 100 in 2080, 850 never → the 100th is 2080 → Alex 85", () => {
    const p = pair(runs([[2075, 50], [2080, 100], [null, 850]]));
    expect(p.poor).toMatchObject({ kind: "until", depletionYear: 2080, ages: [{ memberId: "alex", age: 85 }, { memberId: "sam", age: 87 }] });
    expect(p.method).toEqual({ runs: 1000, rank: 100 });
    expect(p.typical).toEqual({ kind: "past", horizonAge: 95 });
  });
  it("99 runs run out → the 100th is +∞ → past 95", () => {
    expect(pair(runs([[2080, 99], [null, 901]])).poor).toEqual({ kind: "past", horizonAge: 95 });
  });
  it("EXACTLY 100 runs in 2080 → the 100th is 2080 → 85 (an off-by-one prints past 95)", () => {
    const s = summarizeRunDepletions(runs([[2080, 100], [null, 900]]));
    expect(s).toEqual({ runs: 1000, rank: 100, poorMarketsYear: 2080, neverPositiveRuns: 0 });
    expect(pair(runs([[2080, 100], [null, 900]])).poor).toMatchObject({ kind: "until", ages: [{ memberId: "alex", age: 85 }, { memberId: "sam", age: 87 }] });
  });
  it("a run that recovers after 2080 counts at 2080 (ix)", () => {
    expect(runDepletionOf(series([5, 4, 3, 2, 0, 7, 7], 2076))).toEqual({ kind: "year", year: 2080 });
  });
  it("STATED → withheld (no runs exist on a STATED basis)", () => {
    const p = lastsToPair({ ...base, licence: "STATED", monteCarlo: { runs: 0, rank: 0, poorMarketsYear: null, neverPositiveRuns: 0 } });
    expect(p.poor).toEqual({ kind: "withheld", reason: "STATED_BASIS" });
    expect(p.method).toBeNull();
  });
  it("poor 88 > typical 85 (constructed) → BOTH withheld", () => {
    const p = lastsToPair({ ...base, typicalDepletionYear: 2080, monteCarlo: { runs: 1000, rank: 100, poorMarketsYear: 2083, neverPositiveRuns: 0 } });
    expect(p.typical).toEqual({ kind: "withheld", reason: "ORDER" });
    expect(p.poor).toEqual({ kind: "withheld", reason: "ORDER" });
  });
  it("a run that never had anything is never +∞ — the poor figure is withheld", () => {
    const mc: RunDepletion[] = [...runs([[null, 999]]), { kind: "neverPositive" }];
    expect(runDepletionOf(series([0, 0, 0]))).toEqual({ kind: "neverPositive" });
    expect(pair(mc).poor).toEqual({ kind: "withheld", reason: "NEVER_ANYTHING" });
  });
  it("Robin, b. 2 Nov 1981, is 44 at the 29 Sep 2026 pin — her age reads off 1981, never 1982", () => {
    const members = lastsToMembersOf([{ memberId: "robin", birthYear: 1981, currentAge: 44 } as never]);
    expect(lastsTo({ ...base, members, typicalDepletionYear: 2070 })).toMatchObject({ ages: [{ memberId: "robin", age: 88 }] });
  });
});

describe("the poor year is each run's spendable path, never the pointwise p10 net worth", () => {
  it("retired (frozen input): the runs run out while the p10 band never touches zero (the condo is in net worth)", () => {
    const { householdId, input } = HOUSEHOLD_INPUTS["retired"]!;
    const mc = runMonteCarloSimulation(input, {
      numSimulations: 200,
      projectionYears: input.projectionYears,
      seed: monteCarloSeedForHousehold(householdId),
      currentYear: 2026,
    });
    expect(mc.depletion!.runs).toBe(200);
    expect(mc.depletion!.rank).toBe(20);
    expect(mc.depletion!.poorMarketsYear).not.toBeNull();
    expect(mc.percentiles.p10.every((v) => v > 0)).toBe(true);
  });
});
