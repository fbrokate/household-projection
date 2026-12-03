import { memberRetiredInYear } from "./retired-today.js";
/**
 * One adult as the already-retired rule reads them: the engine's age facts and the room's work
 * status.
 */
export interface AlreadyRetiredAdult {
  readonly currentAge: number | null;
  readonly retirementAge: number;

  readonly employmentStatus: string | null;
}

/** The rule's two arms, apart, so a reader can say which one decided. */
export interface AlreadyRetiredArms {
  /** Every adult SAID *Already retired* — the first signal. */
  readonly stated: boolean;
  /** Every adult is at or past their stop age — the second. */
  readonly byAge: boolean;
}

/**
 * Both arms of `isAlreadyRetired`. No adults → neither (there is nobody to plan a retirement
 * for).
 */
export function alreadyRetiredArms(adults: readonly AlreadyRetiredAdult[]): AlreadyRetiredArms {
  if (adults.length === 0) return { stated: false, byAge: false };
  return {
    stated: adults.every((a) => a.employmentStatus === "RETIRED"),
    byAge: adults.every((a) => memberRetiredInYear(a, 0)),
  };
}

/**
 * One rule for "This household has already retired" — the retirement plan's.
 *
 * Every adult said *Already retired* (the room's exit — the person's own statement, the first
 * signal), OR every adult is at or past their stop age (the age arm — the second).
 */
export function isAlreadyRetired(adults: readonly AlreadyRetiredAdult[]): boolean {
  const arms = alreadyRetiredArms(adults);
  return arms.stated || arms.byAge;
}
