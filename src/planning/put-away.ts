/** What goes in a month — ONE PRODUCER. */

export type PutAwayScope =
  /** Own deferrals only — the interim (no match stream in the engine). */
  | "EMPLOYEE_ONLY"
  /** Own deferrals + the employer's contributions — the scope of record. */
  | "WITH_MATCH";

/**
 * SUNSET: flips to `"WITH_MATCH"` the day the engine carries an employer-match deposit stream.
 */
export const PUT_AWAY_SCOPE_INTERIM: PutAwayScope = "EMPLOYEE_ONLY";

/** The two halves of a monthly put-away figure. `employer: null` = not known. */
export interface PutAwayHalves {
  readonly employee: number;
  readonly employer: number | null;
}

export interface PutAwayInput {
  /** The engine's FIRST year's deposits into the retirement pools, dollars a YEAR. */
  readonly planYearOne: { readonly taxDeferred: number; readonly taxExempt: number } | null;
  /**
   * What the paystubs show, dollars a MONTH (`payrollDeferralsFromPaystubs`), `null` when no
   * paystub is on file. The employer half is `null` until a match is read.
   */
  readonly observedMonthly: PutAwayHalves | null;
  readonly scope?: PutAwayScope;
}

export interface PutAway {
  readonly scope: PutAwayScope;

  readonly plan: (PutAwayHalves & { readonly monthly: number; readonly basis: "PLAN_YEAR_ONE" }) | null;
  /** The cross-check (never printed beside the plan's). */
  readonly observed: (PutAwayHalves & { readonly monthly: number; readonly basis: "PAYSTUBS" }) | null;
  /** `true` within tolerance; `false` → the ask fires; `null` when either side is missing. */
  readonly agree: boolean | null;
  /** The tolerance a month: max($50, 5% of the plan). */
  readonly tolerance: number | null;
}

const cents = (x: number): number => Math.round(x * 100) / 100;

export function putAwayTolerance(planMonthly: number): number {
  return Math.max(50, 0.05 * Math.abs(planMonthly));
}

/** The one answer — the plan's put-away, the observed cross-check, and whether they agree. */
export function putAwayOf(i: PutAwayInput): PutAway {
  const scope = i.scope ?? PUT_AWAY_SCOPE_INTERIM;
  const sum = (h: PutAwayHalves): number =>
    scope === "WITH_MATCH" ? h.employee + (h.employer ?? 0) : h.employee;

  const plan =
    i.planYearOne == null
      ? null
      : (() => {
          // The engine has no employer stream: every plan dollar is the household's own. STAYS
          // on the UNCUT `savedByDestination`: these are the plan's real deposits, a sale's
          // included — not saving.
          const halves: PutAwayHalves = {
            employee: cents((i.planYearOne.taxDeferred + i.planYearOne.taxExempt) / 12),
            employer: null,
          };
          return { ...halves, monthly: cents(sum(halves)), basis: "PLAN_YEAR_ONE" as const };
        })();
  const observed =
    i.observedMonthly == null
      ? null
      : { ...i.observedMonthly, monthly: cents(sum(i.observedMonthly)), basis: "PAYSTUBS" as const };

  if (plan == null || observed == null) return { scope, plan, observed, agree: null, tolerance: plan == null ? null : putAwayTolerance(plan.monthly) };
  const tolerance = putAwayTolerance(plan.monthly);
  // Two scopes are never compared. With the match IN, a side that carries no employer half is
  // a different scope from one that does — the plan's half is `null` until the engine has a
  // match stream — so the comparison is refused (`agree: null`), never run one-sided. Under
  // the interim scope neither side counts the match.
  if (scope === "WITH_MATCH" && (plan.employer == null || observed.employer == null)) {
    return { scope, plan, observed, agree: null, tolerance };
  }
  return { scope, plan, observed, agree: Math.abs(plan.monthly - observed.monthly) <= tolerance, tolerance };
}
