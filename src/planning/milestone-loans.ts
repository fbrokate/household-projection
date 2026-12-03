/**
 * A loan a planned row takes on — ONE REPRESENTATION.
 *
 * A `LIABILITY_CHANGE` cost line WITH `annualRate` + `termMonths` is a new amortising loan: it
 * joins the engine's debt ledger, pre-registered after the loans the household holds today
 * (`ProjectionDebt.startsAtMonthIndex`), its payment in `debtService` and
 * `expensesByKind.debtPayments`, its balance in `debtByLoan` under the line's label. Without
 * terms it is a static liability (the engine's `staticLiabilities`), applied by
 * `applyCostLinesForYear`.
 *
 * Always a rate and a term, never a stored payment. A model that knows a payment and a term
 * but no rate solves the rate ONCE, here (`impliedAnnualRate`), before it writes — so the
 * ledger has one representation and the payment is always the amortisation of the line's own
 * terms (`amortizedMonthlyPayment`).
 */
import type { CostLine } from "./cost-lines.js";
import { linePriceFactor, linePricingFor, lineStartMonthIndex, milestoneBaseYear, milestoneLineOrigin, milestonePriceYear } from "./cost-lines.js";
import { anchorYearOf, type AnchorMember, type AnchoredRow } from "./milestone-anchor.js";
import type { ProjectionDebt } from "./projection-engine.js";

/**
 * The level monthly payment that retires `principal` over `termMonths` at `annualRate` (a
 * fraction). A 0% loan is `principal / termMonths`.
 */
export function amortizedMonthlyPayment(principal: number, annualRate: number, termMonths: number): number {
  if (!(termMonths > 0) || !(principal > 0)) return 0;
  const r = annualRate / 12;
  if (r === 0) return principal / termMonths;
  return (principal * r) / (1 - Math.pow(1 + r, -termMonths));
}

/**
 * The annual rate (a fraction) at which a level `monthlyPayment` retires `principal` over
 * `termMonths` — the inverse of `amortizedMonthlyPayment`, solved by bisection to a hundredth
 * of a basis point. `0` when the payment is exactly `principal / termMonths` or less (a model
 * never states a payment that does not cover principal; a payment below it is refused as
 * `null`).
 */
export function impliedAnnualRate(principal: number, monthlyPayment: number, termMonths: number): number | null {
  if (!(principal > 0) || !(monthlyPayment > 0) || !(termMonths > 0)) return null;
  const zeroRatePayment = principal / termMonths;
  if (monthlyPayment < zeroRatePayment - 1e-9) return null;
  if (Math.abs(monthlyPayment - zeroRatePayment) <= 1e-9) return 0;
  let lo = 0;
  let hi = 1; // 100% a year — no consumer loan a model states is above it
  if (amortizedMonthlyPayment(principal, hi, termMonths) < monthlyPayment) return null;
  for (let i = 0; i < 200 && hi - lo > 1e-9; i++) {
    const mid = (lo + hi) / 2;
    if (amortizedMonthlyPayment(principal, mid, termMonths) < monthlyPayment) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Whether a line is an amortising loan (a LIABILITY_CHANGE with both terms). */
export function isAmortisingLoanLine(l: CostLine): boolean {
  return (
    l.kind === "LIABILITY_CHANGE" &&
    l.annualRate != null &&
    Number.isFinite(l.annualRate) &&
    l.termMonths != null &&
    l.termMonths > 0 &&
    (l.amount ?? 0) > 0
  );
}

/** The loans the plan's rows take on, in ledger order — milestone order, then line order. */
export function milestoneLoansOf(
  milestones: readonly (AnchoredRow & {
    readonly costLines: readonly CostLine[];
    readonly milestoneId?: string;
    readonly name?: string;
    /** The row's type — a DEBT_PAYOFF row is nominal. */
    readonly type?: string;
  })[],
  members: readonly AnchorMember[],
  currentYear: number,

  inflationRate: number,
): ProjectionDebt[] {
  const out: ProjectionDebt[] = [];
  for (const ms of milestones) {
    const loans = ms.costLines.filter(isAmortisingLoanLine);
    if (loans.length === 0) continue;
    const anchorYear = anchorYearOf(ms, members, currentYear);
    const baseYear = milestoneBaseYear(milestoneLineOrigin(ms), ms.costLines);
    if (anchorYear == null || baseYear == null) continue;
    const pricing = linePricingFor(ms.type ?? "", inflationRate, currentYear);
    const priceYear = milestonePriceYear(ms.costLines, pricing);
    for (const [index, l] of loans.entries()) {
      const startsAtMonthIndex = lineStartMonthIndex(l, baseYear, anchorYear);
      const principal =
        (l.amount as number) * linePriceFactor(pricing, priceYear, Math.floor(startsAtMonthIndex / 12));
      out.push({
        id: `line:${l.id ?? `${ms.milestoneId ?? ms.name}#${index}`}`,
        label: l.label,
        balance: principal,
        annualRateRatio: l.annualRate as number,
        monthlyPayment: amortizedMonthlyPayment(principal, l.annualRate as number, l.termMonths as number),
        startsAtMonthIndex,
        // Provenance, not an input — The ledger never reads it.
        milestoneId: ms.milestoneId,
      });
    }
  }
  return out;
}

/**
 * A loan a planned sale retires. One `LIABILITY_PAYOFF` line, placed in calendar time by the
 * SAME re-basing rule every other line of its row uses — so a sale and its payoff cannot land
 * in different months.
 */
export interface MilestonePayoff {
  /** The ledger identity it retires — `account:<toAccountId>`. */
  readonly debtId: string;
  /** The month index (`year × 12 + month − 1`) the balance is paid in. */
  readonly monthIndex: number;
  /** Provenance only, like `ProjectionDebt.milestoneId`. */
  readonly milestoneId?: string;
}

/** Whether a line is a payoff the ledger can act on (a payoff naming its liability). */
export function isPayoffLine(l: CostLine): boolean {
  return l.kind === "LIABILITY_PAYOFF" && typeof l.toAccountId === "string" && l.toAccountId !== "";
}

/**
 * The payoffs the plan's rows make — milestone order, then line order. The engine keys them by
 * `MilestonePayoff.debtId`; where two rows retire the same liability the EARLIER month wins.
 *
 * No amount is read here and none is stored: the payoff IS the balance the ledger holds in
 * that month.
 */
export function milestonePayoffsOf(
  milestones: readonly (AnchoredRow & {
    readonly costLines: readonly CostLine[];
    readonly milestoneId?: string;
  })[],
  members: readonly AnchorMember[],
  currentYear: number,
): MilestonePayoff[] {
  const out: MilestonePayoff[] = [];
  for (const ms of milestones) {
    const payoffs = ms.costLines.filter(isPayoffLine);
    if (payoffs.length === 0) continue;
    const anchorYear = anchorYearOf(ms, members, currentYear);
    const baseYear = milestoneBaseYear(milestoneLineOrigin(ms), ms.costLines);
    if (anchorYear == null || baseYear == null) continue;
    for (const l of payoffs) {
      out.push({
        debtId: `account:${l.toAccountId as string}`,
        monthIndex: lineStartMonthIndex(l, baseYear, anchorYear),
        milestoneId: ms.milestoneId,
      });
    }
  }
  return out;
}
