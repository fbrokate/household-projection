export const RELATIONSHIPS = ["SELF", "SPOUSE", "PARTNER", "CHILD", "PARENT", "SIBLING", "OTHER"] as const;
export type RelationshipWord = (typeof RELATIONSHIPS)[number];

/** A member, as far as its relationship goes. */
interface WithRelationship {
  readonly relationship: string | null;
}

/** An adult partner — stated spouse OR unstated partner. */
export function isPartnered(m: WithRelationship): boolean {
  return m.relationship === "SPOUSE" || m.relationship === "PARTNER";
}

/** A STATED spouse only — what the filing default reads (a joint return requires a marriage). */
export function isSpouse(m: WithRelationship): boolean {
  return m.relationship === "SPOUSE";
}

/**
 * A relationship as typed anywhere → the enum word. `null`/blank → `null`
 * (unstated). `"partner"` → `PARTNER`. Anything else unrecognised → `undefined`, which a writer refuses
 * (400) rather than casting.
 */
export function normalizeRelationship(
  input: string | null | undefined,
): RelationshipWord | null | undefined {
  if (input == null) return null;
  const word = input.trim().toUpperCase();
  if (word === "") return null;
  return (RELATIONSHIPS as readonly string[]).includes(word) ? (word as RelationshipWord) : undefined;
}

/** A member, as far as deciding who "you" are needs one. */
export interface SelfCandidate {
  readonly id: string;
  readonly relationship: string | null;
  readonly isDependent: boolean;
  readonly dateOfBirth?: Date | null;
}

const ADULT_AGE = 18;

function isKnownMinor(dob: Date | null | undefined, now: Date): boolean {
  if (!dob) return false;
  const adultFrom = Date.UTC(dob.getUTCFullYear() + ADULT_AGE, dob.getUTCMonth(), dob.getUTCDate());
  return now.getTime() < adultFrom;
}

/**
 * THE one definition of "you" in a household. Returns the SELF member; else
 * the sole unstated (`relationship == null`) non-dependent member not known to
 * be a minor; else `null`. `promote` is true when the member is not yet SELF
 * and the first setup write should make it so.
 */
export function resolveSelfMember<M extends SelfCandidate>(
  members: readonly M[],
  now: Date,
): { readonly member: M; readonly promote: boolean } | null {
  const self = members.find((m) => m.relationship === "SELF");
  if (self) return { member: self, promote: false };
  const unstatedAdults = members.filter(
    (m) => m.relationship == null && !m.isDependent && !isKnownMinor(m.dateOfBirth, now),
  );
  return unstatedAdults.length === 1 ? { member: unstatedAdults[0]!, promote: true } : null;
}
