/** Teeth for the allocation path. */

import { describe, it, expect } from "vitest";
import {
  runProjection,
  type ProjectionInput,
} from "../../planning/projection-engine.js";
import {
  runMonteCarloSimulation,
  monteCarloSeedForHousehold,
} from "../../planning/monte-carlo-engine.js";
import { DEFAULT_STRATEGY_MIX, GLIDEPATH_TARGET_EQUITY, KEEP_WHAT_I_HOLD, allocationAtYear, buildAllocationPath, effectiveMix, isConstantPath, mixedAllocation, pathIndexForYear, resolveAllocationPath, resolveAllocationStrategy } from "../../planning/glidepath.js";
import {
  ALLOCATION_MIXES,
  mixEquityShare,
  nearestMix,
} from "../../planning/allocation-mixes.js";
// The frozen six-field fixture, converted to cost lines.
import { HOUSEHOLD_INPUTS } from "./fixtures/sample-household-inputs.js";

const SAMPLE_HOUSEHOLDS = HOUSEHOLD_INPUTS;

const CURRENT_YEAR = 2026;
const MC_SIMULATIONS = 1000;

/** The default a household that picked a strategy but no mix runs on. */
const DEFAULT_MIX_EQUITY = mixEquityShare(DEFAULT_STRATEGY_MIX);

function withGlide(profile: string): ProjectionInput {
  return {
    ...SAMPLE_HOUSEHOLDS[profile].input,
    allocationPlan: { strategy: "GLIDE", mix: DEFAULT_STRATEGY_MIX },
  };
}

function run(profile: string, input: ProjectionInput) {
  const det = runProjection(input, { currentYear: CURRENT_YEAR });
  const mc = runMonteCarloSimulation(input, {
    numSimulations: MC_SIMULATIONS,
    projectionYears: input.projectionYears,
    seed: monteCarloSeedForHousehold(SAMPLE_HOUSEHOLDS[profile].householdId),
  });
  return {
    endingNetWorth: det.summary.endingNetWorth,
    firstUnfundedYear: det.summary.firstUnfundedYear,
    successRate: mc.successRate,
    p10End: mc.percentiles.p10.at(-1) ?? null,
    p50End: mc.percentiles.p50.at(-1) ?? null,
    p90End: mc.percentiles.p90.at(-1) ?? null,
  };
}

// ── 1 · The direction, pinned to literals ──

describe("a chosen GLIDE — the measured direction holds", () => {
  /** Pinned to literals measured on the frozen fixture, not recomputed. */
  it("tight-budget — success FALLS, and by the measured amount", () => {
    const noSs = (i: ProjectionInput): ProjectionInput => ({
      ...i,
      members: i.members.map((m) => ({ ...m, ssBenefitMonthly: 0 })),
    });
    const off = run("tight-budget", noSs(SAMPLE_HOUSEHOLDS["tight-budget"].input));
    const on = run("tight-budget", noSs(withGlide("tight-budget")));

    expect(off.successRate).toBe(0.136);
    expect(on.successRate).toBe(0.055);
    expect(on.successRate!).toBeLessThan(off.successRate!);

    // It runs short EARLIER when glided (2063 → 2061) and ends no richer.
    expect(off.firstUnfundedYear).toBe(2063);
    expect(on.firstUnfundedYear).toBe(2062);
    expect(off.endingNetWorth).toBeCloseTo(1322616.16291, 4);

    expect(on.endingNetWorth).toBeCloseTo(1322616.16226, 4);
    expect(on.endingNetWorth!).toBeLessThan(off.endingNetWorth!);
  });

  it("dual-earner — the band narrows: the p90 collapses and the p10 rises", () => {
    const off = run("dual-earner", SAMPLE_HOUSEHOLDS["dual-earner"].input);
    const on = run("dual-earner", withGlide("dual-earner"));

    expect(off.p90End).toBeCloseTo(207567651.187, 3);
    expect(on.p90End).toBeCloseTo(108941263.504, 3);
    expect(on.p10End!).toBeGreaterThan(off.p10End!);
    expect(on.p90End!).toBeLessThan(off.p90End!);
    expect(on.successRate!).toBeGreaterThanOrEqual(off.successRate!);
  });

  it("a household that ASKS to glide UP is glided up", () => {
    const conservative = {
      equities: 0.3,
      fixedIncome: 0.6,
      realEstate: 0,
      cash: 0.1,
      other: 0,
    };
    const path = buildAllocationPath({
      allocation: conservative,
      strategy: "GLIDE",
      targetEquityShare: ALLOCATION_MIXES.GROWTH,
      yearsToRetirement: 20,
      projectionYears: 40,
    });
    expect(isConstantPath(path)).toBe(false);
    expect(allocationAtYear(path, 0)).toEqual(conservative);
    expect(allocationAtYear(path, 20).equities).toBeCloseTo(0.8, 12);
  });
});

// ── 2 · A strategy nobody chose moves nobody ──

describe("KEEP is a strict no-op, and so is a GLIDE with no runway", () => {
  it("KEEP returns the household's own mix, unchanged, at length 1", () => {
    for (const profile of Object.keys(SAMPLE_HOUSEHOLDS)) {
      const input = { ...SAMPLE_HOUSEHOLDS[profile].input, allocationPlan: KEEP_WHAT_I_HOLD };
      const path = resolveAllocationPath(input);
      expect(isConstantPath(path), profile).toBe(true);
      expect(path[0], profile).toEqual(input.snapshot.assetAllocation);
    }
  });

  it("KEEP ignores a target it is handed — the branch, asserted on its own", () => {
    const allocation = {
      equities: 0.81,
      fixedIncome: 0.13,
      realEstate: 0,
      cash: 0.06,
      other: 0,
    };
    const path = buildAllocationPath({
      allocation,
      strategy: "KEEP",
      // A stale stored mix, of the kind a household leaves behind when it moves back to KEEP.
      // It must change nothing.
      targetEquityShare: ALLOCATION_MIXES.GROWTH,
      yearsToRetirement: 25,
      projectionYears: 40,
    });
    expect(isConstantPath(path)).toBe(true);
    expect(path[0]).toEqual(allocation);
  });

  it("retired is an EXACT no-op even with GLIDE stored — there is no runway", () => {
    // She is 14 years PAST her retirement age.
    const profile = "retired";
    expect(run(profile, withGlide(profile))).toEqual(run(profile, SAMPLE_HOUSEHOLDS[profile].input));
    expect(isConstantPath(resolveAllocationPath(withGlide(profile)))).toBe(true);
  });

  it("and the gate says WHICH refusal it is", () => {
    const input = SAMPLE_HOUSEHOLDS["retired"].input;
    const resolved = resolveAllocationStrategy({
      strategy: "GLIDE",
      allocationBasis: input.snapshot.assetAllocationBasis,
      currentAge: input.members[0].currentAge,
      retirementAge: input.members[0].retirementAge,
    });
    expect(resolved.effective).toBe("KEEP");
    expect(resolved.reason).toBe("GLIDE_NEEDS_A_RUNWAY");
  });
});

// ── 4 · The path itself ──

describe("the path", () => {
  const allocation = {
    equities: 0.8,
    fixedIncome: 0.15,
    realEstate: 0,
    cash: 0.05,
    other: 0,
  };
  const glide = (over: Partial<Parameters<typeof buildAllocationPath>[0]> = {}) =>
    buildAllocationPath({
      allocation,
      strategy: "GLIDE",
      targetEquityShare: 0.5,
      yearsToRetirement: 10,
      projectionYears: 40,
      ...over,
    });

  it("starts at TODAY'S mix and lands exactly on the target at retirement", () => {
    const path = glide();
    // Year 0 is this year, and this year the household holds what it holds.
    expect(allocationAtYear(path, 0)).toEqual(allocation);
    expect(allocationAtYear(path, 10).equities).toBeCloseTo(0.5, 12);
    // Linear: halfway there at the halfway point.
    expect(allocationAtYear(path, 5).equities).toBeCloseTo(0.65, 12);
  });

  it("HOLDS the target after retirement — there is no post-retirement leg", () => {
    const path = glide();
    expect(allocationAtYear(path, 25).equities).toBeCloseTo(0.5, 12);
    expect(allocationAtYear(path, 39)).toEqual(allocationAtYear(path, 10));
  });

  it("the equity leg is UNCHANGED from the earlier version — only where the freed weight lands moved", () => {
    const path = glide();
    for (let i = 0; i <= 10; i++) {
      const legF = 0.8 + (0.5 - 0.8) * Math.min(1, i / 10);
      expect(allocationAtYear(path, i).equities, `year ${i}`).toBeCloseTo(legF, 12);
    }
  });

  it("moves equity into bonds AND cash, in the proportion the household holds them", () => {
    const at10 = allocationAtYear(glide(), 10);
    // 0.30 of equity freed, split 0.15 : 0.05 → three quarters bonds.
    expect(at10.fixedIncome).toBeCloseTo(0.15 + 0.3 * 0.75, 12);
    expect(at10.cash).toBeCloseTo(0.05 + 0.3 * 0.25, 12);
    expect(at10.realEstate).toBe(allocation.realEstate);
    expect(at10.other).toBe(allocation.other);
    // The total is preserved exactly — a shift between buckets, never a renormalisation.
    // `expandAllocation` has the same rule.
    const total = (a: typeof at10) =>
      a.equities + a.fixedIncome + a.realEstate + a.cash + a.other;
    expect(total(at10)).toBeCloseTo(total(allocation), 12);
  });

  it("a household holding neither bonds nor cash takes it all in bonds", () => {
    // "Split zero pro rata" has no answer, and a silent NaN would propagate through every
    // subsequent year.
    const allEquity = {
      equities: 1,
      fixedIncome: 0,
      realEstate: 0,
      cash: 0,
      other: 0,
    };
    const moved = mixedAllocation(allEquity, 0.6);
    expect(moved.equities).toBeCloseTo(0.6, 12);
    expect(moved.fixedIncome).toBeCloseTo(0.4, 12);
    expect(moved.cash).toBe(0);
    expect(Number.isFinite(moved.fixedIncome)).toBe(true);
  });

  it("HOLD is constant at the mix from year 0 — no interpolation at all", () => {
    const path = buildAllocationPath({
      allocation,
      strategy: "HOLD",
      targetEquityShare: 0.4,
      yearsToRetirement: 10,
      projectionYears: 40,
    });
    expect(isConstantPath(path)).toBe(true);
    expect(path[0].equities).toBeCloseTo(0.4, 12);

    expect(allocationAtYear(path, 0).equities).not.toBeCloseTo(0.8, 6);
  });

  it("is constant — AND unchanged — with no runway, no age, or KEEP", () => {
    const cases: {
      yearsToRetirement: number | null;
      strategy: "KEEP" | "GLIDE";
      targetEquityShare: number | null;
    }[] = [
      { yearsToRetirement: 10, strategy: "KEEP", targetEquityShare: 0.5 },
      { yearsToRetirement: null, strategy: "GLIDE", targetEquityShare: 0.5 },
      // 0 and a NEGATIVE runway are the already-retired cases; 0 would divide by zero and give
      // NaN equity.
      { yearsToRetirement: 0, strategy: "GLIDE", targetEquityShare: 0.5 },
      { yearsToRetirement: -14, strategy: "GLIDE", targetEquityShare: 0.5 },
      // A strategy that needs a mix and was handed none asserts nothing.
      { yearsToRetirement: 10, strategy: "GLIDE", targetEquityShare: null },
    ];
    for (const c of cases) {
      const path = buildAllocationPath({
        allocation,
        strategy: c.strategy,
        targetEquityShare: c.targetEquityShare,
        yearsToRetirement: c.yearsToRetirement,
        projectionYears: 40,
      });
      const label = JSON.stringify(c);
      expect(isConstantPath(path), label).toBe(true);
      expect(path[0], label).toEqual(allocation);
      expect(Number.isFinite(path[0].equities), `${label} — NaN equity`).toBe(true);
    }
  });

  it("never runs longer than the projection", () => {
    expect(glide({ yearsToRetirement: 40, projectionYears: 5 })).toHaveLength(5);
  });

  it("pathIndexForYear clamps rather than returning undefined", () => {
    expect(pathIndexForYear(1, 0)).toBe(0);
    expect(pathIndexForYear(1, 58)).toBe(0);
    expect(pathIndexForYear(11, 5)).toBe(5);
    expect(pathIndexForYear(11, 200)).toBe(10);
    expect(pathIndexForYear(11, -3)).toBe(0);
    // An empty path is a producer defect and must be loud, not `undefined`.
    expect(() => pathIndexForYear(0, 0)).toThrow(/never empty/);
  });

  it("pins the published convention to its stated source", () => {
    expect(GLIDEPATH_TARGET_EQUITY).toBe(0.5);
    expect(DEFAULT_STRATEGY_MIX).toBe(nearestMix(GLIDEPATH_TARGET_EQUITY));
    expect(DEFAULT_MIX_EQUITY).toBe(ALLOCATION_MIXES[DEFAULT_STRATEGY_MIX]);
  });

  it("a strategy that needs a mix and has none resolves to the STATED default", () => {
    // NOT to KEEP. Falling back to KEEP would make a strategy the household DID choose
    // silently do nothing — `retirementSpendingPct`'s failure with a new spelling.
    expect(effectiveMix({ strategy: "GLIDE", mix: null })).toBe(DEFAULT_STRATEGY_MIX);
    expect(effectiveMix({ strategy: "HOLD", mix: null })).toBe(DEFAULT_STRATEGY_MIX);
    expect(effectiveMix({ strategy: "HOLD", mix: "GROWTH" })).toBe("GROWTH");
    // KEEP points at no named mix at all — it points at their own holdings.
    expect(effectiveMix({ strategy: "KEEP", mix: null })).toBeNull();
    expect(effectiveMix({ strategy: "KEEP", mix: "GROWTH" })).toBeNull();
  });
});

// ── 5 · The provenance gate and the disclosure ──

describe("the provenance gate", () => {
  const base = {
    allocation: { equities: 0.8, fixedIncome: 0.15, realEstate: 0, cash: 0.05, other: 0 },
    currentAge: 40,
    retirementAge: 65,
  };

  it("honours a GLIDE for an accumulator whose mix we DERIVED", () => {
    expect(
      resolveAllocationStrategy({ ...base, strategy: "GLIDE", allocationBasis: "HOLDINGS" }),
    ).toEqual({
      effective: "GLIDE",
      chosen: "GLIDE",
      reason: "HONOURED",
      yearsToRetirement: 25,
    });
  });

  it("refuses a GLIDE on an allocation we invented — the earlier version failure mode", () => {
    // `underwater` and `thin` own nothing investable and run on the 60/40 stand-in. Gliding
    // FROM a portfolio a household does not own draws a curve out of a mix nobody ever told
    // us.
    const r = resolveAllocationStrategy({
      ...base,
      strategy: "GLIDE",
      allocationBasis: "ASSUMED",
    });
    expect(r.effective).toBe("KEEP");
    expect(r.reason).toBe("GLIDE_NEEDS_DERIVED_ALLOCATION");
  });

  it("HOLD is NOT gated on provenance — it never reads the starting point", () => {
    // A household that says "hold balanced" is telling us something true about itself even
    // where we do not know what it holds today. Refusing that would be refusing an answer
    // because we lack a question.
    const r = resolveAllocationStrategy({
      ...base,
      strategy: "HOLD",
      allocationBasis: "ASSUMED",
    });
    expect(r.effective).toBe("HOLD");
    expect(r.reason).toBe("HONOURED");
  });

  it("refuses a GLIDE without an age to glide from", () => {
    const r = resolveAllocationStrategy({
      ...base,
      currentAge: null,
      strategy: "GLIDE",
      allocationBasis: "HOLDINGS",
    });
    expect(r.reason).toBe("GLIDE_NEEDS_A_RUNWAY");
  });

  it("the ENGINE would glide an invented mix — which is why the BUILDER refuses to ask", () => {
    const input = SAMPLE_HOUSEHOLDS["underwater"].input;
    expect(input.snapshot.assetAllocationBasis).toBe("ASSUMED");
    const forced: ProjectionInput = {
      ...input,
      allocationPlan: { strategy: "GLIDE", mix: DEFAULT_STRATEGY_MIX },
    };
    expect(isConstantPath(resolveAllocationPath(forced))).toBe(false);
    const off = runProjection(input, { currentYear: CURRENT_YEAR });
    const glided = runProjection(forced, { currentYear: CURRENT_YEAR });
    expect(glided.summary.netWorthAtRetirement).not.toBe(
      off.summary.netWorthAtRetirement,
    );
  });

  it("neither household without holdings can be glided", () => {
    for (const profile of ["underwater", "thin"]) {
      const input = SAMPLE_HOUSEHOLDS[profile].input;
      expect(input.snapshot.assetAllocationBasis).toBe("ASSUMED");
      const r = resolveAllocationStrategy({
        strategy: "GLIDE",
        allocationBasis: input.snapshot.assetAllocationBasis,
        currentAge: input.members[0]?.currentAge ?? null,
        retirementAge: input.members[0]?.retirementAge ?? null,
      });
      expect(r.effective, profile).toBe("KEEP");
      expect(r.reason, profile).toBe("GLIDE_NEEDS_DERIVED_ALLOCATION");
    }
  });
});
