/** The stored strategy. */
export type AllocationStrategyKey = "KEEP" | "HOLD" | "GLIDE";

/** The stored mix. */
export type AllocationMixKey = "CONSERVATIVE" | "BALANCED" | "GROWTH";

/** Every strategy, in the order a household reads them. */
export const ALLOCATION_STRATEGIES: readonly AllocationStrategyKey[] = [
  "KEEP",
  "HOLD",
  "GLIDE",
] as const;

/** Every mix, least equity first. */
export const ALLOCATION_MIX_KEYS: readonly AllocationMixKey[] = [
  "CONSERVATIVE",
  "BALANCED",
  "GROWTH",
] as const;

export const ALLOCATION_MIXES: Readonly<Record<AllocationMixKey, number>> = Object.freeze({
  CONSERVATIVE: 0.4,
  BALANCED: 0.6,
  GROWTH: 0.8,
});

/**
 * `true` while `ALLOCATION_MIXES` holds placeholders.
 *
 * A flag rather than a comment because a comment cannot be asserted on.
 */
export const ALLOCATION_MIXES_ARE_PROVISIONAL = true;

/** The equity share of a named mix. */
export function mixEquityShare(mix: AllocationMixKey): number {
  return ALLOCATION_MIXES[mix];
}

/** The stable id of one of the five options. */
export function allocationOptionKey(
  strategy: AllocationStrategyKey,
  mix: AllocationMixKey | null,
): string {
  return strategy === "HOLD" && mix != null ? `HOLD_${mix}` : strategy;
}

/** Whether a strategy points at a named mix at all. `KEEP` does not. */
export function strategyNeedsMix(strategy: AllocationStrategyKey): boolean {
  return strategy !== "KEEP";
}

/**
 * The mix nearest a given equity share.
 *
 * ── The tie-break is a RULING, not an accident of `<` versus `<=` ──────────── A tie breaks
 * toward the LOWER equity share.
 */
export function nearestMix(equityShare: number): AllocationMixKey {
  let best: AllocationMixKey = ALLOCATION_MIX_KEYS[0];
  let bestDistance = Number.POSITIVE_INFINITY;
  // Walked least-equity-first, and the comparison is STRICT `<`, so an equal distance keeps
  // the earlier (lower-equity) mix. That is the tie-break.
  for (const key of ALLOCATION_MIX_KEYS) {
    const distance = Math.abs(ALLOCATION_MIXES[key] - equityShare);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = key;
    }
  }
  return best;
}

/**
 * Read an unknown value as a strategy, or `null`.
 *
 * `null` is a REJECTION and every caller must treat it as one — the same doctrine as
 * `parseAllocationMix`, `parseReturnPosture` and `parseAssumptionToggle`.
 */
export function parseAllocationStrategy(raw: unknown): AllocationStrategyKey | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  return (ALLOCATION_STRATEGIES as readonly string[]).includes(upper)
    ? (upper as AllocationStrategyKey)
    : null;
}

/** Read an unknown value as a named mix, or `null`. A rejection, never a default. */
export function parseAllocationMix(raw: unknown): AllocationMixKey | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  return (ALLOCATION_MIX_KEYS as readonly string[]).includes(upper)
    ? (upper as AllocationMixKey)
    : null;
}
