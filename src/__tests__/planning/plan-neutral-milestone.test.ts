import { describe, it, expect } from "vitest";
import { HOUSEHOLD_INPUTS } from "./fixtures/sample-household-inputs.js";
import {
  milestoneCarriesNoMoney,
  runProjection,
  type ProjectionInput,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import { monteCarloSeedForHousehold, runMonteCarloSimulation } from "../../planning/monte-carlo-engine.js";

const CURRENT_YEAR = 2026;

const reserve = (over: Partial<ProjectionMilestone> = {}): ProjectionMilestone => ({
  milestoneId: "reserve-milestone",
  name: "Emergency Fund",
  type: "CASH_RESERVE",
  triggerYear: 2026,
  triggerAge: null,
  anchor: "YEAR",
  memberId: null,
  costLines: [],
  ...over,
});

describe("a milestone the engine cannot see", () => {
  it("is exactly the rows with no cost line, and a SOCIAL_SECURITY row", () => {
    expect(milestoneCarriesNoMoney(reserve())).toBe(true);
    expect(milestoneCarriesNoMoney(reserve({ type: "SOCIAL_SECURITY", costLines: [{ kind: "MONTHLY_INCOME", label: "x", amount: 2000, share: null, startsAtYear: 2026, startsAtMonth: 1, runsForMonths: null }] }))).toBe(true);
    expect(milestoneCarriesNoMoney(reserve({ costLines: [{ kind: "ONE_OFF_COST", label: "x", amount: 1, share: null, startsAtYear: 2030, startsAtMonth: 1, runsForMonths: null }] }))).toBe(false);
  });

  for (const profile of ["dual-earner", "tight-budget", "underwater"] as const) {
    it(`${profile}: with and without a no-money row, every year and every Monte Carlo percentile path are identical`, () => {
      const { householdId, input } = HOUSEHOLD_INPUTS[profile]!;
      const withRow: ProjectionInput = { ...input, milestones: [...input.milestones, reserve()] };
      expect(runProjection(withRow, { currentYear: CURRENT_YEAR }).years).toEqual(
        runProjection(input, { currentYear: CURRENT_YEAR }).years,
      );
      const seed = monteCarloSeedForHousehold(householdId);
      const a = runMonteCarloSimulation(withRow, { numSimulations: 1000, projectionYears: input.projectionYears, seed });
      const b = runMonteCarloSimulation(input, { numSimulations: 1000, projectionYears: input.projectionYears, seed });
      expect(a.successRate).toBe(b.successRate);
      for (const k of ["p10", "p25", "p50", "p75", "p90"] as const) {
        expect(a.percentiles[k], `${profile} ${k}`).toEqual(b.percentiles[k]);
      }
    }, 120_000);
  }
});
