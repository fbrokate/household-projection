/** The moment's withholding block, from the projection's own runs. */
import { linePricingFor } from "./cost-lines.js";
import { isOneOffPayLine, payLineCashOf } from "./exit-line-roles.js";
import { anchorYearOf } from "./milestone-anchor.js";
import {
  lotEventIndexOf,
  lotStandingIndexOf,
  typedIncomeOfRow,
  type ProjectionInput,
  type ProjectionMilestone,
  type ProjectionYear,
  type TypedIncomeAmount,
} from "./projection-engine.js";
import { dealPayYear, type DealPayState, type DealPayYear, type PriorYearReturn } from "../tax/pay-at-the-deal.js";
import { stateSupplementalRate, type StateSupplementalPayKind } from "../tax/supplemental-withholding.js";

export function dealPayStateOf(
  entries: readonly TypedIncomeAmount[],
  input: Pick<ProjectionInput, "taxConfig" | "equityLots">,
  withPay: Pick<ProjectionYear, "year" | "stateTax" | "residency">,
  withoutPay: Pick<ProjectionYear, "stateTax">,
): DealPayState {
  const year = withPay.year;
  const stateAt = (monthIndex: number): string | null => {
    const periods = withPay.residency?.periods;
    if (periods == null || periods.length === 0) return input.taxConfig?.stateCode ?? null;
    const month = monthIndex - year * 12 + 1;
    let s = periods[0].stateCode;
    for (const p of periods) if (p.fromMonth <= month) s = p.stateCode;
    return s;
  };
  let withheld: number | null = 0;
  let caRsuLowerRate = false;

  const residenceStates = entries.map((t) => stateAt(t.pay!.monthIndex)?.trim().toUpperCase() || null);
  for (const t of entries) {
    const lotKind = t.equityLotId != null ? input.equityLots?.[t.equityLotId]?.kind : undefined;
    const kind: StateSupplementalPayKind =
      lotKind === "RSU" ? "RSU" : lotKind === "NSO" || lotKind === "ISO" ? "OPTION" : lotKind == null ? "BONUS" : "OTHER";
    const state = stateAt(t.pay!.monthIndex);
    const row = stateSupplementalRate(state, kind, year);
    if (row == null) {
      withheld = null;
      break;
    }
    withheld += row.rate * t.amount;
    if (row.stateCode === "CA" && kind === "RSU") caRsuLowerRate = true;
  }
  return { taxOnPay: withPay.stateTax - withoutPay.stateTax, withheld, caRsuLowerRate, residenceStates };
}

/**
 * Whether the row carries a pay line the block reads (a vest, an exercise, a cash-out, a bonus
 * — not an orphan).
 */
export function hasDealPay(ms: Pick<ProjectionMilestone, "costLines">): boolean {
  return ms.costLines.some((l) => isOneOffPayLine(l) && payLineCashOf(l) !== "NONE");
}

/** The row without its pay lines — the "without" run when the row carries other money too. */
export function withoutPayLines(ms: ProjectionMilestone): ProjectionMilestone {
  return { ...ms, costLines: ms.costLines.filter((l) => !isOneOffPayLine(l)) };
}

/**
 * THE BLOCK — one entry per year of pay, or `[]` when the row has none in the plan's years.
 * `priorReturns` maps a tax year to the household's return for it; a year not in the map has
 * none on file.
 */
export function payAtTheDealBlock(
  ms: ProjectionMilestone,
  input: ProjectionInput,
  currentYear: number,
  withPay: readonly ProjectionYear[],
  withoutPay: readonly ProjectionYear[],
  priorReturns: ReadonlyMap<number, PriorYearReturn>,
): DealPayYear[] {
  if (input.taxConfig == null || !hasDealPay(ms)) return [];
  const anchorYear = anchorYearOf(ms, input.members, currentYear);
  const pricing = linePricingFor(ms.type, input.assumptions.inflationRate, currentYear);
  const out: DealPayYear[] = [];

  const lotIndex = lotStandingIndexOf(
    lotEventIndexOf(input.milestones.includes(ms) ? input.milestones : [...input.milestones, ms], input.members, currentYear),
    input.equityLots,
  );
  // Each plan year, through the engine's own arm — the year a line lands in is the engine's
  // (`lineStartMonthIndex`), never re-derived here.
  for (const a of withPay) {
    const year = a.year;
    const b = withoutPay.find((y) => y.year === year);
    if (b == null) continue;
    const entries = typedIncomeOfRow(ms, anchorYear, year, pricing, undefined, false, undefined, input.equityLots, lotIndex).filter(
      (t) => t.pay != null && t.pay.cash !== "NONE",
    );
    if (entries.length === 0) continue;
    out.push(
      dealPayYear(
        year,
        entries.map((t, i) => ({
          id: String(i),
          employerKey: t.pay!.employerKey,
          monthIndex: t.pay!.monthIndex,
          amount: t.amount,
          answer: t.pay!.answer,
        })),
        a.federalReturn,
        b.federalReturn,
        priorReturns.get(year - 1) ?? null,
        dealPayStateOf(entries, input, a, b),
      ),
    );
  }
  return out;
}
