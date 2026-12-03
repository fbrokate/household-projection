/** KAT — the 59½ threshold and its timezone discipline. */

import { describe, it, expect, afterAll } from "vitest";
import {
  EARLY_WITHDRAWAL_PENALTY_AGE,
  earlyWithdrawalPenaltyAgeDate,
  hasReachedEarlyWithdrawalPenaltyAge,
} from "../../common/retirement-age.js";
import { EARLY_WITHDRAWAL_PENALTY_AGE as TAX_DATA_REEXPORT } from "../../tax/tax-data.js";

const ORIGINAL_TZ = process.env.TZ;
afterAll(() => {
  process.env.TZ = ORIGINAL_TZ;
});

/**
 * The offset extremes. Kiritimati is UTC+14 and New York is UTC−4/−5, so any accidental
 * local-frame read shifts a calendar date by a full day between the first and last entries.
 */
const ZONES = ["UTC", "America/New_York", "Asia/Tokyo", "Pacific/Kiritimati"] as const;

function dbDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

/** An instant, for the `asOf` side. */
function instant(iso: string): Date {
  return new Date(iso);
}

/**
 * Guard on the proof itself. Everything below asserts "the answer is identical in four zones",
 * which is worthless if reassigning `process.env.TZ` has stopped taking effect (a Node/vitest
 * change could make it a no-op, and every zone block would then pass trivially while proving
 * nothing).
 */
describe("the timezone lever actually moves", () => {
  it("reassigning process.env.TZ changes local-frame reads", () => {
    const probe = new Date("2026-02-20T00:00:00.000Z");
    process.env.TZ = "UTC";
    const utcDay = probe.getDate();
    process.env.TZ = "America/New_York";
    const nyDay = probe.getDate();
    process.env.TZ = "Pacific/Kiritimati";
    const kiritimatiDay = probe.getDate();

    // UTC midnight on the 20th is the 19th in New York and the 20th (14:00) in Kiritimati. If
    // these are all equal, TZ switching is inert.
    expect(utcDay).toBe(20);
    expect(nyDay).toBe(19);
    expect(kiritimatiDay).toBe(20);
    expect(new Set([utcDay, nyDay]).size).toBe(2);
  });
});

describe("EARLY_WITHDRAWAL_PENALTY_AGE — one definition", () => {
  it("is 59.5", () => {
    expect(EARLY_WITHDRAWAL_PENALTY_AGE).toBe(59.5);
  });

  it("core/tax/tax-data re-exports the SAME binding, not a second literal", () => {
    expect(TAX_DATA_REEXPORT).toBe(EARLY_WITHDRAWAL_PENALTY_AGE);
  });
});

describe("earlyWithdrawalPenaltyAgeDate — 59th birthday + 6 calendar months", () => {
  /**
   * Hand-derived, one row per interesting calendar shape. Each is the 59th anniversary of the
   * DOB plus six calendar months.
   */
  const CASES: ReadonlyArray<{ dob: string; attains: string; why: string }> = [
    // 1953-04-12 + 59y = 2012-04-12; + 6mo = 2012-10-12. George Bell.
    { dob: "1953-04-12", attains: "2012-10-12", why: "ordinary mid-month date" },
    // 1965-08-20 + 59y = 2024-08-20; + 6mo = 2025-02-20. Crosses a year boundary.
    { dob: "1965-08-20", attains: "2025-02-20", why: "the +6mo lands in the next year" },
    // 1966-01-31 + 59y = 2025-01-31; + 6mo = July 31 (July has 31 days, no clamp).
    { dob: "1966-01-31", attains: "2025-07-31", why: "31st into a 31-day month" },
    // 1965-08-31 + 59y = 2024-08-31; + 6mo = February 2025, which has 28 days → CLAMPED to the
    // 28th (documented short-month rule).
    { dob: "1965-08-31", attains: "2025-02-28", why: "31st clamps to a short February" },
    // Same shape into a LEAP February: 1964-08-31 + 59y = 2023-08-31; + 6mo = February 2024,
    // 29 days → clamps to the 29th.
    { dob: "1964-08-31", attains: "2024-02-29", why: "31st clamps to a leap February" },
    // A leap-day birth: 1964-02-29 + 59y = 2023-02-28 in effect; the month arithmetic gives
    // Aug 2023 and day min(29, 31) = 29 → 2023-08-29.
    { dob: "1964-02-29", attains: "2023-08-29", why: "born on a leap day" },
    // July 1 + 59y = 2025-07-01; + 6mo = 2026-01-01, a year rollover on day 1.
    { dob: "1966-07-01", attains: "2026-01-01", why: "rolls into January" },
  ];

  for (const zone of ZONES) {
    describe(`TZ=${zone}`, () => {
      for (const { dob, attains, why } of CASES) {
        it(`${dob} attains 59½ on ${attains} (${why})`, () => {
          process.env.TZ = zone;
          const got = earlyWithdrawalPenaltyAgeDate(dbDate(dob));
          expect(got).not.toBeNull();
          // Compare as a UTC calendar date — the frame the module promises.
          expect(got!.toISOString().slice(0, 10)).toBe(attains);
        });
      }
    });
  }

  it("returns null for an unusable date rather than a fabricated one", () => {
    expect(earlyWithdrawalPenaltyAgeDate(new Date("nonsense"))).toBeNull();
  });
});

describe("hasReachedEarlyWithdrawalPenaltyAge — boundary, in every zone", () => {
  const DOB = dbDate("1966-08-20");
  const ATTAINS = "2026-02-20";

  for (const zone of ZONES) {
    describe(`TZ=${zone}`, () => {
      it("the day BEFORE attainment → false", () => {
        process.env.TZ = zone;
        expect(
          hasReachedEarlyWithdrawalPenaltyAge(DOB, instant("2026-02-19T12:00:00Z")),
        ).toBe(false);
      });

      it("ON the attainment date → true (from its first instant)", () => {
        process.env.TZ = zone;
        expect(
          hasReachedEarlyWithdrawalPenaltyAge(DOB, instant(`${ATTAINS}T00:00:00Z`)),
        ).toBe(true);
        expect(
          hasReachedEarlyWithdrawalPenaltyAge(DOB, instant(`${ATTAINS}T12:00:00Z`)),
        ).toBe(true);
        expect(
          hasReachedEarlyWithdrawalPenaltyAge(DOB, instant(`${ATTAINS}T23:59:59Z`)),
        ).toBe(true);
      });

      it("the day AFTER attainment → true", () => {
        process.env.TZ = zone;
        expect(
          hasReachedEarlyWithdrawalPenaltyAge(DOB, instant("2026-02-21T12:00:00Z")),
        ).toBe(true);
      });

      it("the 59th birthday alone is NOT enough — six months short", () => {
        process.env.TZ = zone;
        expect(
          hasReachedEarlyWithdrawalPenaltyAge(DOB, instant("2025-08-20T12:00:00Z")),
        ).toBe(false);
      });
    });
  }

  it("gives the SAME answer in all four zones for the same (dob, asOf) pair", () => {
    // The strongest form of the guarantee, asserted directly rather than inferred from four
    // separate passing blocks: collect the answer per zone and require a single distinct
    // value. Probes straddle UTC midnight, where a local-frame leak would show up first.
    const probes = [
      instant("2026-02-19T23:59:59Z"),
      instant("2026-02-20T00:00:00Z"),
      instant("2026-02-20T13:30:00Z"),
      instant("2026-02-20T23:59:59Z"),
      instant("2026-02-21T00:00:00Z"),
    ];
    for (const asOf of probes) {
      const answers = new Set(
        ZONES.map((zone) => {
          process.env.TZ = zone;
          return hasReachedEarlyWithdrawalPenaltyAge(DOB, asOf);
        }),
      );
      expect(answers.size).toBe(1);
    }
  });

  it("is stable across a DST transition on both sides of the world", () => {
    // 2026-03-08 is a US spring-forward date; Tokyo has no DST at all. A local- frame
    // implementation would be capable of disagreeing here.
    const dstDob = dbDate("1966-09-08"); // 59½ on 2026-03-08
    for (const zone of ZONES) {
      process.env.TZ = zone;
      expect(
        hasReachedEarlyWithdrawalPenaltyAge(dstDob, instant("2026-03-07T12:00:00Z")),
      ).toBe(false);
      expect(
        hasReachedEarlyWithdrawalPenaltyAge(dstDob, instant("2026-03-08T12:00:00Z")),
      ).toBe(true);
    }
  });

  it("false for an unusable DOB or an unusable asOf — never a guess, never a throw", () => {
    process.env.TZ = "UTC";
    expect(
      hasReachedEarlyWithdrawalPenaltyAge(new Date("nonsense"), instant("2026-02-20T00:00:00Z")),
    ).toBe(false);
    expect(hasReachedEarlyWithdrawalPenaltyAge(DOB, new Date("nonsense"))).toBe(false);
  });

  it("a future DOB reads as 'not yet', not as a wrapped-around age", () => {
    process.env.TZ = "UTC";
    expect(
      hasReachedEarlyWithdrawalPenaltyAge(dbDate("2200-01-01"), instant("2026-02-20T00:00:00Z")),
    ).toBe(false);
  });
});

describe("why floored 365.25-day years were not good enough", () => {
  /**
   * The regression fence for the rejected implementation. `deriveAgeYears` floors elapsed time
   * into whole years using 365.25-day years; `age >= 59.5` against that integer is really `age
   * >= 60`, which withholds access for a full six months.
   */
  function flooredAgeYears(dob: Date, asOf: Date): number {
    return Math.floor(
      (asOf.getTime() - dob.getTime()) / (365.25 * 24 * 60 * 60 * 1000),
    );
  }

  it("the floored-years test would deny a 59½-year-old for another six months", () => {
    process.env.TZ = "UTC";
    const dob = dbDate("1966-08-20"); // 59½ on 2026-02-20
    const justPast = instant("2026-02-21T00:00:00Z");

    expect(hasReachedEarlyWithdrawalPenaltyAge(dob, justPast)).toBe(true);
    // The rejected approach: floor(59.5) === 59, so `>= 59.5` is false.
    expect(flooredAgeYears(dob, justPast)).toBe(59);
    expect(flooredAgeYears(dob, justPast) >= EARLY_WITHDRAWAL_PENALTY_AGE).toBe(false);
  });
});
