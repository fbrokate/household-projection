import { describe, it, expect } from "vitest";
import {
  amountAsOfDate,
  amountAsOfMonthIndex,
  earnedIncomeForYear,
  foldEffect,
  foldedRaiseRateOnSource,
  type EarnedIncomeMember,
  type FoldedRaise,
} from "../../planning/earned-income.js";

const M = (y: number, m: number) => y * 12 + m - 1;

function member(asOf: number | null): EarnedIncomeMember {
  return {
    currentAnnualSalary: 0,
    salaryGrowthRate: 0,
    annualBonusEstimate: 0,
    salaryByYear: {},
    incomeSources: [
      {
        id: "acme",
        label: "Example Corp Salary",
        type: "W2_SALARY",
        annualAmount: 120_000,
        growthRate: 0,
        annualBonus: 0,
        startYear: null,
        endYear: null,
        amountByYear: {},
        stopsAtRetirement: true,
        amountAsOfMonthIndex: asOf,
      },
    ],
  };
}

const raise = (start: number, runsForMonths: number | null = null): FoldedRaise => ({
  incomeSourceId: "acme",
  label: "Raise",
  monthlyAmount: 1_000,
  startMonthIndex: start,
  runsForMonths,
});

const year = (m: EarnedIncomeMember, y: number, folds: FoldedRaise[]) =>
  earnedIncomeForYear(m, { year: y, yearIndex: y - 2026, isRetired: false, shareOfEarned: 1, folds }).reduce(
    (s, e) => s + e.amount,
    0,
  );

describe("the as-of rule, through the engine's own arm", () => {
  // Alex's case: raise January 2026, paystub as of June 2026 → already in pay.
  //   2026: $120,000 (not $132,000) · 2027: $120,000
  it("a raise dated BEFORE the as-of date adds nothing", () => {
    const m = member(M(2026, 6));
    expect(year(m, 2026, [raise(M(2026, 1))])).toBe(120_000);
    expect(year(m, 2027, [raise(M(2026, 1))])).toBe(120_000);
  });

  // Fired July 2026, as of June 2026 → adds 6 months in 2026: 120,000 + 6 × 1,000 = $126,000;
  // 2027: 120,000 + 12,000 = $132,000.
  it("a raise dated AFTER the as-of date adds, from its own month", () => {
    const m = member(M(2026, 6));
    expect(year(m, 2026, [raise(M(2026, 7))])).toBe(126_000);
    expect(year(m, 2027, [raise(M(2026, 7))])).toBe(132_000);
  });

  // Fired in the as-of month itself (June 2026, paystub period ending 30 June) → the pay
  // stated for that period includes it: $120,000.
  it("a raise dated IN the as-of month is already in the amount (on or before)", () => {
    expect(year(member(M(2026, 6)), 2026, [raise(M(2026, 6))])).toBe(120_000);
  });

  it("a source with NO as-of date keeps the rule it had (every raise adds)", () => {
    expect(year(member(null), 2026, [raise(M(2026, 1))])).toBe(132_000);
  });

  it("a temporary step in the amount is taken back out when it ends", () => {
    const m = member(M(2026, 6));
    const f = [raise(M(2026, 3), 12)];
    expect(year(m, 2026, f)).toBe(120_000);
    expect(year(m, 2027, f)).toBe(110_000);
    expect(year(m, 2028, f)).toBe(108_000);
  });

  // A temporary step that ENDED before the as-of month (Jan–Mar 2026, 3 months, as of June
  // 2026): the amount never contained it, and nothing is added.
  it("a temporary step that ended before the as-of date does nothing", () => {
    expect(foldEffect(raise(M(2026, 1), 3), { amountAsOfMonthIndex: M(2026, 6) })).toBeNull();
    expect(year(member(M(2026, 6)), 2027, [raise(M(2026, 1), 3)])).toBe(120_000);
  });

  it("a temporary step running through the as-of month reverses from the month after", () => {
    expect(year(member(M(2026, 6)), 2026, [raise(M(2026, 1), 6)])).toBe(114_000);
  });
});

describe("§7 what date an amount is as of", () => {
  it("a paystub is as of its period end", () => {
    const end = new Date("2026-06-30T00:00:00Z");
    expect(amountAsOfDate({ sourceType: "PAYSTUB", paystubPeriodEnd: end, writtenAt: new Date("2026-09-15") })).toBe(end);
    expect(amountAsOfMonthIndex(end)).toBe(M(2026, 6));
  });

  // A 2025 return filed in April 2026 is as of 31 December 2025, so a January 2026 raise is
  // NOT in it and still adds.
  it("a tax return is as of December 31 of its TAX year, not its filing date", () => {
    const d = amountAsOfDate({ sourceType: "TAX_RETURN", taxYear: 2025, writtenAt: new Date("2026-04-10T00:00:00Z") });
    expect(d.toISOString()).toBe("2025-12-31T00:00:00.000Z");
    expect(year(member(amountAsOfMonthIndex(d)), 2026, [raise(M(2026, 1))])).toBe(132_000);
  });

  it("a compensation record is as of its effectiveDate, not the write", () => {
    const march = new Date("2026-03-01T00:00:00Z");
    const typed = new Date("2026-09-15T12:00:00Z");
    const d = amountAsOfDate({ sourceType: "MANUAL", recordEffectiveDate: march, writtenAt: typed });
    expect(d).toBe(march);
    // The June raise is NOT in a March figure, so it still adds — seven months of it in 2026:
    // 120,000 × 5/12 + 132,000 × 7/12 = 127,000.
    expect(year(member(amountAsOfMonthIndex(d)), 2026, [raise(M(2026, 6))])).toBe(127_000);
    // …and dating it at the write instead would have swallowed it (the defect).
    expect(year(member(amountAsOfMonthIndex(typed)), 2026, [raise(M(2026, 6))])).toBe(120_000);
    // A document's own date still wins over the record's.
    const end = new Date("2026-06-30T00:00:00Z");
    expect(amountAsOfDate({ sourceType: "PAYSTUB", paystubPeriodEnd: end, recordEffectiveDate: march, writtenAt: typed })).toBe(end);
    expect(
      amountAsOfDate({ sourceType: "TAX_RETURN", taxYear: 2025, recordEffectiveDate: march, writtenAt: typed }).toISOString(),
    ).toBe("2025-12-31T00:00:00.000Z");
  });

  it("a typed amount is as of the moment it was typed", () => {
    const t = new Date("2026-09-15T12:00:00Z");
    expect(amountAsOfDate({ sourceType: "MANUAL", writtenAt: t })).toBe(t);
    // A paystub with no period end on file falls back to when it was written.
    expect(amountAsOfDate({ sourceType: "PAYSTUB", paystubPeriodEnd: null, writtenAt: t })).toBe(t);
    expect(amountAsOfMonthIndex(null)).toBeNull();
  });
});

describe("the read surfaces say the same (income-curve)", () => {
  it("foldedRaiseRateOnSource is month-precise and signed", () => {
    const m = member(M(2026, 6));
    const f = raise(M(2026, 3), 12);
    expect(foldedRaiseRateOnSource(m, f, M(2026, 9))).toBe(0);
    expect(foldedRaiseRateOnSource(m, f, M(2027, 2))).toBe(0);
    expect(foldedRaiseRateOnSource(m, f, M(2027, 3))).toBe(-12_000);
  });
});
