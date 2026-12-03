/**
 * A member's social security benefit in a YEAR — The one producer.
 *
 * Spousal and survivor live here too: a married member's spousal excess
 * (`spousalExcessInYear`, inside the base plan through `memberBenefitInYear`) and the
 * widow(er)'s benefit on the survivor ARM (`survivorBenefitInYear`, `survivorArm` — never the
 * base). Their sources are cited at the section below.
 */

export const SOCIAL_SECURITY_MILESTONE_TYPE = "SOCIAL_SECURITY";

/** Full retirement age for everyone born 1960 or later (SSA). */
export const SS_FULL_RETIREMENT_AGE = 67;
/** Earliest claiming age — and the eligibility year COLAs apply from. */
export const SS_ELIGIBILITY_AGE = 62;
/** The latest age delayed-retirement credits accrue to. */
export const SS_MAX_CREDIT_AGE = 70;
/** The age whose national average wage indexes the earnings record. */
export const SS_WAGE_INDEXING_AGE = 60;

/**
 * The real-wage differential — Sourced, not chosen.
 *
 * The 2025 OASDI Trustees Report, intermediate assumptions (Alternative II): the real-wage
 * differential — the annual increase in the average OASDI covered wage less the annual
 * increase in the CPI-W — averages 1.13 percentage points over the ultimate period (the last
 * 65 years of the 75-year projection period). *The Long-Range Economic Assumptions for the
 * 2025 Trustees Report*, SSA Office of the Chief Actuary.
 */
export const SOURCED_REAL_WAGE_DIFFERENTIAL: Readonly<{
  rate: number;
  source: string;
  vintage: string;
}> = Object.freeze({
  rate: 0.0113,
  source:
    "OASDI Trustees Report, intermediate (Alternative II) — average real-wage differential over the ultimate period, 1.13 percentage points",
  vintage: "2025 Trustees Report",
});

/**
 * The actuarial factor for claiming at `claimingAge` against a full-retirement- age benefit
 * (SSA): 5/9 of 1% a month for the first 36 months early, 5/12 of 1% a month beyond; 2/3 of 1%
 * a month (8% a year) of delayed credit to 70. Unrounded.
 *
 * Clamped to the ages at which a benefit exists. Retirement benefits cannot be claimed before
 * `SS_ELIGIBILITY_AGE` and delayed credits stop accruing at `SS_MAX_CREDIT_AGE`, so an age
 * outside 62–70 has no factor: the formula would happily extrapolate one (58 → 0.583 of the
 * statement) and hand a household a plausible-looking figure for a claim nobody can make.
 */
export function claimingAgeFactor(claimingAge: number): number {
  const fra = SS_FULL_RETIREMENT_AGE;

  if (!(claimingAge >= SS_ELIGIBILITY_AGE)) return claimingAgeFactor(SS_ELIGIBILITY_AGE);
  if (claimingAge === fra) return 1;
  if (claimingAge < fra) {
    const monthsEarly = (fra - claimingAge) * 12;
    const first36 = Math.min(monthsEarly, 36);
    const beyond36 = Math.max(0, monthsEarly - 36);
    return 1 - ((first36 * 5) / 900 + (beyond36 * 5) / 1200);
  }
  const monthsLate = Math.min((claimingAge - fra) * 12, (SS_MAX_CREDIT_AGE - fra) * 12);
  return 1 + (monthsLate * 2) / 300;
}

/**
 * The benefit at a claiming age, in the statement's own (today's) dollars, rounded to the
 * dollar.
 */
export function benefitAtClaimingAge(statementMonthly: number, claimingAge: number): number {
  return Math.round(statementMonthly * claimingAgeFactor(claimingAge));
}

/**
 * The claim-age figure a SURFACE may show for a member — `null` for one already claiming,
 * whose statement IS the check: neither the actuarial figure nor *what waiting to 70 adds* is
 * a fact about them.
 */
export function claimFiguresFor(m: {
  readonly statementMonthly: number;
  readonly claimingAge: number;
  readonly currentAge: number | null;
}): { readonly atClaim: number | null; readonly at70: number | null } {
  const claimingNow = m.currentAge != null && m.currentAge >= m.claimingAge;
  if (!(m.statementMonthly > 0) || claimingNow) return { atClaim: null, at70: null };
  return {
    atClaim: benefitAtClaimingAge(m.statementMonthly, m.claimingAge),
    at70: m.claimingAge < SS_MAX_CREDIT_AGE ? benefitAtClaimingAge(m.statementMonthly, SS_MAX_CREDIT_AGE) : null,
  };
}

export interface SocialSecurityBenefitArgs {
  /** The statement: monthly benefit at full retirement age, today's dollars. */
  readonly statementMonthly: number;
  readonly claimingAge: number;
  /** The member's age in the plan's first year (`now`). */
  readonly ageNow: number;
  /** Years from `now` — 0 is the plan's first year. */
  readonly yearIndex: number;
  /** The plan's ONE inflation rate (a ratio). It is also the COLA. */
  readonly inflationRate: number;
  /** Defaults to `SOURCED_REAL_WAGE_DIFFERENTIAL`. */
  readonly realWageDifferential?: number;
  /**
   * The share of the promised benefit the plan does not count on (0–1) — REQUIRED.
   *
   * It was optional, and that is the whole hole. The household sets this, and a caller that
   * simply did not mention it was handed the FULL benefit with no error and no warning —
   * silently overriding a setting the household had made.
   */
  readonly benefitReduction: number;
}

/**
 * The member's benefit paid in year `yearIndex`, NOMINAL dollars a YEAR. Zero before the
 * claiming age. See the module note for the construction.
 */
export function socialSecurityBenefitInYear(a: SocialSecurityBenefitArgs): number {
  if (!(a.statementMonthly > 0)) return 0;
  const age = a.ageNow + a.yearIndex;
  if (age < a.claimingAge) return 0;
  const i = a.inflationRate;
  const keep = 1 - a.benefitReduction;

  // Already claiming: the statement is the check they receive today.
  if (a.ageNow >= a.claimingAge) {
    return a.statementMonthly * 12 * Math.pow(1 + i, a.yearIndex) * keep;
  }

  const w = i + (a.realWageDifferential ?? SOURCED_REAL_WAGE_DIFFERENTIAL.rate);
  const wageYears = Math.max(0, Math.min(age, SS_WAGE_INDEXING_AGE) - a.ageNow);
  const colaYears = Math.max(0, age - Math.max(SS_ELIGIBILITY_AGE, a.ageNow));
  return (
    a.statementMonthly *
    claimingAgeFactor(a.claimingAge) *
    12 *
    Math.pow(1 + w, wageYears) *
    Math.pow(1 + i, colaYears) *
    keep
  );
}

/** A spouse's benefit is half the other's full-age benefit (20 CFR 404.333). */
export const SS_SPOUSAL_SHARE = 0.5;
/** The earliest age a widow(er)'s benefit based on age can start (20 CFR 404.410(c)). */
export const SS_SURVIVOR_EARLIEST_AGE = 60;
/** Survivor full retirement age — born 1/2/1962 or later (20 CFR 404.409). */
export const SS_SURVIVOR_FULL_AGE = 67;
/**
 * The widow(er)'s maximum age reduction at 60 (20 CFR 404.410(c)(1)): 84 months × 19/56 of 1%.
 */
export const SS_SURVIVOR_MAX_REDUCTION = 0.285;
/** RIB-LIM: the floor of the limit, as a share of the deceased's PIA (POMS RS 00615.320). */
export const SS_RIB_LIM_SHARE = 0.825;

/**
 * The age factor on a SPOUSE's benefit started at `age` (20 CFR 404.410(b)): 25/36 of 1% a
 * month for the first 36 months early, 5/12 of 1% beyond. 1 at or after full retirement age —
 * and never above 1: no delayed credits on a spousal benefit (404.313(e)(2)). Clamped to 62,
 * the earliest it can start.
 */
export function spousalAgeFactor(age: number): number {
  const a = age >= SS_ELIGIBILITY_AGE ? age : SS_ELIGIBILITY_AGE;
  if (a >= SS_FULL_RETIREMENT_AGE) return 1;
  const monthsEarly = (SS_FULL_RETIREMENT_AGE - a) * 12;
  const first36 = Math.min(monthsEarly, 36);
  const beyond36 = Math.max(0, monthsEarly - 36);
  return 1 - ((first36 * 25) / 3600 + (beyond36 * 5) / 1200);
}

/**
 * The age factor on a WIDOW(ER)'s benefit started at `age` (20 CFR 404.410(c)(1)): months
 * early × .285 ÷ the months from 60 to survivor full retirement age. 1 at or after it. Clamped
 * to 60.
 */
export function survivorAgeFactor(age: number): number {
  const a = age >= SS_SURVIVOR_EARLIEST_AGE ? age : SS_SURVIVOR_EARLIEST_AGE;
  if (a >= SS_SURVIVOR_FULL_AGE) return 1;
  const span = (SS_SURVIVOR_FULL_AGE - SS_SURVIVOR_EARLIEST_AGE) * 12;
  const monthsEarly = (SS_SURVIVOR_FULL_AGE - a) * 12;
  return 1 - (SS_SURVIVOR_MAX_REDUCTION * monthsEarly) / span;
}

/** One member's record, as the producer reads it. */
export interface SocialSecurityRecord {
  /** The statement: monthly benefit at full retirement age, today's dollars. 0 = none stated. */
  readonly statementMonthly: number;
  readonly claimingAge: number;
  /** Age in the plan's first year. */
  readonly ageNow: number;
  /**
   * "NO RECORD" Is an answer, never a blank. An unanswered benefit reaches the engine as 0, so
   * a 0 cannot mean *this member has no earnings record*: read that way, one partner's blank
   * would mint half the other's check. Only an explicit — the *no record* answer PL-actions'
   * store will carry — lets a member with no statement of their own be paid the spousal
   * benefit. A typed seam: nothing writes it today.
   */
  readonly noRecord?: boolean;
}

/** True when the statement IS today's check rather than a full-age figure. */
function claimingAtStart(r: SocialSecurityRecord): boolean {
  return r.ageNow >= r.claimingAge;
}

/**
 * The full-age benefit (the PIA) in year `yearIndex`, NOMINAL dollars a MONTH, before any
 * claim-age factor or the household's haircut — the same construction as
 * `socialSecurityBenefitInYear` (wage-indexed to 60, flat to 62, COLA from 62), WITHOUT the
 * age gate: a spousal excess and a survivor's benefit are read off another person's PIA in
 * years that person may not have claimed in. Only for a record whose statement is a full-age
 * figure (not already claiming at the start).
 */
function indexedFullAgeMonthly(
  r: SocialSecurityRecord,
  yearIndex: number,
  inflationRate: number,
  realWageDifferential: number,
): number {
  const age = r.ageNow + yearIndex;
  const w = inflationRate + realWageDifferential;
  const wageYears = Math.max(0, Math.min(age, SS_WAGE_INDEXING_AGE) - r.ageNow);
  const colaYears = Math.max(0, age - Math.max(SS_ELIGIBILITY_AGE, r.ageNow));
  return r.statementMonthly * Math.pow(1 + w, wageYears) * Math.pow(1 + inflationRate, colaYears);
}

export interface SpousalExcessArgs {
  /** The member who may be paid the excess. */
  readonly member: SocialSecurityRecord;
  /** The spouse on whose record it is paid. */
  readonly spouse: SocialSecurityRecord;
  /** Years from `now` — the year being paid. */
  readonly yearIndex: number;
  readonly inflationRate: number;
  readonly realWageDifferential?: number;
  /** The household's haircut — applied ONCE, here, as on the own benefit. */
  readonly benefitReduction: number;
}

/**
 * The year the spousal excess starts, as the member's AGE: the later of the member's own claim
 * and the age the member is when the spouse claims (the worker must be entitled — 20 CFR
 * 404.330; deemed filing then claims both together). `null` when either statement is not a
 * full-age figure, or the spouse has no record to be paid on.
 */
export function spousalStartAge(member: SocialSecurityRecord, spouse: SocialSecurityRecord): number | null {
  if (!(spouse.statementMonthly > 0)) return null;

  if (!(member.statementMonthly > 0) && member.noRecord !== true) return null;
  if (claimingAtStart(member) || claimingAtStart(spouse)) return null;
  const ageWhenSpouseClaims = member.ageNow + (spouse.claimingAge - spouse.ageNow);
  return Math.max(member.claimingAge, ageWhenSpouseClaims);
}

/**
 * The spousal excess paid to `member` in year `yearIndex`, NOMINAL dollars a YEAR — `max(0, ½
 * × the spouse's full-age benefit − the member's own full-age benefit)`, both indexed by the
 * one construction, × the spousal age factor at the start age (no delayed credits on it), ×
 * the haircut. Zero before the start, and zero whenever half the spouse's figure does not
 * exceed the member's own.
 *
 * The caller adds it to the member's own benefit (`socialSecurityBenefitInYear`); the two
 * together are what the member is paid (20 CFR 404.407(a)).
 */
export function spousalExcessInYear(a: SpousalExcessArgs): number {
  const start = spousalStartAge(a.member, a.spouse);
  if (start == null) return 0;
  const age = a.member.ageNow + a.yearIndex;
  if (age < start) return 0;
  const d = a.realWageDifferential ?? SOURCED_REAL_WAGE_DIFFERENTIAL.rate;
  const half = SS_SPOUSAL_SHARE * indexedFullAgeMonthly(a.spouse, a.yearIndex, a.inflationRate, d);
  const own =
    a.member.statementMonthly > 0 ? indexedFullAgeMonthly(a.member, a.yearIndex, a.inflationRate, d) : 0;
  const excess = Math.max(0, half - own);
  return excess * spousalAgeFactor(start) * 12 * (1 - a.benefitReduction);
}

export interface SurvivorBenefitArgs {
  /** The member who survives. */
  readonly survivor: SocialSecurityRecord;
  /** The member who dies. */
  readonly deceased: SocialSecurityRecord;
  /** Years from `now` of the death (the deceased is paid through that year). */
  readonly deathYearIndex: number;
  readonly yearIndex: number;
  readonly inflationRate: number;
  readonly realWageDifferential?: number;
  readonly benefitReduction: number;
}

/**
 * The deceased's benefit factor the survivor inherits, on the deceased's PIA:
 * claimed before death → as paid (their claim factor, delayed credits
 * included); not claimed and past full age at death → the credits earned to
 * death (404.313(e)(1)); not claimed and younger → the PIA itself.
 */
function deceasedFactor(deceased: SocialSecurityRecord, deathYearIndex: number): number {
  const ageAtDeath = deceased.ageNow + deathYearIndex;
  if (ageAtDeath >= deceased.claimingAge) return claimingAgeFactor(deceased.claimingAge);
  if (ageAtDeath > SS_FULL_RETIREMENT_AGE) return claimingAgeFactor(Math.min(ageAtDeath, SS_MAX_CREDIT_AGE));
  return 1;
}

/**
 * What the survivor is paid in year `yearIndex`, NOMINAL dollars a YEAR, on the survivor ARM —
 * never the base plan, which runs both lives to the horizon. Through the death year: the
 * survivor's own benefit. From the year after: the LARGER of the survivor's own benefit and
 * the widow(er)'s benefit on the deceased's record (404.407(a): the excess over their own is
 * added), which is
 *
 *   the deceased's PIA × their inherited factor (credits in; a claim before
 *   full age leaves at least 82½% of the PIA — RIB-LIM) × the survivor's age
 *   factor at the age the survivor benefit starts (the later of the year after
 *   the death and the survivor's own claim age; 20 CFR 404.410(c)(1)),
 *
 * then capped at RIB-LIM where the deceased took a reduced benefit (POMS RS 00615.320: the
 * larger of the reduced benefit and 82½% of the PIA). The smaller check stops (the caller pays
 * the deceased nothing after the death).
 *
 * A deceased whose statement is already their check (claiming at the start) leaves that check,
 * as paid and indexed from now — their PIA is not on file, so no RIB-LIM floor is built on a
 * guess. Zero before the survivor's claim age.
 */
export function survivorBenefitInYear(a: SurvivorBenefitArgs): number {
  const ownArgs = {
    statementMonthly: a.survivor.statementMonthly,
    claimingAge: a.survivor.claimingAge,
    ageNow: a.survivor.ageNow,
    yearIndex: a.yearIndex,
    inflationRate: a.inflationRate,
    ...(a.realWageDifferential != null ? { realWageDifferential: a.realWageDifferential } : {}),
    benefitReduction: a.benefitReduction,
  };
  const own = socialSecurityBenefitInYear(ownArgs);
  if (a.yearIndex <= a.deathYearIndex) return own;
  const survivorAge = a.survivor.ageNow + a.yearIndex;
  if (survivorAge < a.survivor.claimingAge) return own;
  const d = a.realWageDifferential ?? SOURCED_REAL_WAGE_DIFFERENTIAL.rate;
  const keep = 1 - a.benefitReduction;

  // The age the survivor benefit starts: the later of the year after the death and the
  // survivor's own claim age, never before 60. Its age reduction applies on EITHER branch
  // below.
  const startAge = Math.max(a.survivor.ageNow + a.deathYearIndex + 1, a.survivor.claimingAge, SS_SURVIVOR_EARLIEST_AGE);
  let widowMonthly: number;
  if (claimingAtStart(a.deceased)) {
    // Their statement is their check: as paid, COLA from now, reduced for the survivor's start
    // age.
    widowMonthly =
      a.deceased.statementMonthly * Math.pow(1 + a.inflationRate, a.yearIndex) * survivorAgeFactor(startAge);
  } else {
    const pia = indexedFullAgeMonthly(a.deceased, a.yearIndex, a.inflationRate, d);
    const inherited = deceasedFactor(a.deceased, a.deathYearIndex);
    const base = inherited >= 1 ? pia * inherited : pia;
    widowMonthly = base * survivorAgeFactor(startAge);
    if (inherited < 1) {
      // RIB-LIM — the deceased took a reduced benefit.
      widowMonthly = Math.min(widowMonthly, pia * Math.max(inherited, SS_RIB_LIM_SHARE));
    }
  }
  const widowAnnual = widowMonthly * 12 * keep;
  return Math.max(own, widowAnnual);
}

/** What the engine and the arm pass for one member's year: own + any spousal excess. */
export interface MemberBenefitArgs {
  readonly member: SocialSecurityRecord;
  /**
   * The spouse on whose record an excess may be paid — passed ONLY in a year the household
   * files as married and both are present. `null` otherwise.
   */
  readonly spouse: SocialSecurityRecord | null;
  readonly yearIndex: number;
  readonly inflationRate: number;
  readonly realWageDifferential?: number;
  readonly benefitReduction: number;
}

/**
 * What a member is paid in a YEAR on the base plan, nominal dollars a YEAR — their own benefit
 * (`socialSecurityBenefitInYear`) plus the spousal excess (`spousalExcessInYear`). The
 * engine's one call site and the survivor arm's years before a death both read this, so the
 * arm and the plan cannot disagree about a year in which both are alive.
 */
export function memberBenefitInYear(a: MemberBenefitArgs): number {
  const own = socialSecurityBenefitInYear({
    statementMonthly: a.member.statementMonthly,
    claimingAge: a.member.claimingAge,
    ageNow: a.member.ageNow,
    yearIndex: a.yearIndex,
    inflationRate: a.inflationRate,
    ...(a.realWageDifferential != null ? { realWageDifferential: a.realWageDifferential } : {}),
    benefitReduction: a.benefitReduction,
  });
  if (a.spouse == null) return own;
  return (
    own +
    spousalExcessInYear({
      member: a.member,
      spouse: a.spouse,
      yearIndex: a.yearIndex,
      inflationRate: a.inflationRate,
      ...(a.realWageDifferential != null ? { realWageDifferential: a.realWageDifferential } : {}),
      benefitReduction: a.benefitReduction,
    })
  );
}

/** One year of the survivor arm. */
export interface SurvivorArmYear {
  readonly year: number;
  /** The base plan's checks this year (both alive), nominal a year. */
  readonly base: { readonly survivor: number; readonly deceased: number };
  /**
   * The arm's checks this year: through the death year as the base; after it, the survivor's
   * alone.
   */
  readonly arm: { readonly survivor: number; readonly deceased: number };
}

export interface SurvivorArm {
  readonly survivorMemberId: string;
  readonly deceasedMemberId: string;
  readonly deathYear: number;
  readonly years: readonly SurvivorArmYear[];
  /**
   * WHERE {larger} IS READ: the first year AFTER the death in which the survivor is paid — the
   * survivor's start. A death before the survivor can claim leaves years of $0 first, and *the
   * larger check continues ($0)* would be false.
   */
  readonly survivorStart: { readonly year: number; readonly survivorAnnual: number } | null;
}

export interface SurvivorArmMember extends SocialSecurityRecord {
  readonly memberId: string;
}

/**
 * The survivor arm — BENEFIT ONLY. *If {name} dies first, the larger check continues and the
 * smaller one stops* (`outlook.ss.survivor.v1`; the CFP's toggle) — the two checks by year,
 * from the plan's first year to its last. An ARM, never the base: the plan runs both lives to
 * the horizon, and nothing in the engine reads this.
 *
 * Not this arm: the full-plan arm — pay stopping, single brackets from the year after the
 * death, spending, the horizon on one life — through a departure as a DEATH variant.
 *
 * `null` without two members, when `whoDies` is not one of them, or when the household does
 * not file as married: a widow(er)'s benefit needs a marriage (20 CFR 404.335), so *the larger
 * check continues* would be false for partners who are not married.
 */
export function survivorArm(a: {
  readonly members: readonly SurvivorArmMember[];
  readonly whoDies: string;
  readonly deathYear: number;
  readonly currentYear: number;
  readonly years: number;
  /** The household files as married — the base's spousal excess and the arm itself need it. */
  readonly married: boolean;
  readonly inflationRate: number;
  readonly realWageDifferential?: number;
  readonly benefitReduction: number;
}): SurvivorArm | null {
  if (a.members.length !== 2 || !a.married) return null;
  const deceased = a.members.find((m) => m.memberId === a.whoDies);
  const survivor = a.members.find((m) => m.memberId !== a.whoDies);
  if (deceased == null || survivor == null) return null;
  const deathYearIndex = a.deathYear - a.currentYear;
  const common = {
    inflationRate: a.inflationRate,
    ...(a.realWageDifferential != null ? { realWageDifferential: a.realWageDifferential } : {}),
    benefitReduction: a.benefitReduction,
  };
  const out: SurvivorArmYear[] = [];
  for (let i = 0; i < a.years; i++) {
    const base = {
      survivor: memberBenefitInYear({ member: survivor, spouse: deceased, yearIndex: i, ...common }),
      deceased: memberBenefitInYear({ member: deceased, spouse: survivor, yearIndex: i, ...common }),
    };
    const arm =
      i <= deathYearIndex
        ? base
        : {
            // The spousal excess ends with the marriage; the widow(er)'s benefit replaces it
            // (the larger of their own and the widow(er)'s — 20 CFR 404.407(a)).
            survivor: survivorBenefitInYear({ survivor, deceased, deathYearIndex, yearIndex: i, ...common }),
            deceased: 0,
          };
    out.push({ year: a.currentYear + i, base, arm });
  }
  const start = out.find((y) => y.year > a.deathYear && y.arm.survivor > 0);
  return {
    survivorMemberId: survivor.memberId,
    deceasedMemberId: deceased.memberId,
    deathYear: a.deathYear,
    years: out,
    survivorStart: start == null ? null : { year: start.year, survivorAnnual: start.arm.survivor },
  };
}
