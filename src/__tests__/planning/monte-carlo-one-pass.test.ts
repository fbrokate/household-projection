/**
 * G-pm-onepass — the poor-markets year costs no second simulation. The engine module is
 * wrapped so every `runProjection` call is counted: a Monte Carlo of N runs calls it exactly N
 * times, and the per-run depletion summary reads N runs. Red by revert: a second loop (or a
 * re-run per run) to find the depletion years → 2N calls.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../planning/projection-engine.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../planning/projection-engine.js")>();
  return { ...real, runProjection: vi.fn(real.runProjection) };
});

import { runProjection } from "../../planning/projection-engine.js";
import { monteCarloSeedForHousehold, runMonteCarloSimulation } from "../../planning/monte-carlo-engine.js";
import { HOUSEHOLD_INPUTS } from "./fixtures/sample-household-inputs.js";

describe("the worked example", () => {
  it("N runs → N engine calls, and the depletion summary reads those N", () => {
    const { householdId, input } = HOUSEHOLD_INPUTS["tight-budget"]!;
    const counted = vi.mocked(runProjection);
    counted.mockClear();
    const mc = runMonteCarloSimulation(input, {
      numSimulations: 50,
      projectionYears: input.projectionYears,
      seed: monteCarloSeedForHousehold(householdId),
      currentYear: 2026,
    });
    expect(counted).toHaveBeenCalledTimes(50);
    expect(mc.runsCompleted).toBe(50);
    expect(mc.depletion!.runs).toBe(50);
    expect(mc.depletion!.rank).toBe(5);
  });
});
