import type { ProjectionAssumptions } from "./projection-engine.js";
import { DEFAULT_PROJECTION_ASSUMPTIONS } from "./projection-defaults.js";
import { ASSET_VOLATILITY, RISK_REFERENCE_VOLATILITY } from "./asset-risk.js";
import type { AssetClassKey } from "./asset-allocation.js";
// Type-only: `assumption-register.ts` imports `SOURCED_RETURN_CITATION` (below) as a VALUE, so
// this stays `import type` to avoid a runtime cycle — it is erased at compile time, the value
// edge runs one way only.
import type { AssumptionCitation } from "./assumption-register.js";

/** The stored posture. */
export type ReturnPostureKey =
  | "CONSERVATIVE"
  | "EXPECTED"
  | "OPTIMISTIC"
  | "CUSTOM";

export const RETURN_POSTURES: readonly ReturnPostureKey[] = [
  "CONSERVATIVE",
  "EXPECTED",
  "OPTIMISTIC",
  "CUSTOM",
] as const;

/** The three a person can pick. `CUSTOM` is only ever arrived at. */
export const SELECTABLE_RETURN_POSTURES: readonly ReturnPostureKey[] = [
  "CONSERVATIVE",
  "EXPECTED",
  "OPTIMISTIC",
] as const;

/**
 * The tilt magnitude at `RISK_REFERENCE_CLASS`, in PERCENTAGE POINTS (not a ratio, not a
 * multiplier).
 *
 * 2.0pp — scaled off ONE reference class rather than applied to all of them. Where it came
 * from: the incumbent tier presets' equity spread (5.0 / 7.0 / 9.0, ±2.0pp about an unsourced
 * 7.0) — a retained convention, not an anchor.
 */
export const POSTURE_TILT_PP = 2.0;

/**
 * The tilt one asset class receives, in percentage points: `POSTURE_TILT_PP × σᵢ / σ_ref`.
 *
 * At the reference class this is exactly `POSTURE_TILT_PP`, unchanged.
 */
export function classTiltPp(key: AssetClassKey): number {
  return POSTURE_TILT_PP * (ASSET_VOLATILITY[key] / RISK_REFERENCE_VOLATILITY);
}

/**
 * The σ-scaled criterion for the tilt's SIZE, computed from the table rather than asserted:
 * `POSTURE_TILT_PP` expressed in standard errors of the reference class's `horizonYears`-year
 * annualised mean return under i.i.d. draws — `POSTURE_TILT_PP / (σ_ref·100 / √T)`.
 *
 * At σ_ref 16.5%: ≈0.38 at ten years, ≈0.66 at thirty.
 */
export function tiltInMeanStandardErrors(horizonYears: number): number {
  if (!(horizonYears > 0)) throw new Error("tiltInMeanStandardErrors: horizonYears must be > 0");
  return POSTURE_TILT_PP / ((RISK_REFERENCE_VOLATILITY * 100) / Math.sqrt(horizonYears));
}

export const EQUITY_CLASS_KEYS: readonly AssetClassKey[] = [
  "returnUsLargeCap",
  "returnUsSmallCap",
  "returnIntlDeveloped",
  "returnEmergingMarkets",
] as const;

/**
 * The smallest and largest per-class tilt across the equity classes, in percentage points. The
 * reference class is the SMALLEST equity move, not the largest — emerging markets moves
 * ≈2.79pp — so a description that says "up to 2.0 points on stocks" is arithmetically false.
 * The household-visible sentence derives its range from here.
 */
export function equityTiltRangePp(): { readonly min: number; readonly max: number } {
  const tilts = EQUITY_CLASS_KEYS.map(classTiltPp);
  return { min: Math.min(...tilts), max: Math.max(...tilts) };
}

/**
 * The floor a tilted return may not go below.
 *
 * Zero, not a negative number: a conservative posture says "assume less growth". With the
 * volatility-scaled tilt this is further from binding than it was — cash's tilt is now about 0.30pp
 * against a 3.8% sourced return, where the uniform 2.0pp took it to 1.8%. If it ever does
 * bind, clamping at zero is the claim we can defend.
 */
export const MIN_POSTURE_RETURN = 0;

/**
 * The `ProjectionAssumptions` keys a posture governs — every return field.
 *
 * Derived from the default set rather than hand-listed, so a NEW return field cannot be added
 * to the engine and silently escape the posture. That is also why the count in the design spec
 * ("nine") being stale costs nothing here.
 */
export const POSTURE_GOVERNED_KEYS: readonly AssetClassKey[] = (
  Object.keys(DEFAULT_PROJECTION_ASSUMPTIONS) as (keyof ProjectionAssumptions)[]
).filter((k): k is AssetClassKey => k.startsWith("return"));

/**
 * Whose return table this is, and when they published it.
 *
 * The `EXPECTED` posture IS the sourced set, and the sentence below said so in words.
 */
export const SOURCED_RETURN_VINTAGE = "BlackRock capital market assumptions, Nov 2025";

export const SOURCED_RETURN_CITATION: AssumptionCitation = Object.freeze({
  status: "cited",
  basis: "published",
  publisher: "BlackRock",
  asOf: "2025-11-30",
  asOfGrain: "month",
});

/** The tilt, in percentage points, a posture applies. `CUSTOM` applies none. */
export function postureTiltPp(posture: ReturnPostureKey): number {
  switch (posture) {
    case "CONSERVATIVE":
      return -POSTURE_TILT_PP;
    case "OPTIMISTIC":
      return POSTURE_TILT_PP;
    case "EXPECTED":
    case "CUSTOM":
      return 0;
  }
}

/**
 * Apply a posture to an assumption set.
 *
 * `CUSTOM` returns the input UNCHANGED — that is the whole point of the state.
 */
export function applyReturnPosture(
  stored: ProjectionAssumptions,
  posture: ReturnPostureKey,
): ProjectionAssumptions {
  if (posture === "CUSTOM") return stored;
  const direction = Math.sign(postureTiltPp(posture));
  const out: ProjectionAssumptions = { ...stored };
  for (const key of POSTURE_GOVERNED_KEYS) {
    const centre = DEFAULT_PROJECTION_ASSUMPTIONS[key] as number;
    // Per class, not one number for all eight.
    const tilt = (direction * classTiltPp(key)) / 100;
    (out[key] as number) = Math.max(MIN_POSTURE_RETURN, centre + tilt);
  }
  return out;
}

/**
 * Read an unknown value as a posture, or `null`.
 *
 * `null` is a REJECTION and callers must treat it as one.
 */
export function parseReturnPosture(raw: unknown): ReturnPostureKey | null {
  if (typeof raw !== "string") return null;
  return (RETURN_POSTURES as readonly string[]).includes(raw)
    ? (raw as ReturnPostureKey)
    : null;
}
