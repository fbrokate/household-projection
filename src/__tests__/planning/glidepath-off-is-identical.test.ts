import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { runProjection, type ProjectionInput } from "../../planning/projection-engine.js";
import {
  runMonteCarloSimulation,
  monteCarloSeedForHousehold,
} from "../../planning/monte-carlo-engine.js";
import {
  resolveAllocationPath,
  isConstantPath,
  DEFAULT_STRATEGY_MIX,
  KEEP_WHAT_I_HOLD,
  type AllocationPlan,
} from "../../planning/glidepath.js";
import { mixEquityShare } from "../../planning/allocation-mixes.js";
import {
  resolveStoredAssumptions,
  type StoredAssumptionColumns,
} from "../../planning/assumption-resolution.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";
// The frozen six-field fixture, converted to cost lines.
import { HOUSEHOLD_INPUTS } from "./fixtures/sample-household-inputs.js";

const SAMPLE_HOUSEHOLDS = HOUSEHOLD_INPUTS;

/** Year 0 is pinned so no expectation is a function of the wall clock. */
const CURRENT_YEAR = 2026;

const MC_SIMULATIONS = 1000;

/**
 * HOW EXACT "IDENTICAL" Can honestly be, and why it is not 17 digits.
 *
 * This started at `toPrecision(17)` — full double precision — and passed on macOS/arm64 and
 * FAILED on CI's Linux/x64 with differences like `444077.31094586465` against
 * `444077.31094586477`: one unit in the last place.
 */
const SIGNIFICANT_DIGITS = 12;

function round(x: number): number {
  return Number(x.toPrecision(SIGNIFICANT_DIGITS));
}

/** `null` passes through — an absent answer is not a rounded one. */
function r(x: number | null): number | null {
  return x == null ? null : round(x);
}

function digest(xs: readonly number[]): string {
  return createHash("sha256")
    .update(
      xs.map((x) => (Number.isFinite(x) ? x.toPrecision(SIGNIFICANT_DIGITS) : String(x))).join("|"),
    )
    .digest("hex")
    .slice(0, 16);
}

const BASELINE = {
  "dual-earner": {
    endingNetWorth: 113125986.736,
    netWorthAtRetirement: 23513043.9045,
    peakNetWorth: 113125986.736,
    firstUnfundedYear: null,
    runwayYears: null,
    netWorthDigest: "4b11c149a8d4b180",
    successRate: 1,
    p10End: 42454176.8965,
    p50End: 87002017.0893,
    p90End: 207567651.187,
    p10Digest: "8961e86c28b0a24a",
    p90Digest: "8ca4a9eb2ec0c157",
  },
  "tight-budget": {
    endingNetWorth: 5002747.92988,
    netWorthAtRetirement: 2120575.25124,
    peakNetWorth: 5002747.92988,
    firstUnfundedYear: null,
    runwayYears: null,
    netWorthDigest: "8aefed0c2bb75360",
    successRate: 0.998,
    p10End: 2226757.00942,
    p50End: 3967125.30301,
    p90End: 8667144.63017,
    p10Digest: "e93ea63047446ab0",
    p90Digest: "0d52df9d206a98c5",
  },
  "retired": {
    endingNetWorth: 540063.144796,
    netWorthAtRetirement: null,
    peakNetWorth: 540063.144796,
    firstUnfundedYear: 2029,
    runwayYears: 3,
    netWorthDigest: "30878c09544622af",
    successRate: 0,
    p10End: 540063.144796,
    p50End: 540063.144796,
    p90End: 540063.144796,
    p10Digest: "6868105298498558",
    p90Digest: "009cc4ae9885fbf1",
  },
  "underwater": {
    endingNetWorth: 1706266.9663,
    netWorthAtRetirement: 1100094.93918,
    peakNetWorth: 1706266.9663,
    firstUnfundedYear: 2026,
    runwayYears: 0,
    netWorthDigest: "2c887b5e42ce31ad",
    successRate: 0,
    p10End: 452023.015282,
    p50End: 1339574.475,
    p90End: 3382607.54003,
    p10Digest: "377c7fcf9bd07b23",
    p90Digest: "3579600055f0d447",
  },
  "thin": {
    // CANNOT_PROJECT. The engine draws nothing and the simulator reports `successRate: null` —
    // the empty-series digest is the sha256 of "".
    endingNetWorth: null,
    netWorthAtRetirement: null,
    peakNetWorth: null,
    firstUnfundedYear: null,
    runwayYears: null,
    netWorthDigest: "e3b0c44298fc1c14",
    successRate: null,
    p10End: null,
    p50End: null,
    p90End: null,
    p10Digest: "e3b0c44298fc1c14",
    p90Digest: "e3b0c44298fc1c14",
  },
} as const;

function measure(profile: string, override?: ProjectionInput) {
  const { householdId } = SAMPLE_HOUSEHOLDS[profile];
  const input = override ?? SAMPLE_HOUSEHOLDS[profile].input;
  const det = runProjection(input, { currentYear: CURRENT_YEAR });
  const mc = runMonteCarloSimulation(input, {
    numSimulations: MC_SIMULATIONS,
    projectionYears: input.projectionYears,
    seed: monteCarloSeedForHousehold(householdId),
  });
  return {
    endingNetWorth: r(det.summary.endingNetWorth),
    netWorthAtRetirement: r(det.summary.netWorthAtRetirement),
    peakNetWorth: r(det.summary.peakNetWorth),
    firstUnfundedYear: det.summary.firstUnfundedYear,
    runwayYears: det.summary.runwayYears,
    netWorthDigest: digest(det.years.map((y) => y.netWorth)),
    successRate: mc.successRate,
    p10End: r(mc.percentiles.p10.at(-1) ?? null),
    p50End: r(mc.percentiles.p50.at(-1) ?? null),
    p90End: r(mc.percentiles.p90.at(-1) ?? null),
    p10Digest: digest(mc.percentiles.p10),
    p90Digest: digest(mc.percentiles.p90),
  };
}

describe("KEEP reproduces the pinned curve exactly", () => {
  it("has all five households on file", () => {
    // Control: an empty or short fixture would make every case below vacuous.
    expect(Object.keys(SAMPLE_HOUSEHOLDS).sort()).toEqual(Object.keys(BASELINE).sort());
    expect(Object.keys(SAMPLE_HOUSEHOLDS)).toHaveLength(5);
  });

  for (const profile of Object.keys(BASELINE) as (keyof typeof BASELINE)[]) {
    it(`${profile} — every number is byte-identical`, () => {
      expect(SAMPLE_HOUSEHOLDS[profile].input.allocationPlan ?? KEEP_WHAT_I_HOLD).toEqual(KEEP_WHAT_I_HOLD);
      expect(measure(profile)).toEqual(BASELINE[profile]);
    });
  }

  it("the path collapses to ONE entry for every household — the reason nothing moved", () => {
    // This is the mechanism, asserted separately from the outcome.
    for (const profile of Object.keys(SAMPLE_HOUSEHOLDS)) {
      const path = resolveAllocationPath(SAMPLE_HOUSEHOLDS[profile].input);
      expect(isConstantPath(path), `${profile} should be on a constant path`).toBe(true);
      expect(path[0]).toEqual(SAMPLE_HOUSEHOLDS[profile].input.snapshot.assetAllocation);
    }
  });
});

// ── ⭐ THE WIRING — what "off" MEANS, resolved from a stored row ──

/**
 * The block above cannot see a change to what "KEEP" Means, which is why This one exists. The
 * fixture is FROZEN, so that block pins what the ENGINE does when it is handed KEEP. It cannot
 * pin what a household that has stated nothing IS handed.
 */

function storedRow(over: Partial<StoredAssumptionColumns> = {}): StoredAssumptionColumns {
  return { ...defaultProjectionAssumptions(), returnPosture: "EXPECTED", ...over };
}

function withResolved(profile: string, allocationPlan: AllocationPlan): ProjectionInput {
  return { ...SAMPLE_HOUSEHOLDS[profile].input, allocationPlan };
}

const KEEP_STATES: readonly (readonly [string, StoredAssumptionColumns | null])[] = [
  // The state EVERY household is in until it states something.
  ["no row at all", null],
  ["a row with the strategy explicitly KEEP", storedRow({ allocationStrategy: "KEEP" })],

  ["a row from before the column existed", storedRow({ allocationStrategy: null })],
  ["a row that omits the column", storedRow()],
  // A value from a FUTURE version of the enum.
  [
    "a row carrying a strategy this build does not know",
    storedRow({ allocationStrategy: "LADDER" }),
  ],

  ["a row with a mix but no strategy", storedRow({ allocationMix: "GROWTH" })],
];

describe("the WIRING — a household that has not chosen a strategy is on KEEP", () => {
  it("the resolver answers KEEP for every shape of 'has not said'", () => {
    for (const [label, row] of KEEP_STATES) {
      expect(resolveStoredAssumptions(row).allocationPlan.strategy, label).toBe("KEEP");
    }
    // Control: the list is real, and the assertion above is not vacuous.
    expect(KEEP_STATES.length).toBe(6);
  });

  const FIVE_PERSONAS_BUDGET_MS = 30_000;
  for (const [label, row] of KEEP_STATES) {
    it(
      `${label} ⇒ every household still reproduces the pinned curve`,
      () => {
        // The setting comes from the production resolver, not from the fixture. This is the
        // assertion that crosses the join.
        const plan = resolveStoredAssumptions(row).allocationPlan;
        for (const profile of Object.keys(BASELINE) as (keyof typeof BASELINE)[]) {
          expect(measure(profile, withResolved(profile, plan)), profile).toEqual(BASELINE[profile]);
        }
      },
      FIVE_PERSONAS_BUDGET_MS,
    );
  }
});

describe("the WIRING — a household that HAS chosen GLIDE actually glides", () => {
  const GLIDED = {
    "dual-earner": {
      endingNetWorth: 74249128.6619,
      netWorthAtRetirement: 20918866.4728,
      peakNetWorth: 74249128.6619,
      firstUnfundedYear: null,
      runwayYears: null,
      netWorthDigest: "ad347c7b299ed658",
      successRate: 1,
      p10End: 45203605.68,
      p50End: 68115943.7784,
      p90End: 108941263.504,
      p10Digest: "221c94b1ade046b8",
      p90Digest: "0ad862ade0c27fe5",
    },
    "tight-budget": {
      endingNetWorth: 4327941.70971,
      netWorthAtRetirement: 2069928.36467,
      peakNetWorth: 4327941.70971,
      firstUnfundedYear: null,
      runwayYears: null,
      netWorthDigest: "8cb6861188fb35fa",
      successRate: 1,
      p10End: 2538566.35631,
      p50End: 3876069.38438,
      p90End: 6621100.15171,
      p10Digest: "37d77f13339e4a85",
      p90Digest: "1e78b87eb9cf67d4",
    },
  } as const;

  /** The plan a household that stored GLIDE and never named a mix runs on. */
  const storedGlide = (): AllocationPlan =>
    resolveStoredAssumptions(storedRow({ allocationStrategy: "GLIDE" })).allocationPlan;

  it("a stored GLIDE resolves to a real glide, at the stated default mix", () => {
    const plan = storedGlide();
    expect(plan.strategy).toBe("GLIDE");
    // The MIX reaches the engine through the same join.
    expect(plan.mix).toBeNull();
    expect(mixEquityShare(DEFAULT_STRATEGY_MIX)).toBe(0.4);
  });

  for (const profile of Object.keys(GLIDED) as (keyof typeof GLIDED)[]) {
    it(`${profile} — the curve moves to the measured glided figures`, () => {
      expect(measure(profile, withResolved(profile, storedGlide()))).toEqual(GLIDED[profile]);
      // Control: it is genuinely a different answer, not the same one twice.
      expect(GLIDED[profile].endingNetWorth).not.toBe(BASELINE[profile].endingNetWorth);
    });
  }

  it("the two households with no runway are STILL a no-op with a stored GLIDE", () => {
    for (const profile of ["retired", "thin"] as const) {
      expect(measure(profile, withResolved(profile, storedGlide())), profile).toEqual(BASELINE[profile]);
    }
  });
});
