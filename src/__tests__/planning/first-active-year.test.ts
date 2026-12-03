import { describe, it, expect } from "vitest";
import { firstActiveYearOfLines } from "../../planning/cost-lines.js";

const M = (y: number, m: number) => y * 12 + m - 1;

describe("firstActiveYearOfLines", () => {
  it("dual-earner Baby: $1,200 a month from January 2027 → 2027", () => {
    expect(
      firstActiveYearOfLines([{ kind: "MONTHLY_EXPENSE", amount: 1_200, startMonthIndex: M(2027, 1), runsForMonths: null }], 2026),
    ).toBe(2027);
  });

  it("a monthly line that started before this year and still runs → this year", () => {
    expect(
      firstActiveYearOfLines([{ kind: "MONTHLY_INCOME", amount: 650, startMonthIndex: M(2025, 3), runsForMonths: null }], 2026),
    ).toBe(2026);
  });

  it("a monthly line that ended before this year is not active; a one-off already landed is not active", () => {
    expect(
      firstActiveYearOfLines(
        [
          { kind: "MONTHLY_EXPENSE", amount: 500, startMonthIndex: M(2024, 1), runsForMonths: 12 },
          { kind: "ONE_OFF_COST", amount: 8_000, startMonthIndex: M(2025, 6), runsForMonths: null },
        ],
        2026,
      ),
    ).toBeNull();
  });

  it("the earliest of several money lines; a zero or share line carries no money", () => {
    expect(
      firstActiveYearOfLines(
        [
          { kind: "ONE_OFF_COST", amount: 20_000, startMonthIndex: M(2030, 6), runsForMonths: null },
          { kind: "MONTHLY_EXPENSE", amount: 900, startMonthIndex: M(2029, 1), runsForMonths: null },
          { kind: "INCOME_SHARE", amount: null, startMonthIndex: M(2027, 1), runsForMonths: 36 },
          { kind: "MONTHLY_EXPENSE", amount: 0, startMonthIndex: M(2026, 1), runsForMonths: null },
        ],
        2026,
      ),
    ).toBe(2029);
  });
});
