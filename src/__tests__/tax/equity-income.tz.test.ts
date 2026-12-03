import { describe, it, expect } from "vitest";
import { electionLastDay } from "../../tax/equity-income.js";
import { vestDayAfter } from "../../equity/vesting-schedule.js";

describe(`(e) — TZ=${process.env.TZ ?? "(unset)"}`, () => {
  it("1 Feb 2024 + 30 days = 2 Mar 2024; the worked example: 1 Jun 2026 → 1 Jul 2026; 2 Dec → 1 Jan", () => {
    expect(electionLastDay("2024-02-01", false)).toBe("2024-03-02");
    expect(electionLastDay("2026-06-01", false)).toBe("2026-07-01");
    expect(electionLastDay("2026-12-02", false)).toBe("2027-01-01");
    expect(electionLastDay("2026-03-01", false)).toBe("2026-03-31");
  });
  it("a vest day from the start, clamped (31 Jan 2024 → 29 Feb 2024 → 31 Mar 2024)", () => {
    expect(vestDayAfter("2024-01-31", false, 1)).toBe("2024-02-29");
    expect(vestDayAfter("2024-01-31", false, 2)).toBe("2024-03-31");
    expect(vestDayAfter("2026-03-01", true, 0)).toBe("2026-03-31");
  });
});
