/** Spending after work — One store, one resolver. */

import {
  RETIREMENT_STAGE_ORIGIN_YEAR,
  lineStartMonthIndex,
  type CostLine,
} from "./cost-lines.js";

/** The milestone fields the resolver reads to find the household's stages. */
export interface RetirementStageRowLike {
  readonly type: string;
  readonly costLines: readonly CostLine[];
}

/** The household's ONE RETIREMENT row, or `null` when it has none or more than one. */
export function retirementStageRowOf<T extends RetirementStageRowLike>(
  milestones: readonly T[],
): T | null {
  const rows = milestones.filter((m) => m.type === "RETIREMENT");
  return rows.length === 1 ? rows[0]! : null;
}

/**
 * Is this line one of the household's retirement STAGES — a SPENDING_SHARE on its one
 * RETIREMENT row? The engine excludes these from the row-share product (they are resolved
 * here, never multiplied).
 */
export function isRetirementStageLine(
  stageRow: RetirementStageRowLike | null,
  ms: RetirementStageRowLike,
  line: CostLine,
): boolean {
  return stageRow != null && ms === stageRow && line.kind === "SPENDING_SHARE";
}

/** Where a year's factor came from — the provenance a lane names. */
export type RetiredSpendingSource =
  /** Someone still works; nothing steps down. */
  | "WORKING"
  /** Retired at the plan's start: they live on what they spend now. */
  | "LIVING"
  /** The slider (`retirementSpendingPct`), every month of the year. */
  | "SLIDER"
  /** A stored stage, every month of the year. */
  | "STAGE"
  /** Some months the slider, some a stage (the year a stage begins or ends). */
  | "MIXED";

export interface RetiredSpendingArgs {
  readonly year: number;
  /** `retirementSpendingPct` — the slider, the first stage. */
  readonly sliderPct: number;
  /** Every earner has stopped (or left) in `year` — the engine's own predicate. */
  readonly allRetired: boolean;
  /** Every earner had stopped at the plan's start. */
  readonly allRetiredAtStart: boolean;
  /**
   * The ONE RETIREMENT row's lines and the year its anchor resolves to (the primary's stop).
   * `null` = no stage row (none, or more than one).
   */
  readonly stages: {
    readonly lines: readonly CostLine[];
    readonly anchorYear: number | null;
  } | null;
}

export interface RetiredSpendingFactor {
  /** The share of TODAY's spending the household lives on in `year` (month-averaged). */
  readonly factor: number;
  readonly source: RetiredSpendingSource;
}

/**
 * The one answer — the share of today's spending a household lives on in `year`, after the
 * step-down and any stage, before inflation and real creep.
 *
 * The year is resolved month by month (a stage starts and ends on a month, the step-down on a
 * year — the engine's own granularities), then averaged, so a stage beginning in July carries
 * six months of the slider and six of itself. Overlapping stages (a chain never overlaps;
 * `stageCostLines` refuses it) multiply between themselves and still replace the slider.
 */
export function retiredSpendingFactor(a: RetiredSpendingArgs): RetiredSpendingFactor {
  const stepDown = a.allRetiredAtStart ? 1 : a.allRetired ? a.sliderPct : 1;
  const stepSource: RetiredSpendingSource = a.allRetiredAtStart
    ? "LIVING"
    : a.allRetired
      ? "SLIDER"
      : "WORKING";
  const months = stageSharesByMonth(a);
  if (months == null) return { factor: stepDown, source: stepSource };

  let total = 0;
  let stageMonths = 0;
  for (const share of months) {
    if (share == null) total += stepDown;
    else {
      total += share;
      stageMonths += 1;
    }
  }
  if (stageMonths === 0) return { factor: stepDown, source: stepSource };
  // A year the same share covers whole is that share exactly (no float sum).
  const resolved = months.map((m) => m ?? stepDown);
  if (resolved.every((m) => m === resolved[0])) {
    return { factor: resolved[0]!, source: stageMonths === 12 ? "STAGE" : "MIXED" };
  }
  return {
    factor: total / 12,
    source: stageMonths === 12 ? "STAGE" : "MIXED",
  };
}

/** A stage line's months, as month indexes (`year × 12 + month`), and its share. */
interface StageSpan {
  readonly start: number;
  readonly end: number;
  readonly share: number;
}

const SPANS = new WeakMap<readonly CostLine[], Map<number, readonly StageSpan[]>>();

function stageSpans(lines: readonly CostLine[], anchorYear: number): readonly StageSpan[] {
  let byAnchor = SPANS.get(lines);
  if (byAnchor == null) {
    byAnchor = new Map();
    SPANS.set(lines, byAnchor);
  }
  let spans = byAnchor.get(anchorYear);
  if (spans == null) {
    spans = lines
      .filter((l) => l.kind === "SPENDING_SHARE" && l.share != null && Number.isFinite(l.share))
      .map((l) => {
        const start = lineStartMonthIndex(l, RETIREMENT_STAGE_ORIGIN_YEAR, anchorYear);
        return { start, end: l.runsForMonths == null ? Number.POSITIVE_INFINITY : start + l.runsForMonths, share: l.share as number };
      });
    byAnchor.set(anchorYear, spans);
  }
  return spans;
}

/**
 * The stage share active in each month of `year` (`null` = no stage that month), or `null`
 * when no stage applies in this year at all.
 */
function stageSharesByMonth(a: RetiredSpendingArgs): (number | null)[] | null {
  if (a.stages == null || a.stages.anchorYear == null) return null;

  if (!a.allRetired && !a.allRetiredAtStart) return null;
  const first = a.year * 12;
  const spans = stageSpans(a.stages.lines, a.stages.anchorYear).filter((sp) => sp.start < first + 12 && sp.end > first);
  if (spans.length === 0) return null;
  const out: (number | null)[] = Array.from({ length: 12 }, () => null);
  for (const sp of spans) {
    for (let m = 0; m < 12; m += 1) {
      const idx = first + m;
      if (idx < sp.start || idx >= sp.end) continue;
      out[m] = (out[m] ?? 1) * sp.share;
    }
  }
  return out;
}

/**
 * The writer's rule — a stage on a RETIREMENT row whose start is the stop (offset 0 from
 * `RETIREMENT_STAGE_ORIGIN_YEAR`) is refused: the stop's own share is the slider, written
 * through the `retirementSpending` assumption. Returns the offending line's index, or `null`
 * when every line is a later stage.
 */
export function stageAtTheStopIndex(
  lines: readonly { readonly kind: string; readonly startsAtYear: number; readonly startsAtMonth: number }[],
): number | null {
  const i = lines.findIndex(
    (l) =>
      l.kind === "SPENDING_SHARE" &&
      (l.startsAtYear - RETIREMENT_STAGE_ORIGIN_YEAR) * 12 + (l.startsAtMonth - 1) <= 0,
  );
  return i >= 0 ? i : null;
}
