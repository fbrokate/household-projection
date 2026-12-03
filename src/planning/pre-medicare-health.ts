/**
 * THE PRE-65 HEALTH LINE — the bridge years' cover, carried at 100%.
 *
 * ── The defect it closes ───────────────────────────────────────────────────── Health cover
 * lives only INSIDE spending. At retirement the engine steps the whole of spending down
 * (`retirementSpendingPct`, then any stage's share), so the premium is cut to ~68% in exactly
 * the years nobody's employer pays it and Medicare has not started. The bridge years were
 * understated.
 *
 * ── The rule ───────────────────────────────────────────────────────────────── From the year
 * the household's step-down starts to the year each adult turns 65, that adult's share of
 * today's observed premium is carved out of the stepped-down base and carried at 100% (today's
 * money, grown as spending grows). From the year they turn 65 the base behaves exactly as
 * before: Medicare premiums and IRMAA are NOT this module.
 */

/** The paystub deductions that are health cover — `medical_employee`, dental, vision. */
export const HEALTH_PREMIUM_DEDUCTION_KEYS: ReadonlySet<string> = new Set(["medical_employee", "dental_employee", "vision_employee"]);

/** Medicare's age — the line ends in the year each adult reaches it. */
export const MEDICARE_AGE = 65;

/** How an adult covers health before 65 — the answer's four arms. */
export type PreMedicareCover = "WORK" | "PARTNER" | "MARKETPLACE" | "PAID_TODAY";

/** Where the answer came from — `SET` only when the household answered. */
export type PreMedicareProvenance = "SET" | "DEFAULT";

/** One adult's observed share of today's premium, monthly, today's dollars. */
export interface PremiumShare {
  readonly memberId: string;
  readonly monthly: number;

  readonly attribution: "OWNER" | "EQUAL";
}

export interface PreMedicareAdult {
  readonly memberId: string;
  /** Age in the plan's first year; `null` when no date of birth (no line — no 65 to end at). */
  readonly currentAge: number | null;
  /** The age this adult stops working (the plan's own `retirementAge`). */
  readonly retirementAge: number;
}

export type PreMedicareSource = PreMedicareCover;

export interface PreMedicareSpan {
  readonly memberId: string;
  /** Today's share, monthly, today's dollars — the figure carried at 100%. */
  readonly monthlyToday: number;
  readonly attribution: PremiumShare["attribution"];
  /** The first year this adult has stopped (the plan's first year if already stopped). */
  readonly fromYear: number;
  /**
   * The first year the engine CARRIES it at 100% — the household's step-down year (every adult
   * stopped), or later. Before it, spending is not stepped down, so the premium already rides
   * at 100% inside it. `null` when the step- down never comes before this adult's 65th year
   * (nothing is carved out).
   */
  readonly carriedFromYear: number | null;
  /** The year this adult turns 65 — EXCLUSIVE: from it the base behaves as before. */
  readonly untilYear: number;
  readonly provenance: PreMedicareProvenance;
  /**
   * The source of each year in [fromYear, untilYear), in order — the line says which years are
   * which.
   */
  readonly sourceByYear: readonly { readonly year: number; readonly source: PreMedicareSource }[];
}

export interface PreMedicareHealthLine {
  readonly spans: readonly PreMedicareSpan[];
}

export interface PreMedicareHealthArgs {
  readonly currentYear: number;
  /**
   * The first calendar year the household's step-down applies (every adult stopped) — the
   * engine's own transition. `null` when it never happens inside the plan, or the household
   * was retired at the plan's start (no transition: its spending is already its retirement
   * spending, premium included).
   */
  readonly stepDownStartYear: number | null;
  readonly adults: readonly PreMedicareAdult[];
  readonly shares: readonly PremiumShare[];
  /** The answer per adult, when one is stored. Absent → DEFAULT. */
  readonly covers?: Readonly<Record<string, PreMedicareCover>>;
}

export function preMedicareHealthLine(a: PreMedicareHealthArgs): PreMedicareHealthLine {
  const spans: PreMedicareSpan[] = [];
  for (const adult of a.adults) {
    if (adult.currentAge == null) continue;
    const share = a.shares.find((s) => s.memberId === adult.memberId);
    if (share == null || !(share.monthly > 0)) continue;
    const untilYear = a.currentYear + (MEDICARE_AGE - adult.currentAge);
    const fromYear = Math.max(a.currentYear, a.currentYear + (adult.retirementAge - adult.currentAge));
    if (untilYear <= fromYear) continue;
    const carried =
      a.stepDownStartYear == null ? null : Math.max(fromYear, a.stepDownStartYear);
    const answer = a.covers?.[adult.memberId];
    spans.push({
      memberId: adult.memberId,
      monthlyToday: share.monthly,
      attribution: share.attribution,
      fromYear,
      carriedFromYear: carried != null && carried < untilYear ? carried : null,
      untilYear,
      provenance: answer == null ? "DEFAULT" : "SET",
      sourceByYear: sourcesFor(adult, a, answer ?? "PAID_TODAY", fromYear, untilYear),
    });
  }
  return { spans };
}

/**
 * PARTNER: the years another adult is still working are on that adult's plan; the rest fall
 * back to today's share as PAID_TODAY. Every other answer names itself for every year.
 */
function sourcesFor(
  adult: PreMedicareAdult,
  a: PreMedicareHealthArgs,
  answer: PreMedicareCover,
  fromYear: number,
  untilYear: number,
): { year: number; source: PreMedicareSource }[] {
  const out: { year: number; source: PreMedicareSource }[] = [];
  for (let year = fromYear; year < untilYear; year++) {
    if (answer !== "PARTNER") {
      out.push({ year, source: answer });
      continue;
    }
    const partnerWorking = a.adults.some(
      (o) =>
        o.memberId !== adult.memberId &&
        o.currentAge != null &&
        o.currentAge + (year - a.currentYear) < o.retirementAge,
    );
    out.push({ year, source: partnerWorking ? "PARTNER" : "PAID_TODAY" });
  }
  return out;
}

/** One adult as the engine sees them in a year. */
export interface PreMedicareAdultYear {
  readonly memberId: string;
  /** Age this year; `null` with no date of birth (no 65 to end at — no line). */
  readonly age: number | null;
  /** The engine's own retired flag for this adult this year (`retiredByMember`). */
  readonly retired: boolean;
}

/**
 * The engine's read — today's-dollars ANNUAL premium this line carries at 100% in a year: the
 * sum of the shares of the adults who have stopped and are under 65 this year. The engine
 * applies it only in a step-down year (`stepDown < 1`), multiplied by the year's spending
 * growth and by `(1 − the year's retired factor)` — the part of the premium the step-down and
 * any stage took away, put back. In any other year that factor is 1 and nothing moves, so this
 * read cannot touch a plan with no step-down.
 */
export function preMedicareAnnualInYear(
  shares: readonly PremiumShare[],
  adults: readonly PreMedicareAdultYear[],
): number {
  let total = 0;
  for (const adult of adults) {
    if (!adult.retired || adult.age == null || adult.age >= MEDICARE_AGE) continue;
    const share = shares.find((s) => s.memberId === adult.memberId);
    if (share != null && share.monthly > 0) total += share.monthly * 12;
  }
  return total;
}

export type PremiumBasis = "OBSERVED_SPEND" | "PAYROLL_DEDUCTED" | "NONE_SEEN";

export function premiumBasisByAdult(
  adultIds: readonly string[],
  shares: readonly PremiumShare[],
  payrollDeductedMemberIds: ReadonlySet<string>,
): Readonly<Record<string, PremiumBasis>> {
  const out: Record<string, PremiumBasis> = {};
  for (const id of adultIds) {
    const share = shares.find((s) => s.memberId === id);
    out[id] =
      share != null && share.monthly > 0
        ? "OBSERVED_SPEND"
        : payrollDeductedMemberIds.has(id)
          ? "PAYROLL_DEDUCTED"
          : "NONE_SEEN";
  }
  return out;
}

/** The share per adult. */
export function premiumSharesOf(
  adultIds: readonly string[],
  byOwner: ReadonlyMap<string | null, number>,
): PremiumShare[] {
  if (adultIds.length === 0) return [];
  const owned = new Map<string, number>();
  let unowned = 0;
  for (const [owner, monthly] of byOwner) {
    if (!(monthly > 0)) continue;
    if (owner != null && adultIds.includes(owner)) owned.set(owner, (owned.get(owner) ?? 0) + monthly);
    else unowned += monthly;
  }
  const equal = unowned / adultIds.length;
  const out: PremiumShare[] = [];
  for (const id of adultIds) {
    const own = owned.get(id) ?? 0;
    const monthly = own + equal;
    if (!(monthly > 0)) continue;
    out.push({ memberId: id, monthly, attribution: own > 0 ? "OWNER" : "EQUAL" });
  }
  return out;
}
