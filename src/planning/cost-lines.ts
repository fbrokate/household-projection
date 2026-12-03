/** What a goal does to the money, by month. */

import { anchorForTriggers, type MilestoneAnchor } from "./milestone-anchor.js";
import type { ExitPaymentKind } from "./exit-line-roles.js";
import { isExerciseCostLine, isLottedLine, lotLineRole, payLineCashOf } from "./exit-line-roles.js";
import { isBuyerStockRoleLine } from "../tax/reorganization.js";

export type CostLineKind =
  | "ONE_OFF_COST"
  | "ONE_OFF_INFLOW"
  | "MONTHLY_EXPENSE"
  | "MONTHLY_INCOME"
  | "INCOME_SHARE"
  | "SPENDING_SHARE"

  | "ASSET_CHANGE"
  | "LIABILITY_CHANGE"

  | "OBSERVED_SPEND_OFFSET"

  | "LIABILITY_PAYOFF"

  | "ASSET_SPLIT";

/** The two balance-sheet kinds. */
export const BALANCE_SHEET_KINDS: ReadonlySet<CostLineKind> = new Set<CostLineKind>([
  "ASSET_CHANGE",
  "LIABILITY_CHANGE",
]);

export type CostLineSource = "MODEL" | "USER";

/** The four kinds that carry dollars. The other two carry a `CostLine.share`. */
export const DOLLAR_KINDS: ReadonlySet<CostLineKind> = new Set<CostLineKind>([
  "ONE_OFF_COST",
  "ONE_OFF_INFLOW",
  "MONTHLY_EXPENSE",
  "MONTHLY_INCOME",
]);

/** The two kinds that multiply a base. */
export const SHARE_KINDS: ReadonlySet<CostLineKind> = new Set<CostLineKind>([
  "INCOME_SHARE",
  "SPENDING_SHARE",
]);

/** One cost line, in the engine's shape. */
export interface CostLine extends LotLineFacts {
  readonly id?: string;
  readonly kind: CostLineKind;
  readonly label: string;
  /** Dollars, for the four `DOLLAR_KINDS`. `null` for a share. */
  readonly amount: number | null;
  /** The multiplier, for the two `SHARE_KINDS`. `null` for dollars. */
  readonly share: number | null;
  /** Calendar year of the month this line starts in. */
  readonly startsAtYear: number;

  readonly startsAtMonth: number;
  /** `null` = for good. Ignored by the two ONE_OFF kinds. */
  readonly runsForMonths: number | null;
  /**
   * LIABILITY_CHANGE only: the loan's annual rate, a fraction, and its term. Both → an
   * amortising loan; neither → a static liability.
   */
  readonly annualRate?: number | null;
  readonly termMonths?: number | null;
  /**
   * MONTHLY_INCOME on a work-change row only: the owner's `IncomeSource` this raise folds into
   * (`earned-income.ts` — `FoldedRaise`).
   */
  readonly incomeSourceId?: string | null;
  /**
   * What kind of income this is — MONTHLY_INCOME On a non-work row only. Set, the line is
   * income of that type in the Engine's one tax path — classified into the same
   * `TaxableIncome` bucket an `IncomeSource` of that type is, its wages and self-employment
   * attributed to the row's member — and it ends at `runsForMonths`, else at the member's
   * retirement for a `W2_SALARY` (`stopsAtRetirementFor`), else at the horizon. It is
   * therefore NOT counted by `applyCostLinesForYear`'s `ongoingIncome` when the engine
   * excludes it (`isTypedIncomeLine`).
   */
  readonly incomeType?: string | null;
  /**
   * LIABILITY_PAYOFF only: the liability `Account` the sale retires — the ledger identity
   * `account:<toAccountId>`.
   */
  readonly toAccountId?: string | null;
  /**
   * The YEAR this line's dollars are priced in: the calendar year the line was WRITTEN
   * (`MilestoneCostLine.createdAt`). A line is today's money at the moment it was typed — the
   * add flow asks for every price "in today's money" — so it grows at the plan's inflation
   * from this year. Every line of a row carries the ROW's date: a save that changes nothing
   * keeps it; any other save re-dates the whole row at the amounts its form showed repriced to
   * the save's year (`cost-line-price-dates.ts`). Absent (a hand-assembled line) = priced in
   * the plan's first year.
   */
  readonly priceYear?: number | null;
  /**
   * This line's dollars are nominal. `true` exempts THIS line from the row's inflation pricing
   * — the per-line twin of `NOMINAL_MILESTONE_TYPES`, which exempts a whole row by type. Only
   * the support line sets it; the legal fees on the same row are priced like any other cost.
   * Absent / `false` = the row's pricing (`MilestoneCostLine.nominal`, default false).
   */
  readonly nominal?: boolean | null;
}

/** The lot a line reads, and the per-payment facts. */
export interface LotLineFacts {
  readonly equityLotId?: string | null;
  readonly namesLot?: boolean;
  readonly exitPayment?: ExitPaymentKind | null;
  readonly sharesSold?: number | null;
  readonly reorgAnswer?: StatedAnswer | null;
  readonly payPartAnswer?: StatedAnswer | null;
  readonly withheldAtFlatRate?: StatedAnswer | null;
}

/** The `LotLineFacts` keys, in one list. */
export const LOT_LINE_FACT_KEYS = [
  "equityLotId",
  "namesLot",
  "exitPayment",
  "sharesSold",
  "reorgAnswer",
  "payPartAnswer",
  "withheldAtFlatRate",
] as const satisfies readonly (keyof LotLineFacts)[];

export function lotLineFactsOf(l: {
  readonly equityLotId?: string | null;
  readonly namesLot?: boolean | null;
  readonly exitPayment?: string | null;
  readonly sharesSold?: unknown;
  readonly reorgAnswer?: string | null;
  readonly payPartAnswer?: string | null;
  readonly withheldAtFlatRate?: string | null;
}): LotLineFacts {
  return {
    ...(l.equityLotId != null ? { equityLotId: l.equityLotId } : {}),
    ...(l.namesLot === true ? { namesLot: true } : {}),
    ...(l.exitPayment != null ? { exitPayment: l.exitPayment as ExitPaymentKind } : {}),
    ...(l.sharesSold != null ? { sharesSold: Number(l.sharesSold) } : {}),
    ...(l.reorgAnswer != null ? { reorgAnswer: l.reorgAnswer as StatedAnswer } : {}),
    ...(l.payPartAnswer != null ? { payPartAnswer: l.payPartAnswer as StatedAnswer } : {}),
    ...(l.withheldAtFlatRate != null ? { withheldAtFlatRate: l.withheldAtFlatRate as StatedAnswer } : {}),
  };
}

export type { ExitPaymentKind } from "./exit-line-roles.js";

export type StatedAnswer = "YES" | "NO" | "NOT_SURE";

export function isOrphanedLotLine(line: {
  readonly namesLot?: boolean | null;
  readonly equityLotId?: string | null;
}): boolean {
  return line.namesLot === true && line.equityLotId == null;
}

/**
 * How a milestone's dollars grow.
 *
 * `inflationRate` is the plan's; `currentYear` is its first year (the price year of a line
 * that states none). `nominal: true` is the exemption: a DEBT_PAYOFF row's extra payment is
 * NOMINAL by contract (it clears a nominal balance by a date — inflating it overpays the
 * loan). A work change's pay line never reaches this module's dollars at all: it folds into
 * its source and grows at the source's rate (`earned-income.ts`).
 */
export interface LinePricing {
  readonly inflationRate: number;
  readonly currentYear: number;
  readonly nominal?: boolean;
}

/**
 * One price YEAR per milestone row. The earliest year any of its lines was priced in, or the
 * plan's first year. One row's lines scale by ONE factor to a given year — the house, the down
 * payment, the closing costs and the loan principal of a purchase all reach June 2028 by the
 * same multiple, so house = down payment + loan holds in every year.
 *
 * A price YEAR per line was tried and is wrong. A later-year edit of a financed purchase's down payment re-dated the
 * up-front cost and the loan but not the house: +$82K of equity from nothing in
 * 2033. The write path keeps the row's lines on one date instead
 * (`cost-line-price-dates.ts`): a save that changes nothing keeps the row's date;
 * any other save re-dates every line, at amounts the form showed REPRICED to the
 * save's year — so re-dating a row never changes a real value.
 */
export function milestonePriceYear(lines: readonly CostLine[], pricing: LinePricing): number {
  let y: number | null = null;
  for (const l of lines) {
    if (l.priceYear != null && Number.isFinite(l.priceYear)) y = y == null ? l.priceYear : Math.min(y, l.priceYear);
  }
  return y ?? pricing.currentYear;
}

/**
 * The rows whose dollars are NOMINAL by contract — a DEBT_PAYOFF row's one line is the extra a
 * month that clears a nominal balance by a date.
 */
export const NOMINAL_MILESTONE_TYPES: ReadonlySet<string> = new Set(["DEBT_PAYOFF"]);

/** The one `LinePricing` for a milestone of `milestoneType` on a plan. */
export function linePricingFor(
  milestoneType: string,
  inflationRate: number,
  currentYear: number,
): LinePricing {
  return { inflationRate, currentYear, nominal: NOMINAL_MILESTONE_TYPES.has(milestoneType) };
}

/**
 * The multiple that carries a milestone's price-year dollars to `toYear` — `1` with no
 * pricing, or on a nominal (exempt) row.
 */
export function linePriceFactor(
  pricing: LinePricing | undefined,
  priceYear: number,
  toYear: number,
): number {
  if (pricing == null || pricing.nominal === true) return 1;
  return Math.pow(1 + pricing.inflationRate, toYear - priceYear);
}

/**
 * The re-basing rule.
 *
 * A line states an absolute month. A milestone states either a `triggerYear` (an absolute
 * year) or a `triggerAge` (a year that MOVES — `currentYear + (triggerAge − primaryAge)` — and
 * that no writer could have known when it wrote the line). So a line is placed by its OFFSET
 * from its milestone's own base year, replayed from the year the milestone actually resolves
 * to.
 *
 *   baseYear      = milestone.triggerYear ?? min(year over its own lines)
 *   offsetMonths  = (line.year − baseYear) × 12 + (line.month − 1)
 *   effective     = anchorYear × 12 + offsetMonths      [in month indices]
 */
export function lineStartMonthIndex(
  line: CostLine,
  baseYear: number,
  anchorYear: number,
): number {
  const offsetMonths = (line.startsAtYear - baseYear) * 12 + (line.startsAtMonth - 1);
  return anchorYear * 12 + offsetMonths;
}

/** The retirement row's lines are measured from the stop. */
export const RETIREMENT_STAGE_ORIGIN_YEAR = 2000;

/**
 * The year a row's lines are measured from when it is STATED: its `triggerYear`, or — on a
 * RETIREMENT row, which states none — `RETIREMENT_STAGE_ORIGIN_YEAR`. `null` for every other
 * row with no year: `milestoneBaseYear` then derives it from the lines.
 *
 * ONE function for every base-year site. A site that passed `triggerYear` alone would place a
 * RETIREMENT row's stage at the stop while the engine placed it seven years later.
 */
export function milestoneLineOrigin(ms: {
  readonly type: string;
  readonly triggerYear: number | null;
}): number | null {
  if (ms.triggerYear != null) return ms.triggerYear;
  return ms.type === "RETIREMENT" ? RETIREMENT_STAGE_ORIGIN_YEAR : null;
}

/**
 * The base year a milestone's lines are measured from: its stated year
 * (`milestoneLineOrigin`), or — when it has none — the earliest year any of its own lines
 * names.
 *
 * Derived rather than stored deliberately. A stored base year would be a fourth answer to
 * "when does this happen" beside `triggerYear`, `triggerAge` and the lines themselves, and the
 * three that exist already disagree often enough.
 */
export function milestoneBaseYear(
  statedBase: number | null,
  lines: readonly CostLine[],
): number | null {
  if (statedBase != null) return statedBase;
  if (lines.length === 0) return null;
  return Math.min(...lines.map((l) => l.startsAtYear));
}

/** How many months of `[start, start + duration)` fall inside calendar `year`. */
export function monthsActiveInYear(
  startMonthIndex: number,
  runsForMonths: number | null,
  year: number,
): number {
  const yearStart = year * 12;
  const yearEnd = yearStart + 12;
  const windowStart = startMonthIndex;
  const windowEnd =
    runsForMonths == null ? Number.POSITIVE_INFINITY : startMonthIndex + runsForMonths;
  const from = Math.max(yearStart, windowStart);
  const to = Math.min(yearEnd, windowEnd);
  return Math.max(0, to - from);
}

/** What one year of one milestone's lines does. All figures ANNUAL. */
export interface CostLineYearEffect {
  /** Σ ONE_OFF_COST landing this year, positive. */
  readonly oneTimeCost: number;
  /** Σ ONE_OFF_INFLOW landing this year, positive. */
  readonly oneTimeWindfall: number;
  /** Σ MONTHLY_EXPENSE × months active, signed. */
  readonly ongoingExpense: number;
  /** Σ MONTHLY_INCOME × months active, signed. */
  readonly ongoingIncome: number;
  /**
   * The year's blended INCOME_SHARE factor. `1` when none is active.
   *
   * WHOSE income it multiplies is the MILESTONE's `memberId`, not the line's: a share is a
   * statement about a person's earning, and the row already names that person. `null` there
   * means the household's whole income. The engine reads the milestone; this module only says
   * by how much.
   */
  readonly incomeFactor: number;
  /** The year's blended SPENDING_SHARE factor. `1` when none is active. */
  readonly spendingFactor: number;
  /** The one-off lines that landed, for a named `incomeBySource` entry. See `InflowLanding`. */
  readonly inflowLabels: readonly InflowLanding[];
  /**
   * Σ ASSET_CHANGE landing this year, SIGNED — the change to the non-investable half. `0` when
   * none lands.
   */
  readonly assetChange: number;
  /**
   * Σ LIABILITY_CHANGE landing this year WITHOUT terms — a static liability. A line with terms
   * is a ledger loan (`milestoneLoansOf`), not this.
   */
  readonly staticLiabilityChange: number;
  /**
   * Σ OBSERVED_SPEND_OFFSET × months active this year, in the Plan's first-YEAR dollars — the
   * unit of the living base it is taken out of. The engine subtracts it from
   * `baseAnnualSpending` BEFORE creep, the retirement step-down and the spending shares, so it
   * grows, steps down and shares exactly as the spending it cancels would have. `0` when none
   * is active.
   */
  readonly observedSpendOffset: number;

  readonly oneOffSplitOut: number;
}

/**
 * One `ONE_OFF_INFLOW` that landed this year. `monthIndex` is the line's own month
 * (`lineStartMonthIndex`) — read by the engine's sale entries, so a sale is named only when
 * its month falls inside a 12-month window. `shareSale` is present only on a lotted line that
 * sells shares the household holds (`SALE`, `TENDER`, `INSTALLMENT` — an exchange's
 * `CLOSING_CASH` boot is a `SALE` line): its role and lot, so the engine can TAG it.
 * `lineIndex` is the line's index in the row's `costLines` — how the engine finds a TENDER's
 * pay part (the typed entry's `TypedIncomeAmount.tenderLineIndex` names the same line), so
 * only the proceeds less that pay part join the sale.
 */
export interface InflowLanding {
  readonly label: string;
  readonly amount: number;
  readonly monthIndex: number;
  readonly shareSale?: { readonly role: ShareSaleRole; readonly equityLotId: string | null; readonly lineIndex: number };
}

/** The lotted roles that turn shares the household holds into cash. */
export type ShareSaleRole = "SALE" | "TENDER" | "INSTALLMENT";
const SHARE_SALE_ROLES: ReadonlySet<string> = new Set<ShareSaleRole>(["SALE", "TENDER", "INSTALLMENT"]);

/** The share-sale role a lotted inflow line plays, or `null` (an ordinary inflow, or pay). */
function shareSaleRoleOf(line: CostLine): ShareSaleRole | null {
  if (!isLottedLine(line)) return null;
  const role = lotLineRole(line);
  return role != null && SHARE_SALE_ROLES.has(role) ? (role as ShareSaleRole) : null;
}

export function isShareSaleLine(line: CostLine): boolean {
  return shareSaleRoleOf(line) != null;
}

const NO_EFFECT: CostLineYearEffect = {
  oneTimeCost: 0,
  oneTimeWindfall: 0,
  ongoingExpense: 0,
  ongoingIncome: 0,
  incomeFactor: 1,
  spendingFactor: 1,
  inflowLabels: [],
  assetChange: 0,
  staticLiabilityChange: 0,
  observedSpendOffset: 0,
  oneOffSplitOut: 0,
};

/**
 * Apply one milestone's cost lines to one calendar year.
 *
 * `anchorYear` is the year the milestone resolves to — `triggerYear`, or the age-derived year.
 * `null` means the milestone cannot be placed in time at all (no year, no age, or no primary
 * age to measure an age against), in which case it contributes nothing, exactly as the
 * six-field path did.
 *
 * The share factor is a twelve-month average of a product, not a product of averages. A row
 * that halves income for six months of a year multiplies that year by 0.75 — six months at 0.5
 * and six at 1.0 — and two rows that overlap for those six months multiply within each month
 * before the average is taken. Averaging first would let two half-year rows read as one
 * whole-year row.
 */
export function applyCostLinesForYear(
  lines: readonly CostLine[],
  triggerYear: number | null,
  anchorYear: number | null,
  year: number,
  /** Lines this call must not count. They still anchor the base year. */
  exclude?: (line: CostLine) => boolean,

  pricing?: LinePricing,

  splitsThisYear?: readonly { readonly monthIndex: number; readonly kept: number }[],
): CostLineYearEffect {
  if (anchorYear == null || lines.length === 0) return NO_EFFECT;
  const baseYear = milestoneBaseYear(triggerYear, lines);
  if (baseYear == null) return NO_EFFECT;
  // Each line's factor comes from its own price year. A row's lines ONE factor for the year
  // and one for the living base's unit — every line of a row shares its price year, so there
  // is nothing per line to compute.
  const priceYear = pricing == null ? 0 : milestonePriceYear(lines, pricing);
  const rowFactor = linePriceFactor(pricing, priceYear, year);
  const baseUnit = pricing == null ? 1 : linePriceFactor(pricing, priceYear, pricing.currentYear);

  let oneTimeCost = 0;
  let oneTimeWindfall = 0;
  let ongoingExpense = 0;
  let ongoingIncome = 0;
  const inflowLabels: InflowLanding[] = [];
  let assetChange = 0;
  let staticLiabilityChange = 0;
  let observedSpendOffset = 0;
  let oneOffSplitOut = 0;
  /** Per-month products, index 0 = January of `year`. */
  const incomeByMonth = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
  const spendingByMonth = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
  let sawIncomeShare = false;
  let sawSpendingShare = false;

  for (const [lineIndex, line] of lines.entries()) {
    if (isOrphanedLotLine(line) && !isExerciseCostLine(line)) continue;
    if (exclude?.(line)) continue;

    if (line.kind === "LIABILITY_PAYOFF") continue;

    if (line.kind === "ASSET_SPLIT") continue;
    const start = lineStartMonthIndex(line, baseYear, anchorYear);

    const factor = line.nominal === true || (line.kind === "ONE_OFF_COST" && isExerciseCostLine(line)) ? 1 : rowFactor;

    const keptAfter =
      splitsThisYear == null || splitsThisYear.length === 0
        ? 1
        : splitsThisYear.reduce((k, sp) => (sp.monthIndex > start ? k * sp.kept : k), 1);

    if (line.kind === "ASSET_CHANGE" || line.kind === "LIABILITY_CHANGE") {
      if (Math.floor(start / 12) !== year) continue;
      const amount = (line.amount ?? 0) * factor * keptAfter;
      if (amount === 0 || !Number.isFinite(amount)) continue;
      const left = keptAfter === 1 ? 0 : (line.amount ?? 0) * factor * (1 - keptAfter);
      if (line.kind === "ASSET_CHANGE") {
        assetChange += amount;
        oneOffSplitOut += left;
      } else if (line.annualRate == null || line.termMonths == null) {
        staticLiabilityChange += amount;
        oneOffSplitOut -= left;
      }
      continue;
    }

    if (line.kind === "ONE_OFF_COST" || line.kind === "ONE_OFF_INFLOW") {
      if (Math.floor(start / 12) !== year) continue;

      if (line.kind === "ONE_OFF_INFLOW" && payLineCashOf(line) === "DELIVERED") continue;

      if (line.kind === "ONE_OFF_INFLOW" && isBuyerStockRoleLine(line)) continue;
      const amount = (line.amount ?? 0) * factor * keptAfter;
      if (amount === 0) continue;
      const left = keptAfter === 1 ? 0 : (line.amount ?? 0) * factor * (1 - keptAfter);
      if (line.kind === "ONE_OFF_COST") {
        oneTimeCost += amount;
        oneOffSplitOut -= left;
      } else {
        oneOffSplitOut += left;
        oneTimeWindfall += amount;
        const role = shareSaleRoleOf(line);
        inflowLabels.push(
          role == null
            ? { label: line.label, amount, monthIndex: start }
            : { label: line.label, amount, monthIndex: start, shareSale: { role, equityLotId: line.equityLotId ?? null, lineIndex } },
        );
      }
      continue;
    }

    const months = monthsActiveInYear(start, line.runsForMonths, year);
    if (months <= 0) continue;

    if (line.kind === "MONTHLY_EXPENSE") {
      ongoingExpense += (line.amount ?? 0) * months * factor;
      continue;
    }
    if (line.kind === "MONTHLY_INCOME") {
      ongoingIncome += (line.amount ?? 0) * months * factor;
      continue;
    }
    if (line.kind === "OBSERVED_SPEND_OFFSET") {
      // In the living base's unit — the plan's first-year dollars. The base then carries it
      // through creep, step-down and shares.
      observedSpendOffset += (line.amount ?? 0) * months * baseUnit;
      continue;
    }

    // ── The two SHARE kinds ──
    const share = line.share;
    if (share == null || !Number.isFinite(share)) continue;
    const firstMonth = Math.max(0, start - year * 12);
    const target = line.kind === "INCOME_SHARE" ? incomeByMonth : spendingByMonth;
    if (line.kind === "INCOME_SHARE") sawIncomeShare = true;
    else sawSpendingShare = true;
    for (let m = firstMonth; m < Math.min(12, firstMonth + months); m++) {
      target[m] *= share;
    }
  }

  const avg = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / 12;
  return {
    oneTimeCost,
    oneTimeWindfall,
    ongoingExpense,
    ongoingIncome,
    incomeFactor: sawIncomeShare ? avg(incomeByMonth) : 1,
    spendingFactor: sawSpendingShare ? avg(spendingByMonth) : 1,
    inflowLabels,
    assetChange,
    staticLiabilityChange,
    observedSpendOffset,
    oneOffSplitOut,
  };
}

/** A row's lines, summed per kind — For words, never for the plan. */
export interface CostLineTotals {
  readonly oneTimeCost: number | null;
  readonly oneTimeWindfall: number | null;
  readonly monthlyExpenseChange: number | null;
  readonly monthlyIncomeChange: number | null;
  readonly durationMonths: number | null;
}

/** A line's absolute month index (`year × 12 + month − 1`). */
const monthIndexOf = (l: Pick<CostLine, "startsAtYear" | "startsAtMonth">): number => l.startsAtYear * 12 + l.startsAtMonth - 1;
const inForceAt = (l: Pick<CostLine, "startsAtYear" | "startsAtMonth" | "runsForMonths">, at: number): boolean => {
  const start = monthIndexOf(l);
  return start <= at && (l.runsForMonths == null || at < start + l.runsForMonths);
};

/**
 * The peak month of a row's monthly lines: the expense side's largest in-force net
 * (expense − offset) and the income side's largest in-force sum, each by size with its sign
 * kept, over the months a monthly line starts in (a sum can change only there). Lines that all
 * run together → their plain sum.
 */
function peakMonthly(lines: readonly CostLine[]): { expense: number; income: number; net: number } {
  const starts = [...new Set(lines.filter(isMonthlyDollarLine).map(monthIndexOf))];
  let expense = 0;
  let income = 0;
  let net = 0;
  for (const at of starts) {
    let e = 0;
    let i = 0;
    for (const l of lines) {
      if (!isMonthlyDollarLine(l) || !inForceAt(l, at)) continue;
      if (l.kind === "MONTHLY_EXPENSE") e += l.amount ?? 0;
      else if (l.kind === "OBSERVED_SPEND_OFFSET") e -= l.amount ?? 0;
      else i += l.amount ?? 0;
    }
    // by size, the sign kept: a row whose spending falls (an offset larger than its expense)
    // reads its largest fall
    if (Math.abs(e) > Math.abs(expense)) expense = e;
    if (Math.abs(i) > Math.abs(income)) income = i;
    // ONE month's net (income − expense) — never two sides' peaks from different months
    if (Math.abs(i - e) > Math.abs(net)) net = i - e;
  }
  return { expense, income, net };
}

const isMonthlyDollarLine = (l: CostLine): boolean => l.kind === "MONTHLY_EXPENSE" || l.kind === "MONTHLY_INCOME" || l.kind === "OBSERVED_SPEND_OFFSET";

export function monthlyNetPeak(lines: readonly CostLine[]): number | null {
  const live = lines.filter((l) => !isOrphanedLotLine(l) && isMonthlyDollarLine(l));
  if (live.length === 0) return null;
  return peakMonthly(live).net;
}

export function summarizeCostLines(lines: readonly CostLine[]): CostLineTotals {
  const monthlyLines: CostLine[] = [];
  let cost = 0;
  let inflow = 0;
  let duration: number | null = null;
  let sawMonthly = false;
  let anyForGood = false;
  for (const l of lines) {
    if (isOrphanedLotLine(l)) continue;
    switch (l.kind) {
      case "ONE_OFF_COST":
        cost += l.amount ?? 0;
        break;
      case "ONE_OFF_INFLOW":

        if (payLineCashOf(l) === "DELIVERED") break;

        if (isBuyerStockRoleLine(l)) break;
        inflow += l.amount ?? 0;
        break;
      case "MONTHLY_EXPENSE":
      case "MONTHLY_INCOME":

      case "OBSERVED_SPEND_OFFSET": {
        monthlyLines.push(l);
        sawMonthly = true;
        if (l.runsForMonths == null) anyForGood = true;
        else duration = Math.max(duration ?? 0, l.runsForMonths);
        break;
      }
      default:

        break;
    }
  }
  // The peak month, never a sum of lines that do not run together
  const peak = peakMonthly(monthlyLines);
  const expense = peak.expense;
  const income = peak.income;
  return {
    oneTimeCost: cost === 0 ? null : cost,
    oneTimeWindfall: inflow === 0 ? null : inflow,
    monthlyExpenseChange: expense === 0 ? null : expense,
    monthlyIncomeChange: income === 0 ? null : income,
    durationMonths: !sawMonthly || anyForGood ? null : duration,
  };
}

/** The inverse: the lines a legacy six-field shape means, anchored at January of `year`. */
export function costLinesFromImpact(
  impact: {
    readonly oneTimeCost?: number | null;
    readonly oneTimeWindfall?: number | null;
    readonly monthlyExpenseChange?: number | null;
    readonly monthlyIncomeChange?: number | null;
    readonly durationMonths?: number | null;
  },
  year: number,
  month = 1,
): CostLine[] {
  const lines: CostLine[] = [];
  const push = (
    kind: CostLineKind,
    label: string,
    amount: number | null | undefined,
    runsForMonths: number | null,
  ): void => {
    if (amount == null || amount === 0 || !Number.isFinite(amount)) return;
    lines.push({
      kind,
      label,
      amount,
      share: null,
      startsAtYear: year,
      startsAtMonth: month,
      runsForMonths,
      });
  };
  push("ONE_OFF_COST", "Up-front cost", impact.oneTimeCost, null);
  push("ONE_OFF_INFLOW", "Money in", impact.oneTimeWindfall, null);
  push("MONTHLY_EXPENSE", "Each month", impact.monthlyExpenseChange, impact.durationMonths ?? null);
  push("MONTHLY_INCOME", "Each month", impact.monthlyIncomeChange, impact.durationMonths ?? null);
  return lines.map((l, i) => ({ ...l, sortOrder: i }) as CostLine);
}

export function milestoneFromImpact<T extends LegacyImpactMilestone>(
  m: T,
): Omit<T, keyof LegacyImpactShape> & {
  costLines: CostLine[];
  anchor: MilestoneAnchor;
} {
  const {
    oneTimeCost,
    oneTimeWindfall,
    monthlyExpenseChange,
    monthlyIncomeChange,
    durationMonths,
    assetChange,
    liabilityChange,
    ...rest
  } = m;
  const anchorYear =
    m.triggerYear ?? (m.costLinesYear as number | undefined) ?? new Date().getFullYear();
  return {
    ...(rest as Omit<T, keyof LegacyImpactShape>),

    anchor:
      (m.anchor as MilestoneAnchor | undefined) ??
      anchorForTriggers({
        type: typeof m.type === "string" ? m.type : "",
        triggerYear: m.triggerYear,
        triggerAge: typeof m.triggerAge === "number" ? m.triggerAge : null,
      }),
    costLines: [
      ...costLinesFromImpact(
        {
          oneTimeCost,
          oneTimeWindfall,
          monthlyExpenseChange,
          monthlyIncomeChange,
          durationMonths,
        },
        anchorYear,
      ),

      ...balanceSheetLine("ASSET_CHANGE", "Asset", assetChange, anchorYear),
      ...balanceSheetLine("LIABILITY_CHANGE", "Liability", liabilityChange, anchorYear),
    ].map((l, i) => ({ ...l, sortOrder: i }) as CostLine),
  };
}

function balanceSheetLine(
  kind: "ASSET_CHANGE" | "LIABILITY_CHANGE",
  label: string,
  amount: number | null | undefined,
  year: number,
): CostLine[] {
  if (amount == null || amount === 0 || !Number.isFinite(amount)) return [];
  return [{ kind, label, amount, share: null, startsAtYear: year, startsAtMonth: 1, runsForMonths: null }];
}

interface LegacyImpactShape {
  oneTimeCost?: number | null;
  oneTimeWindfall?: number | null;
  monthlyExpenseChange?: number | null;
  monthlyIncomeChange?: number | null;
  durationMonths?: number | null;
  assetChange?: number | null;
  liabilityChange?: number | null;
  /** Only read when `triggerYear` is null — an age-anchored row's base year. */
  costLinesYear?: number;
}

/**
 * The index signature is deliberate. A milestone literal at a call site carries `name`,
 * `type`, `milestoneId`, `memberId` and whatever else its caller needs; without it
 * TypeScript's excess-property check on a FRESH object literal rejects every one of them
 * against a constraint that only names the legacy money fields. The generic `T` is what
 * preserves those keys on the way out — the index signature only widens what may go IN.
 */
type LegacyImpactMilestone = LegacyImpactShape & {
  triggerYear: number | null;
  [key: string]: unknown;
};

/**
 * The first YEAR a row's money is active. A row's *without it / with it* is measured in this
 * year: a baby in 2027 read *$8,953 left this year* twice, because year one does not contain
 * it.
 */
export function firstActiveYearOfLines(
  lines: readonly {
    readonly kind: CostLineKind;
    readonly amount: number | null;
    readonly startMonthIndex: number;
    readonly runsForMonths: number | null;

    readonly namesLot?: boolean;
    readonly equityLotId?: string | null;
  }[],
  currentYear: number,
): number | null {
  let first: number | null = null;
  for (const l of lines) {
    if (l.amount == null || l.amount === 0) continue;

    if (isOrphanedLotLine(l)) continue;
    let year: number | null = null;
    if (l.kind === "ONE_OFF_COST" || l.kind === "ONE_OFF_INFLOW") {
      const y = Math.floor(l.startMonthIndex / 12);
      year = y >= currentYear ? y : null;
    } else if (l.kind === "MONTHLY_EXPENSE" || l.kind === "MONTHLY_INCOME" || l.kind === "OBSERVED_SPEND_OFFSET") {
      const end = l.runsForMonths == null ? Number.POSITIVE_INFINITY : l.startMonthIndex + l.runsForMonths;
      if (end > currentYear * 12) year = Math.max(currentYear, Math.floor(l.startMonthIndex / 12));
    }
    if (year != null && (first == null || year < first)) first = year;
  }
  return first;
}
