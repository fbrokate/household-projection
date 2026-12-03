import { describe, it, expect } from "vitest";
import {
  engineEquityLotsById,
  engineLotDay,
  toEngineEquityLot,
  type EngineEquityLot,
  type StoredEquityLot,
} from "../../planning/engine-equity-lot.js";

const dec = (s: string) => ({ valueOf: () => Number(s), toString: () => s });
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const STORED: StoredEquityLot = {
  id: "lot-1",
  memberId: "member-1",
  issuerName: "Acme Robotics, Inc.",
  kind: "ISO",
  shares: dec("12345.678901"),
  grantedOn: day("2023-02-01"),
  grantedMonthOnly: true,
  acquiredOn: day("2024-06-15"),
  acquiredMonthOnly: false,
  pricePaidPerShare: dec("0.123456"),
  valueAtAcquisitionPerShare: dec("4.5"),
  costBasisTotal: dec("1524.15"),
  fmv409aPerShare: dec("6.25"),
  fmv409aOn: day("2026-03-31"),
  election83b: "NO",
  qsbsAnswer: "NOT_SURE",
  section1244Answer: "YES",
  vestingStartsOn: day("2023-03-01"),
  vestingStartsMonthOnly: true,
  vestingMonths: 48,
  cliffMonths: 12,
  vestingEveryMonths: 1,
  exerciseWindowDays: 90,
  sourceType: "STATED_ESTIMATE",
  workStates: [
    { stateCode: "CA", months: 20 },
    { stateCode: "TX", months: 28 },
  ],
};

const WANT: EngineEquityLot = {
  id: "lot-1",
  memberId: "member-1",
  issuerName: "Acme Robotics, Inc.",
  kind: "ISO",
  shares: 12_345.678901,
  grantedOn: "2023-02-01",
  grantedMonthOnly: true,
  acquiredOn: "2024-06-15",
  acquiredMonthOnly: false,
  pricePaidPerShare: 0.123456,
  valueAtAcquisitionPerShare: 4.5,
  costBasisTotal: 1_524.15,
  fmv409aPerShare: 6.25,
  fmv409aOn: "2026-03-31",
  election83b: "NO",
  qsbsAnswer: "NOT_SURE",
  section1244Answer: "YES",
  vestingStartsOn: "2023-03-01",
  vestingStartsMonthOnly: true,
  vestingMonths: 48,
  cliffMonths: 12,
  vestingEveryMonths: 1,
  exerciseWindowDays: 90,
  sourceType: "STATED_ESTIMATE",
  workStates: [
    { stateCode: "CA", months: 20 },
    { stateCode: "TX", months: 28 },
  ],
};

describe("`toEngineEquityLot` carries every stored column, unchanged", () => {
  const got = toEngineEquityLot(STORED);
  it.each(Object.keys(WANT).map((k) => [k]))("`%s`", (k) => {
    expect(got[k as keyof EngineEquityLot]).toEqual(WANT[k as keyof EngineEquityLot]);
  });
  it("and nothing else (no key the engine's type does not name)", () => {
    expect(Object.keys(got).sort()).toEqual(Object.keys(WANT).sort());
  });
  it("an unknown stays null — never a guessed figure", () => {
    const bare = toEngineEquityLot({
      ...STORED,
      shares: null,
      grantedOn: null,
      grantedMonthOnly: false,
      pricePaidPerShare: null,
      costBasisTotal: null,
      vestingEveryMonths: null,
      workStates: [],
    });
    expect([bare.shares, bare.grantedOn, bare.grantedMonthOnly, bare.pricePaidPerShare]).toEqual([null, null, false, null]);
    expect([bare.costBasisTotal, bare.vestingEveryMonths, bare.workStates]).toEqual([null, null, []]);
  });
});

describe("a date is the stored UTC day plus its month-only flag (the engine's form)", () => {
  it("the day of a `@db.Date`, read in UTC — never the local calendar", () => {
    expect(engineLotDay(day("2023-02-01"))).toBe("2023-02-01");
    expect(engineLotDay(day("2024-12-31"))).toBe("2024-12-31");
    expect(engineLotDay(null)).toBeNull();
  });
  it("the month-only flag rides beside the day, as stored — the reader picks the side", () => {
    const got = toEngineEquityLot(STORED);
    expect([got.grantedOn, got.grantedMonthOnly]).toEqual(["2023-02-01", true]);
    expect([got.acquiredOn, got.acquiredMonthOnly]).toEqual(["2024-06-15", false]);
    expect([got.vestingStartsOn, got.vestingStartsMonthOnly]).toEqual(["2023-03-01", true]);
  });
});

describe("`ProjectionInput.equityLots`, by id", () => {
  it("absent when the household has no lot — its input (and its cache keys) stay byte for byte", () => {
    expect(engineEquityLotsById([])).toBeUndefined();
  });
  it("each lot under its own id", () => {
    const two = engineEquityLotsById([STORED, { ...STORED, id: "lot-2", kind: "RSU" }]);
    expect(Object.keys(two!)).toEqual(["lot-1", "lot-2"]);
    expect(two!["lot-1"]).toEqual(WANT);
    expect(two!["lot-2"]!.kind).toBe("RSU");
  });
});
