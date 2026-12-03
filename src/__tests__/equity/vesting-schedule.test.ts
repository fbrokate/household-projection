import { describe, it, expect } from "vitest";
import {
  VESTING_EVERY_MONTHS_DEFAULT,
  lastVestDayOf,
  sharesVestedBy,
  vestDayAfter,
  vestingScheduleOf,
  type ComputedVestingSchedule,
  type VestingScheduleLot,
} from "../../equity/vesting-schedule.js";

const KAT_NOW = "2026-09-29";

const lot = (over: Partial<VestingScheduleLot>): VestingScheduleLot => ({
  kind: "ISO",
  shares: 1_000,
  vestingStartsOn: "2025-03-15",
  vestingStartsMonthOnly: false,
  vestingMonths: 48,
  cliffMonths: 12,
  vestingEveryMonths: null,
  ...over,
});

const computed = (l: VestingScheduleLot): ComputedVestingSchedule => {
  const s = vestingScheduleOf(l);
  if (!s.computed) throw new Error(`not computed: ${s.missing.join(",")}`);
  return s;
};

const next = (s: ComputedVestingSchedule, day: string) => s.tranches.find((t) => t.day > day)!;

describe("RSU, exact day, frequency unanswered → 3 (said)", () => {
  const s = computed(lot({ kind: "RSU", shares: 4_800 }));
  it("the cliff 2026-03-15 vests 1,200, then 300 a quarter to 2029-03-15 (12 tranches)", () => {
    expect(s.everyMonths).toBe(3);
    expect(s.everyMonthsDefaulted).toBe(true);
    expect(s.tranches[0]).toEqual({ month: 12, day: "2026-03-15", shares: 1_200, vestedThrough: 1_200 });
    expect(s.tranches.slice(1).map((t) => t.shares)).toEqual(Array(12).fill(300));
    expect(s.tranches.slice(1).map((t) => t.day).slice(0, 3)).toEqual(["2026-06-15", "2026-09-15", "2026-12-15"]);
    expect(s.tranches.at(-1)!.day).toBe("2029-03-15");
    expect(s.lastVestDay).toBe("2029-03-15");
  });
  it("total 4,800; at KAT_NOW vested 1,800, next 2026-12-15 300", () => {
    expect(s.tranches.reduce((a, t) => a + t.shares, 0)).toBe(4_800);
    expect(sharesVestedBy(s, KAT_NOW)).toBe(1_800);
    expect(next(s, KAT_NOW)).toMatchObject({ day: "2026-12-15", shares: 300 });
  });
});

describe("ISO, month-only start (reads 2025-03-31), frequency unanswered → 1", () => {
  const s = computed(lot({ shares: 4_800, vestingStartsOn: "2025-03-01", vestingStartsMonthOnly: true }));
  it("the cliff 2026-03-31 vests 1,200, then 100 on each month's LAST day to 2029-03-31", () => {
    expect(s.tranches[0]).toMatchObject({ day: "2026-03-31", shares: 1_200 });
    expect(s.tranches.slice(1, 3).map((t) => t.day)).toEqual(["2026-04-30", "2026-05-31"]);
    expect(s.tranches.slice(1).every((t) => t.shares === 100)).toBe(true);
    expect(s.lastVestDay).toBe("2029-03-31");
  });
  it("at KAT_NOW vested 1,700 (through 2026-08-31); next 2026-09-30, 100 — red when the 1st is read", () => {
    expect(sharesVestedBy(s, KAT_NOW)).toBe(1_700);
    expect(next(s, KAT_NOW)).toMatchObject({ day: "2026-09-30", shares: 100 });
  });
});

describe("the CUMULATIVE floor", () => {
  const s = computed(lot({ shares: 1_000, vestingEveryMonths: 1 }));
  it("cliff 250, then m13 20 (270), m14 21 (291), m15 21 (312) … m47 (979), m48 21 (1,000)", () => {
    const by = new Map(s.tranches.map((t) => [t.month, t]));
    expect(by.get(12)).toMatchObject({ shares: 250, vestedThrough: 250 });
    expect(by.get(13)).toMatchObject({ shares: 20, vestedThrough: 270 });
    expect(by.get(14)).toMatchObject({ shares: 21, vestedThrough: 291 });
    expect(by.get(15)).toMatchObject({ shares: 21, vestedThrough: 312 });
    expect(by.get(47)!.vestedThrough).toBe(979);
    expect(by.get(48)).toMatchObject({ shares: 21, vestedThrough: 1_000 });
  });
  it("Σ tranches = the lot's shares; every tranche whole", () => {
    expect(s.tranches.reduce((a, t) => a + t.shares, 0)).toBe(1_000);
    expect(s.tranches.every((t) => Number.isInteger(t.shares))).toBe(true);
  });
});

describe("annual, no cliff", () => {
  it("250 at months 12, 24, 36 and 48", () => {
    const s = computed(lot({ shares: 1_000, cliffMonths: 0, vestingEveryMonths: 12 }));
    expect(s.tranches.map((t) => [t.month, t.shares])).toEqual([
      [12, 250],
      [24, 250],
      [36, 250],
      [48, 250],
    ]);
  });
});

describe("schedule — 1,000,000 founder shares, 25% a year", () => {
  it("the first vest 1 Feb 2025 is 250,000 shares", () => {
    const s = computed(
      lot({ kind: "FOUNDER_STOCK", shares: 1_000_000, vestingStartsOn: "2024-02-01", cliffMonths: 12, vestingEveryMonths: 12 }),
    );
    expect(s.tranches[0]).toMatchObject({ day: "2025-02-01", shares: 250_000 });
    expect(s.tranches.map((t) => t.day)).toEqual(["2025-02-01", "2026-02-01", "2027-02-01", "2028-02-01"]);
  });
});

describe("the day — from the start, never chained; the last vest off the step", () => {
  it("31 Jan → 28/29 Feb → 31 Mar (2024 is a leap year)", () => {
    expect(vestDayAfter("2026-01-31", false, 1)).toBe("2026-02-28");
    expect(vestDayAfter("2026-01-31", false, 2)).toBe("2026-03-31");
    expect(vestDayAfter("2024-01-31", false, 1)).toBe("2024-02-29");
    expect(vestDayAfter("2026-01-31", false, 13)).toBe("2027-02-28");
  });
  it("the schedule's days come from the start, never the previous tranche: 28 Feb, 31 Mar, 30 Apr", () => {
    const s = computed(lot({ vestingStartsOn: "2026-01-31", vestingMonths: 3, cliffMonths: 0, vestingEveryMonths: 1, shares: 3 }));
    expect(s.tranches.map((t) => t.day)).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"]);
  });
  it("a last tranche off the step falls at vestingMonths (50 months, quarterly after a 12-month cliff)", () => {
    const s = computed(lot({ shares: 1_000, vestingMonths: 50, vestingEveryMonths: 3 }));
    expect(s.tranches.at(-1)!.month).toBe(50);
    expect(s.tranches.at(-2)!.month).toBe(48);
    expect(s.tranches.reduce((a, t) => a + t.shares, 0)).toBe(1_000);
  });
  it("lastVestDayOf needs only the start and the length", () => {
    expect(lastVestDayOf({ vestingStartsOn: "2024-02-01", vestingStartsMonthOnly: false, vestingMonths: 48 })).toBe("2028-02-01");
    expect(lastVestDayOf({ vestingStartsOn: null, vestingStartsMonthOnly: false, vestingMonths: 48 })).toBeNull();
  });
});

describe("asked, never defaulted — and the frequency defaults", () => {
  it("a missing start, length or cliff is not computed and says which", () => {
    expect(vestingScheduleOf(lot({ vestingStartsOn: null }))).toEqual({ computed: false, missing: ["vestingStartsOn"] });
    expect(vestingScheduleOf(lot({ vestingMonths: null }))).toEqual({ computed: false, missing: ["vestingMonths"] });
    expect(vestingScheduleOf(lot({ cliffMonths: null }))).toEqual({ computed: false, missing: ["cliffMonths"] });
    expect(vestingScheduleOf(lot({ shares: null }))).toEqual({ computed: false, missing: ["shares"] });
  });
  it("BOUGHT and UNKNOWN have no default frequency — asked", () => {
    expect(vestingScheduleOf(lot({ kind: "BOUGHT" }))).toEqual({ computed: false, missing: ["vestingEveryMonths"] });
    expect(vestingScheduleOf(lot({ kind: "BOUGHT", vestingEveryMonths: 1 })).computed).toBe(true);
  });
  it("ISO 1 · NSO 1 · RSU 3 · FOUNDER_STOCK 1 · BOUGHT none · UNKNOWN none", () => {
    expect(VESTING_EVERY_MONTHS_DEFAULT).toEqual({ ISO: 1, NSO: 1, RSU: 3, FOUNDER_STOCK: 1, BOUGHT: null, UNKNOWN: null });
  });
});
