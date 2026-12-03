import type { AssetAllocation } from "../types/asset-allocation.js";
import {
  mixEquityShare,
  nearestMix,
  strategyNeedsMix,
  type AllocationMixKey,
  type AllocationStrategyKey,
} from "./allocation-mixes.js";
import type { ProjectionInput } from "./projection-engine.js";

/**
 * The equity share the published target-date convention lands on at retirement.
 *
 * Source: Vanguard's own target-date documentation puts its funds at ~30% equity at age 72 on
 * a "through" path, and states ~50% at the retirement date itself; 50% is also the MEDIAN
 * at-retirement point of the six target-date families surveyed, which land between 28% and 40%
 * at their terminal points but higher at the retirement date.
 */
export const GLIDEPATH_TARGET_EQUITY = 0.5;

export const DEFAULT_STRATEGY_MIX: AllocationMixKey = nearestMix(GLIDEPATH_TARGET_EQUITY);

/** How a household holds its money over its life: the rule, and the mix it points at. */
export interface AllocationPlan {
  readonly strategy: AllocationStrategyKey;
  readonly mix: AllocationMixKey | null;
}

/** The plan every household is on until it says otherwise. */
export const KEEP_WHAT_I_HOLD: AllocationPlan = Object.freeze({
  strategy: "KEEP",
  mix: null,
});

/**
 * The mix actually in force for a plan — `null` for KEEP, which points at no named mix at all.
 * It points at the household's own holdings.
 */
export function effectiveMix(plan: AllocationPlan): AllocationMixKey | null {
  if (!strategyNeedsMix(plan.strategy)) return null;
  return plan.mix ?? DEFAULT_STRATEGY_MIX;
}

/**
 * The allocation the growth model prices in each projected year.
 *
 * A length of 1 Means constant, and that is load-bearing.
 */
export type AllocationPath = readonly AssetAllocation[];

/**
 * The allocation in force for projected year `yearIndex` (0 = this year).
 *
 * Clamps past the end of the path, which is what "land on the mix and then hold" means: the
 * path is built out to the retirement year, and every year after it inherits the last entry.
 */
export function allocationAtYear(path: AllocationPath, yearIndex: number): AssetAllocation {
  return path[pathIndexForYear(path.length, yearIndex)];
}

/**
 * The index into ANY per-year series derived from a path, given a year.
 *
 * Exported because the engine derives THREE series from the path — the blended return, the
 * dividend yield and the qualified-dividend share — and the Monte Carlo derives two more. Each
 * of them clamping "past the end means hold" in its own arithmetic is five copies of one rule;
 * this is the rule.
 */
export function pathIndexForYear(pathLength: number, yearIndex: number): number {
  if (pathLength <= 0) {
    throw new Error("glidepath: an allocation path is never empty — see resolveAllocationPath");
  }
  if (yearIndex < 0) return 0;
  return yearIndex < pathLength ? yearIndex : pathLength - 1;
}

/** `true` when every year of the path is the same mix. */
export function isConstantPath(path: AllocationPath): boolean {
  return path.length === 1;
}

/**
 * The household's own allocation moved to a target EQUITY SHARE, with the difference taken by
 * bonds and cash in the proportion the household holds them.
 */
export function mixedAllocation(
  allocation: AssetAllocation,
  targetEquityShare: number,
): AssetAllocation {
  const total =
    allocation.equities +
    allocation.fixedIncome +
    allocation.realEstate +
    allocation.cash +
    allocation.other;
  if (!(total > 0)) return allocation;

  const targetEquity = Math.max(0, targetEquityShare) * total;
  // What equity gives up (positive) or takes (negative), bounded by what bonds and cash can
  // actually supply — the two buckets that absorb the move.
  const absorbers = allocation.fixedIncome + allocation.cash;
  const raw = allocation.equities - targetEquity;
  const moved = Math.max(-absorbers, Math.min(allocation.equities, raw));

  if (moved === 0) return allocation;

  if (absorbers <= 0) {
    return {
      ...allocation,
      equities: allocation.equities - moved,
      fixedIncome: allocation.fixedIncome + moved,
    };
  }
  const bondShare = allocation.fixedIncome / absorbers;
  return {
    ...allocation,
    equities: allocation.equities - moved,
    fixedIncome: allocation.fixedIncome + moved * bondShare,
    cash: allocation.cash + moved * (1 - bondShare),
  };
}

/**
 * Why a household's chosen strategy is not the strategy the engine runs — or that it is.
 *
 * Every value below is a Refusal with a reason rather than a silent absence. A control that
 * quietly does nothing is the same defect as a control that is missing for an unstated reason:
 * the reader cannot tell whether the product forgot them or decided about them.
 */
export type AllocationStrategyReason =
  /** The chosen strategy is what runs. */
  | "HONOURED"
  /** KEEP was chosen. Nothing to refuse — it is the household's own mix, held. */
  | "KEEP"
  /** GLIDE needs a REAL starting mix and this household's was invented. */
  | "GLIDE_NEEDS_DERIVED_ALLOCATION"

  | "GLIDE_NEEDS_A_RUNWAY";

export interface ResolvedAllocationStrategy {
  /** What the engine will actually run. Never the refused strategy. */
  readonly effective: AllocationStrategyKey;
  readonly chosen: AllocationStrategyKey;
  readonly reason: AllocationStrategyReason;
  /** Years from now to the primary earner's retirement, when it is in the future. */
  readonly yearsToRetirement: number | null;
}

/**
 * Whether this household's chosen strategy can be honoured, and what runs when it cannot.
 *
 * This is the provenance gate, not the maths gate, and both exist on purpose. This one reads
 * `assetAllocationBasis`, which the YEAR LOOP is forbidden to read — provenance decides what
 * we may ASSERT about a household; it never enters the arithmetic. `buildAllocationPath`
 * refuses independently on arithmetic grounds (no runway, no total), so a stale stored
 * strategy cannot move a number this gate declined.
 */
export function resolveAllocationStrategy(params: {
  readonly strategy: AllocationStrategyKey;
  /** `"HOLDINGS"` — derived. Anything else, including absent, means we guessed. */
  readonly allocationBasis: string | undefined;
  readonly currentAge: number | null;
  readonly retirementAge: number | null;
}): ResolvedAllocationStrategy {
  const { strategy, allocationBasis, currentAge, retirementAge } = params;
  const yearsToRetirement =
    currentAge != null && retirementAge != null ? retirementAge - currentAge : null;
  const base = { chosen: strategy, yearsToRetirement };

  if (strategy === "KEEP") {
    return { effective: "KEEP", reason: "KEEP", ...base };
  }
  if (strategy === "HOLD") {
    return { effective: "HOLD", reason: "HONOURED", ...base };
  }
  if (allocationBasis !== "HOLDINGS") {
    return { effective: "KEEP", reason: "GLIDE_NEEDS_DERIVED_ALLOCATION", ...base };
  }
  if (yearsToRetirement == null || yearsToRetirement <= 0) {
    return { effective: "KEEP", reason: "GLIDE_NEEDS_A_RUNWAY", ...base };
  }
  return { effective: "GLIDE", reason: "HONOURED", ...base };
}

/**
 * THE PATH. One rule about time, turned into one allocation per projected year.
 *
 * ── The shapes ──────────────────────────────────────────────────────────────
 */
export function buildAllocationPath(params: {
  readonly allocation: AssetAllocation;
  readonly strategy: AllocationStrategyKey;
  /** The equity share the strategy points at. Ignored under KEEP. */
  readonly targetEquityShare: number | null;
  readonly yearsToRetirement: number | null;
  /** How many years the projection covers. The path is never longer than this. */
  readonly projectionYears: number;
}): AllocationPath {
  const { allocation, strategy, targetEquityShare, yearsToRetirement, projectionYears } =
    params;
  const constant: AllocationPath = [allocation];

  if (strategy === "KEEP") return constant;
  if (targetEquityShare == null || !Number.isFinite(targetEquityShare)) return constant;
  if (targetEquityShare < 0) return constant;

  if (strategy === "HOLD") {
    return [mixedAllocation(allocation, targetEquityShare)];
  }

  if (
    yearsToRetirement == null ||
    !Number.isFinite(yearsToRetirement) ||
    yearsToRetirement <= 0
  ) {
    return constant;
  }

  const total =
    allocation.equities +
    allocation.fixedIncome +
    allocation.realEstate +
    allocation.cash +
    allocation.other;
  if (!(total > 0)) return constant;

  const startShare = allocation.equities / total;
  if (startShare === targetEquityShare) return constant;

  // The path only needs to be as long as the projection, and only needs to resolve up to the
  // retirement year — `allocationAtYear` clamps past the end, which IS the "then hold" half of
  // the rule.
  const length = Math.max(1, Math.min(projectionYears, Math.ceil(yearsToRetirement) + 1));
  const path: AssetAllocation[] = [];
  for (let i = 0; i < length; i++) {
    const progress = Math.min(1, i / yearsToRetirement);
    const share = startShare + (targetEquityShare - startShare) * progress;
    path.push(mixedAllocation(allocation, share));
  }
  return path;
}

/**
 * The one producer. The per-year allocation for a projection input, consumed by BOTH
 * `runProjection` and `runMonteCarloSimulation`.
 */
export function resolveAllocationPath(input: ProjectionInput): AllocationPath {
  const primary = input.members[0] ?? null;
  const currentAge = primary?.currentAge ?? null;
  const retirementAge = primary?.retirementAge ?? null;
  const plan = input.allocationPlan ?? KEEP_WHAT_I_HOLD;
  const mix = effectiveMix(plan);
  return buildAllocationPath({
    allocation: input.snapshot.assetAllocation,
    strategy: plan.strategy,
    targetEquityShare: mix == null ? null : mixEquityShare(mix),
    yearsToRetirement:
      currentAge != null && retirementAge != null ? retirementAge - currentAge : null,
    projectionYears: input.projectionYears,
  });
}

// ── The disclosure ──

