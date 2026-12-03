/** What one earner earns in one YEAR — The engine's own arm, extracted. */

/** Pay read off bank deposits rather than stated. */
const OBSERVED_RUNG = "BANK_OBSERVED";

/**
 * One income source, structurally. `ProjectionIncomeSource` satisfies it, and so does a row
 * read straight off `IncomeSource`.
 */
export interface EarnedIncomeSource {
  /**
   * The `IncomeSource` row's id — what a work change's raise names. Optional only for callers
   * that hand-assemble a member with no stored sources.
   */
  readonly id?: string;
  readonly label: string;
  /** The tax type the engine classifies the money under (`classifyIncome`). */
  readonly type: string;
  readonly annualAmount: number;
  readonly growthRate: number;
  readonly annualBonus: number;
  readonly startYear: number | null;
  readonly endYear: number | null;
  readonly amountByYear: Readonly<Record<string, number>>;
  readonly stopsAtRetirement: boolean;
  /** GROSS or Box 1 wages. Absent = GROSS. */
  readonly wageBasis?: "GROSS" | "BOX1";
  /**
   * The month the amount is as of — `IncomeSource.sourceDate` as `year × 12 + month − 1`
   * (`amountAsOfMonthIndex`). A raise that fired on or before it is already in `annualAmount`
   * and is not added again (`foldEffect`).
   */
  readonly amountAsOfMonthIndex?: number | null;
}

/**
 * What date an income amount is as of — One rule, every writer. `IncomeSource.sourceDate`
 * means *the date the amount is as of*.
 *
 *   · a PAYSTUB → its pay period's END — the pay it states is the pay then;
 *   · a TAX_RETURN → December 31 of the TAX YEAR — its wages are that year's
 *     (a 2025 return filed in April 2026 cannot contain a January 2026 raise);
 *   · BANK_OBSERVED → the newest deposit it was read from;
 *   · a row derived from a COMPENSATION RECORD → that record's `effectiveDate`
 *     — the date the household said the figure takes effect. A
 *     record entered today for a salary effective last March states March's pay,
 *     and dating it today would swallow a raise dated in between;
 *   · anything typed → the moment it was typed.
 *
 * Every writer calls this on create AND whenever the amount changes, so the date moves with
 * the amount.
 */
export function amountAsOfDate(p: {
  readonly sourceType: string | null | undefined;
  readonly paystubPeriodEnd?: Date | null;
  readonly taxYear?: number | null;
  /** `CompensationRecord.effectiveDate`, where the amount came from one (R-d). */
  readonly recordEffectiveDate?: Date | null;

  readonly observedThrough?: Date | null;
  readonly writtenAt: Date;
}): Date {
  if (p.sourceType === "PAYSTUB" && p.paystubPeriodEnd != null) return p.paystubPeriodEnd;

  if (p.sourceType === OBSERVED_RUNG && p.observedThrough != null) return p.observedThrough;
  if (p.sourceType === "TAX_RETURN" && p.taxYear != null) return new Date(Date.UTC(p.taxYear, 11, 31));
  if (p.recordEffectiveDate != null) return p.recordEffectiveDate;
  return p.writtenAt;
}

/** `IncomeSource.sourceDate` → the month index the arm compares a raise with (UTC). */
export function amountAsOfMonthIndex(sourceDate: Date | null | undefined): number | null {
  if (sourceDate == null || Number.isNaN(sourceDate.getTime())) return null;
  return sourceDate.getUTCFullYear() * 12 + sourceDate.getUTCMonth();
}

/** One earner, structurally. `ProjectionMember` satisfies it. */
export interface EarnedIncomeMember {
  /** Legacy single-source fields — read only when `incomeSources` is empty. */
  readonly currentAnnualSalary: number;
  readonly salaryGrowthRate: number;
  readonly annualBonusEstimate: number;
  readonly salaryByYear: Readonly<Record<string, number>>;
  readonly incomeSources: readonly EarnedIncomeSource[];
}

/** Where in the run the question is being asked. */
export interface EarnedIncomeAt {
  /** The calendar year. */
  readonly year: number;
  /**
   * The engine's own loop index `i` — 0 in the plan's first year. It is a SEPARATE argument
   * from `year` because the two are not the same fact: a source with a `startYear` compounds
   * from THAT year, everything else compounds from the start of the run, and `i` never goes
   * negative.
   */
  readonly yearIndex: number;
  /** Has this member reached their own `retirementAge` in this year? */
  readonly isRetired: boolean;
  /**
   * The INCOME_SHARE product for this member — household-wide shares times their own. `1`
   * where nothing applies. It multiplies the SOURCE, before any dollar line and before the tax
   * bucket, which is the one thing a second implementation would get wrong.
   */
  readonly shareOfEarned: number;
  /**
   * The raises that fold into this member's sources. A work change's MONTHLY_INCOME line names
   * the source it changes; it is paid as part of that source — see `FoldedRaise`. Absent =
   * none.
   */
  readonly folds?: readonly FoldedRaise[];
}

/**
 * A raise folded into its source.
 *
 * A `MONTHLY_INCOME` line on a work-change row (`WORK_TYPES`) that names the owner's
 * `IncomeSource`.
 */
export interface FoldedRaise {
  readonly incomeSourceId: string;
  /** The row's name — the entry's label. */
  readonly label: string;
  readonly milestoneId?: string;
  /** Gross pay a month, in the start year's dollars. */
  readonly monthlyAmount: number;
  /** The month the plan fires it in, as `year × 12 + month − 1`. */
  readonly startMonthIndex: number;
  /** `null` = for good. */
  readonly runsForMonths: number | null;
}

/**
 * Which income stops when its earner retires — ONE RULE. A W-2 salary stops when the earner
 * does; everything else — a pension, a rent, self-employment, investment income — keeps
 * running.
 */
export function stopsAtRetirementFor(type: string | null | undefined): boolean {
  return type === "W2_SALARY";
}

/**
 * The source types a raise can change — wages and self-employment. A pension, a rental or
 * investment income is not what a work change changes. `goals_d3_expand` backfills with the
 * same set.
 */
export const EARNED_SOURCE_TYPES: ReadonlySet<string> = new Set([
  "W2_SALARY",
  "SELF_EMPLOYMENT",
  "SIDE_BUSINESS",
]);

/** What a folded raise does to its source, given the date the source's Amount is as of. */
export function foldEffect(
  fold: Pick<FoldedRaise, "startMonthIndex" | "runsForMonths">,
  source: Pick<EarnedIncomeSource, "amountAsOfMonthIndex">,
): { readonly fromMonthIndex: number; readonly runsForMonths: number | null; readonly sign: 1 | -1 } | null {
  const asOf = source.amountAsOfMonthIndex;
  if (asOf == null || fold.startMonthIndex > asOf) {
    return { fromMonthIndex: fold.startMonthIndex, runsForMonths: fold.runsForMonths, sign: 1 };
  }
  if (fold.runsForMonths == null) return null;
  const end = fold.startMonthIndex + fold.runsForMonths;
  // Running in the as-of month ⇔ `end > asOf`; ended before it ⇒ never in the amount.
  if (end <= asOf) return null;
  return { fromMonthIndex: end, runsForMonths: null, sign: -1 };
}

/**
 * The source a raise folds into when nobody has picked one: the owner's FIRST earned source,
 * in the order handed — the `goals_d3_expand` backfill rule, for the add flow's default.
 * `null` when the owner has no earned source (the write path then refuses).
 */
export function defaultRaiseSourceId(
  sources: readonly Pick<EarnedIncomeSource, "id" | "type">[],
): string | null {
  return sources.find((s) => s.id != null && EARNED_SOURCE_TYPES.has(s.type))?.id ?? null;
}

/**
 * The raise's ANNUAL RATE in `year` — twelve months of it, compounded at the source's growth
 * from its start year.
 */
export function foldedRaiseAnnualRate(
  fold: Pick<FoldedRaise, "monthlyAmount" | "startMonthIndex">,
  source: Pick<EarnedIncomeSource, "growthRate">,
  year: number,
): number {
  const startYear = Math.floor(fold.startMonthIndex / 12);
  return fold.monthlyAmount * 12 * Math.pow(1 + source.growthRate, Math.max(0, year - startYear));
}

export function foldedRaiseRateOnSource(
  member: Pick<EarnedIncomeMember, "incomeSources">,
  fold: Pick<FoldedRaise, "incomeSourceId" | "monthlyAmount" | "startMonthIndex" | "runsForMonths">,
  monthIndex: number,
): number {
  const year = Math.floor(monthIndex / 12);
  const source = member.incomeSources.find((s) => s.id != null && s.id === fold.incomeSourceId);
  if (source == null) return 0;
  if (source.startYear != null && year < source.startYear) return 0;
  if (source.endYear != null && year > source.endYear) return 0;
  if (source.amountByYear[String(year)] !== undefined) return 0;

  const effect = foldEffect(fold, source);
  if (effect == null) return 0;
  if (monthIndex < effect.fromMonthIndex) return 0;
  if (effect.runsForMonths != null && monthIndex >= effect.fromMonthIndex + effect.runsForMonths) return 0;
  return effect.sign * foldedRaiseAnnualRate(fold, source, year);
}

/** How many months of `[start, start + duration)` fall inside calendar `year`. */
function foldMonthsInYear(fold: Pick<FoldedRaise, "startMonthIndex" | "runsForMonths">, year: number): number {
  const from = Math.max(year * 12, fold.startMonthIndex);
  const to = Math.min(
    year * 12 + 12,
    fold.runsForMonths == null ? Number.POSITIVE_INFINITY : fold.startMonthIndex + fold.runsForMonths,
  );
  return Math.max(0, to - from);
}

/** One line of earned income for one member in one year. */
export interface EarnedIncomeEntry {
  readonly label: string;
  /**
   * The source's tax `type`, or `null` on the legacy arm — which the engine treats as W-2
   * wages by definition, not by a type string it does not have.
   */
  readonly sourceType: string | null;
  readonly amount: number;
  /** Set on a folded raise's entry: the row it came from. */
  readonly milestoneId?: string;
  /**
   * The source's wage basis; a folded raise carries its source's. Absent = GROSS (every legacy
   * entry, every source that did not say).
   */
  readonly wageBasis?: "GROSS" | "BOX1";
}

/**
 * The engine's member-income arm, for one member and one YEAR.
 *
 * Returns one entry per income source live in `year` (or one legacy entry, or none). The
 * caller sums them, pushes them into `incomeBySource`, and classifies them — which is exactly
 * what the engine's year loop now does with the return value.
 */
export function earnedIncomeForYear(
  member: EarnedIncomeMember,
  at: EarnedIncomeAt,
): EarnedIncomeEntry[] {
  const { year, yearIndex, isRetired, shareOfEarned } = at;
  const yearStr = String(year);
  const out: EarnedIncomeEntry[] = [];

  if (member.incomeSources.length > 0) {
    // ── Multi-source mode ──
    for (const source of member.incomeSources) {
      if (source.startYear != null && year < source.startYear) continue;
      if (source.endYear != null && year > source.endYear) continue;
      if (source.stopsAtRetirement && isRetired) continue;

      const yearsActive =
        source.startYear != null ? Math.max(0, year - source.startYear) : yearIndex;

      let sourceAmount = 0;
      if (source.amountByYear[yearStr] !== undefined) {
        sourceAmount = source.amountByYear[yearStr];
      } else {
        sourceAmount = source.annualAmount * Math.pow(1 + source.growthRate, yearsActive);
      }

      if (source.annualBonus > 0) {
        sourceAmount += source.annualBonus * Math.pow(1 + source.growthRate, yearsActive);
      }
      // The base, multiplied — BEFORE this year's dollar lines (the ordering rule in
      // `cost-lines.ts`) and before the tax bucket sees it.
      sourceAmount *= shareOfEarned;

      out.push({
        label: source.label,
        sourceType: source.type,
        amount: sourceAmount,
        ...(source.wageBasis === "BOX1" ? { wageBasis: "BOX1" as const } : {}),
      });

      if (at.folds == null || source.id == null || isRetired) continue;
      if (source.amountByYear[yearStr] !== undefined) continue;
      for (const fold of at.folds) {
        if (fold.incomeSourceId !== source.id) continue;

        const effect = foldEffect(fold, source);
        if (effect == null) continue;
        const months = foldMonthsInYear(
          { startMonthIndex: effect.fromMonthIndex, runsForMonths: effect.runsForMonths },
          year,
        );
        if (months <= 0) continue;
        out.push({
          label: fold.label,
          sourceType: source.type,
          amount: ((effect.sign * foldedRaiseAnnualRate(fold, source, year) * months) / 12) * shareOfEarned,
          ...(fold.milestoneId != null ? { milestoneId: fold.milestoneId } : {}),
          ...(source.wageBasis === "BOX1" ? { wageBasis: "BOX1" as const } : {}),
        });
      }
    }
    return out;
  }

  // ── Legacy single-source fallback ──
  if (isRetired) return out;

  let legacyAmount = 0;
  if (member.salaryByYear[yearStr] !== undefined) {
    legacyAmount = member.salaryByYear[yearStr];
  } else {
    legacyAmount = member.currentAnnualSalary * Math.pow(1 + member.salaryGrowthRate, yearIndex);
  }
  legacyAmount += member.annualBonusEstimate * Math.pow(1 + member.salaryGrowthRate, yearIndex);
  legacyAmount *= shareOfEarned;

  out.push({ label: "W2 Salary", sourceType: null, amount: legacyAmount });
  return out;
}

/**
 * The same, summed — what this earner brings in from work in `year`, before any dollar cost
 * line.
 */
export function earnedIncomeTotalForYear(
  member: EarnedIncomeMember,
  at: EarnedIncomeAt,
): number {
  return earnedIncomeForYear(member, at).reduce((s, e) => s + e.amount, 0);
}
