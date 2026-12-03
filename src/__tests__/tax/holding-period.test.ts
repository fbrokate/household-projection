/** The one holding-period function and the month-only reader. */
import { describe, it, expect } from "vitest";
import {
  anniversary,
  daysBetween,
  isLongTerm,
  longTermFrom,
  monthOnlyDate,
} from "../../tax/holding-period.js";

const EDGES: readonly (readonly [string, string, boolean])[] = [
  ["2025-06-01", "2026-06-01", false],
  ["2025-06-01", "2026-06-02", true],
  ["2023-03-01", "2024-02-29", false],
  ["2023-03-01", "2024-03-01", false], // 366 days, exactly one year — not MORE
  ["2023-03-01", "2024-03-02", true],
  ["2024-02-29", "2025-02-28", false],
  ["2024-02-29", "2025-03-01", true], // a year runs through 28 Feb 2025; 1 Mar is MORE than a year
  ["2024-02-29", "2025-03-02", true],
];

describe("long term is sold on or after the day after the first anniversary (§1222)", () => {
  it.each(EDGES)("bought %s, sold %s → long %s", (acquired, sold, long) => {
    expect(isLongTerm(acquired, sold)).toBe(long);
  });

  it("no acquisition date is short term", () => {
    expect(isLongTerm(null, "2040-01-01")).toBe(false);
  });

  it("the first long-term day and the anniversary (29 Feb's is 28 Feb)", () => {
    expect(longTermFrom("2025-06-01")).toBe("2026-06-02");
    expect(longTermFrom("2025-08-31")).toBe("2026-09-01");
    expect(anniversary("2024-02-29", 1)).toBe("2025-02-28");
    expect(longTermFrom("2024-02-29")).toBe("2025-03-01");
    expect(anniversary("2024-02-29", 4)).toBe("2028-02-29");
    expect(daysBetween("2024-06-15", "2025-03-08")).toBe(266);
  });
});

describe("the month-only reader; the worked example", () => {
  it("a full date is itself; a month-only date is its first or LAST day by side", () => {
    expect(monthOnlyDate("2025-06-15", false, "last")).toBe("2025-06-15");
    expect(monthOnlyDate("2025-08-01", true, "last")).toBe("2025-08-31");
    expect(monthOnlyDate("2025-08-01", true, "first")).toBe("2025-08-01");
    expect(monthOnlyDate("2024-02-01", true, "last")).toBe("2024-02-29");
  });

  it("no default side: a call without one fails to compile and throws", () => {
    // @ts-expect-error — `side` is required. If `side` gets a default this directive is UNUSED and tsc fails.
    expect(() => monthOnlyDate("2025-08-01", true)).toThrow(/side/);
  });
});
