import { describe, it, expect } from "vitest";
import {
  ELECTION_83B_SAID,
  earlyTransferOf,
  election83bFactsOf,
  electionArmOf,
  electionLastDay,
  isEarlyTransferLot,
  lotSlicesSold,
  monthIndexOfDay,
  transferSpreadOf,
  vestGroupsOf,
  type EquityIncomeLot,
  type LotPayLine,
  type SliceContext,
} from "../../tax/equity-income.js";
import { vestingScheduleOf } from "../../equity/vesting-schedule.js";
import { isLongTerm, longTermFrom } from "../../tax/holding-period.js";
import { lotAcquiredOnCautious, lotBasisForShares } from "../../tax/lot-basis.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";

type Lot = EquityIncomeLot & Pick<EngineEquityLot, "election83b">;

const FOUNDER: Lot = {
  id: "lot-founder",
  kind: "FOUNDER_STOCK",
  shares: 1_000_000,
  acquiredOn: "2024-02-01",
  acquiredMonthOnly: false,
  pricePaidPerShare: 0.001,
  valueAtAcquisitionPerShare: 0.001,
  costBasisTotal: null,
  vestingStartsOn: "2024-02-01",
  vestingStartsMonthOnly: false,
  vestingMonths: 48,
  cliffMonths: 12,
  vestingEveryMonths: 12,
  election83b: null,
};

const NSO: Lot = {
  ...FOUNDER,
  id: "lot-nso",
  kind: "NSO",
  shares: 100_000,
  acquiredOn: "2026-06-01",
  pricePaidPerShare: 0.5,
  valueAtAcquisitionPerShare: 0.8,
  vestingStartsOn: "2026-06-01",
  vestingEveryMonths: null,
};

const VEST_2025: LotPayLine = { monthIndex: monthIndexOfDay("2025-02-01"), amount: 124_750 };
const VEST_2026: LotPayLine = { monthIndex: monthIndexOfDay("2026-02-01"), amount: 499_750 };

const ctx = (lot: Lot, over: Partial<SliceContext> = {}): SliceContext => ({
  early: earlyTransferOf(lot, null),
  arm: "WITHOUT",
  sharesSold: null,
  soldBefore: 0,
  soldOn: "2026-06-01",
  payLines: [VEST_2025, VEST_2026],
  ...over,
});

describe("founder stock", () => {
  it("is a candidate: founder stock, vesting, bought before its last vest", () => {
    const e = earlyTransferOf(FOUNDER, null);
    expect(e.status).toBe("EARLY");
  });
  it("WITH the election: income $0 at the transfer, basis $1,000, held from 1 Feb 2024 (long term from 2 Feb 2025)", () => {
    expect(transferSpreadOf(FOUNDER)).toBe(0);
    const [s, ...rest] = lotSlicesSold(FOUNDER, ctx(FOUNDER, { arm: "WITH" }));
    expect(rest).toEqual([]);
    expect(s!.basis).toBeCloseTo(1_000, 6);
    expect(s!.acquiredOn).toBe("2024-02-01");
    expect(longTermFrom(s!.acquiredOn!)).toBe("2025-02-02");
  });
  it("WITHOUT it: the 1 Feb 2025 vest is 250,000 × (0.50 − 0.001) = $124,750 of pay, and that tranche's basis is $125,000", () => {
    expect(250_000 * (0.5 - 0.001)).toBeCloseTo(124_750, 6);
    const [s] = lotSlicesSold(FOUNDER, ctx(FOUNDER, { sharesSold: 250_000 }));
    expect(s).toMatchObject({ shares: 250_000, acquiredOn: "2025-02-01" });
    expect(s!.basis).toBeCloseTo(250 + 124_750, 6);
  });
  it("the election's last day is Sat 2 Mar 2024, unrolled — §7503 said once", () => {
    expect(electionLastDay("2024-02-01", false)).toBe("2024-03-02");
    const f = election83bFactsOf(FOUNDER, earlyTransferOf(FOUNDER, null), false, [VEST_2025, VEST_2026], "2026-09-29", 2026 * 12);
    expect(f.lastDay).toBe("2024-03-02");
    expect(f.windowClosed).toBe(true);
    expect(f.said).toEqual(
      expect.arrayContaining([ELECTION_83B_SAID.lastDay, ELECTION_83B_SAID.weekendNotRolled, ELECTION_83B_SAID.windowClosed]),
    );
  });
});

describe("the worked example — the last day", () => {
  it("1 Jun 2026 + 30 days = Wed 1 Jul 2026 (red at +31: 2 Jul; at +29: 30 Jun)", () => {
    expect(electionLastDay("2026-06-01", false)).toBe("2026-07-01");
  });
  it("'June 2026' reads its FIRST day → 1 Jul 2026 (red at the LAST day: 30 Jul 2026)", () => {
    expect(electionLastDay("2026-06-01", true)).toBe("2026-07-01");
    expect(electionLastDay("2026-06-15", true)).toBe("2026-07-01");
  });
  it("more edges: 15 Jan → 14 Feb; 31 Jan → 2 Mar; 2 Dec → 1 Jan of the next year", () => {
    expect(electionLastDay("2026-01-15", false)).toBe("2026-02-14");
    expect(electionLastDay("2026-01-31", false)).toBe("2026-03-02");
    expect(electionLastDay("2026-12-02", false)).toBe("2027-01-01");
  });
  it("spread: 100,000 × (0.80 − 0.50) = $30,000; the with-column basis $80,000; long term from 2 Jun 2027", () => {
    expect(transferSpreadOf(NSO)).toBeCloseTo(30_000, 6);
    const [s] = lotSlicesSold(NSO, ctx(NSO, { arm: "WITH", payLines: [] }));
    expect(s!.basis).toBeCloseTo(80_000, 6);
    expect(longTermFrom(s!.acquiredOn!)).toBe("2027-06-02");
  });
});

describe("the predicate; each non-candidate is byte-identical", () => {
  const today = (lot: Lot, sharesSold: number | null) => {
    const b = lotBasisForShares(lot, sharesSold);
    return [
      {
        shares: sharesSold,
        acquiredOn: lotAcquiredOnCautious(lot),
        basis: b.basis,
        basisMissing: b.missing,
        standingFrom: { acquiredOn: lot.acquiredOn, monthOnly: lot.acquiredMonthOnly },
        said: [],
      },
    ];
  };
  const cases: readonly [string, Lot][] = [
    ["an RSU lot (no §83(b) arm)", { ...FOUNDER, kind: "RSU", valueAtAcquisitionPerShare: 2 }],
    ["a lot with null vestingMonths", { ...FOUNDER, vestingMonths: null }],
    ["an option exercised after its last vest", { ...NSO, acquiredOn: "2031-01-01" }],
    ["an UNKNOWN lot (not ours to guess)", { ...FOUNDER, kind: "UNKNOWN" }],
  ];
  for (const [name, lot] of cases) {
    it(`${name} → NOT_EARLY, one slice: today's day and basis`, () => {
      expect(earlyTransferOf(lot, null).status).toBe("NOT_EARLY");
      expect(lotSlicesSold(lot, ctx(lot, { sharesSold: 300_000 }))).toEqual(today(lot, 300_000));
      expect(isEarlyTransferLot(lot, vestingScheduleOf(lot), lot.acquiredOn)).toBe(false);
    });
  }
  it("CONTROL — the founder lot itself IS a candidate", () => {
    expect(isEarlyTransferLot(FOUNDER, vestingScheduleOf(FOUNDER), "2024-02-01")).toBe(true);
  });
  it("the transfer ON the last vest has nothing to expand; the day before does", () => {
    expect(isEarlyTransferLot(FOUNDER, vestingScheduleOf(FOUNDER), "2028-02-01")).toBe(false);
    expect(isEarlyTransferLot(FOUNDER, vestingScheduleOf(FOUNDER), "2028-01-31")).toBe(true);
  });
  it("the plan's exercise line is the transfer", () => {
    const e = earlyTransferOf({ ...NSO, acquiredOn: null }, monthIndexOfDay("2026-06-01"));
    expect(e.status).toBe("EARLY");
    if (e.status === "EARLY") expect(e.transfer).toMatchObject({ day: "2026-06-30", inPlanExercise: true });
  });
});

describe("a no-election sale, FIFO by vest — LIVE and FAVOURABLE", () => {
  it("300,000 shares sold 1 Jun 2026: 250,000 from the 2025 vest (long term), 50,000 from the 2026 vest (short term)", () => {
    const slices = lotSlicesSold(FOUNDER, ctx(FOUNDER, { sharesSold: 300_000 }));
    expect(slices.map((s) => [s.shares, s.acquiredOn])).toEqual([
      [250_000, "2025-02-01"],
      [50_000, "2026-02-01"],
    ]);
    expect(isLongTerm(slices[0]!.acquiredOn, "2026-06-01")).toBe(true);
    expect(isLongTerm(slices[1]!.acquiredOn, "2026-06-01")).toBe(false);
    // Basis: the price paid + the slice's share of its vest line (50,000 of 250,000 ×
    // 499,750).
    expect(slices[0]!.basis).toBeCloseTo(125_000, 6);
    expect(slices[1]!.basis).toBeCloseTo(50 + 99_950, 6);
  });
  it("the earlier reading (the favourable error): one day for the whole lot — all long term from 2024, basis $300", () => {
    const main = lotSlicesSold(FOUNDER, ctx(FOUNDER, { sharesSold: 300_000, early: { status: "NOT_EARLY" } }));
    expect(main).toHaveLength(1);
    expect(main[0]).toMatchObject({ acquiredOn: "2024-02-01" });
    expect(main[0]!.basis).toBeCloseTo(300, 6);
  });
  it("soldBefore carries the FIFO across lines: the next 300,000 take 200,000 of 2026 and 100,000 of 2027 (vests at the sale: the sale day)", () => {
    const slices = lotSlicesSold(FOUNDER, ctx(FOUNDER, { sharesSold: 300_000, soldBefore: 300_000, soldOn: "2026-11-01" }));
    expect(slices.map((s) => [s.shares, s.acquiredOn])).toEqual([
      [200_000, "2026-02-01"],
      [100_000, "2026-11-01"],
    ]);
    expect(slices[1]!.said).toContain(ELECTION_83B_SAID.vestPayMissing);
  });
  it("a vest with no pay line: its basis is the price paid alone (the cautious side), said", () => {
    const [s] = lotSlicesSold(FOUNDER, ctx(FOUNDER, { sharesSold: 250_000, payLines: [] }));
    expect(s!.basis).toBeCloseTo(250, 6);
    expect(s!.said).toContain(ELECTION_83B_SAID.vestPayMissing);
  });
  it("a pay line in no vest month is said (it stays wages; it adds no basis)", () => {
    const stray: LotPayLine = { monthIndex: monthIndexOfDay("2025-07-01"), amount: 5_000 };
    const [s] = lotSlicesSold(FOUNDER, ctx(FOUNDER, { sharesSold: 250_000, payLines: [VEST_2025, stray] }));
    expect(s!.basis).toBeCloseTo(125_000, 6);
    expect(s!.said).toContain(ELECTION_83B_SAID.lineNotAVest);
  });
  it("Σ slice shares = the shares sold; the whole lot sells every tranche once", () => {
    const all = lotSlicesSold(FOUNDER, ctx(FOUNDER, { soldOn: "2029-01-01" }));
    expect(all.reduce((a, s) => a + (s.shares ?? 0), 0)).toBe(1_000_000);
    expect(all).toHaveLength(4);
  });
});

describe("a tranche vested on or before the transfer is taxed AT the transfer, never expanded", () => {
  // NSO granted 1 Jan 2026 (48 months, cliff 12, monthly), exercised 15 Jun 2027 after the
  // cliff: 354 of 1,000 already vested.
  const late: Lot = {
    ...NSO,
    id: "late",
    shares: 1_000,
    acquiredOn: "2027-06-15",
    pricePaidPerShare: 1,
    valueAtAcquisitionPerShare: 2,
    vestingStartsOn: "2026-01-01",
    vestingEveryMonths: 1,
  };
  const early = earlyTransferOf(late, null);
  it("ONE at-transfer group of ⌊1,000 × 17 ÷ 48⌋ = 354 (15 Jun 2027), then the later vests; Σ = 1,000", () => {
    if (early.status !== "EARLY") throw new Error(early.status);
    const g = vestGroupsOf(early);
    expect(g[0]).toEqual({ acquiredOn: "2027-06-15", shares: 354, incomeMonthIndex: 2027 * 12 + 5, vest: false });
    expect(g.slice(1).every((x) => x.vest && x.acquiredOn > "2027-06-15")).toBe(true);
    expect(g.reduce((s, x) => s + x.shares, 0)).toBe(1_000);
  });
  it("a whole-lot sale sells every share once, none dated before the transfer", () => {
    const s = lotSlicesSold(late, { early, arm: "WITHOUT", sharesSold: null, soldBefore: 0, soldOn: "2031-01-01", payLines: [] });
    expect(s.reduce((a, x) => a + (x.shares ?? 0), 0)).toBe(1_000);
    expect(s.every((x) => (x.acquiredOn ?? "") >= "2027-06-15")).toBe(true);
  });
});

describe("schedule not given: no expansion; the sale reads NO acquisition day — short term, said", () => {
  const lot: Lot = { ...FOUNDER, cliffMonths: null };
  it("SCHEDULE_NOT_GIVEN, one slice with acquiredOn null", () => {
    const e = earlyTransferOf(lot, null);
    expect(e.status).toBe("SCHEDULE_NOT_GIVEN");
    const [s, ...rest] = lotSlicesSold(lot, ctx(lot, { sharesSold: 300_000 }));
    expect(rest).toEqual([]);
    expect(s!.acquiredOn).toBeNull();
    expect(s!.said).toContain(ELECTION_83B_SAID.scheduleNotGiven);
  });
  it("WITH the election the schedule does not matter: held from the transfer", () => {
    const [s] = lotSlicesSold(lot, ctx(lot, { sharesSold: 300_000, arm: "WITH" }));
    expect(s!.acquiredOn).toBe("2024-02-01");
  });
});

describe("the column", () => {
  it("YES with the value on file → WITH; YES without it → WITHOUT, said; anything else → WITHOUT", () => {
    expect(electionArmOf(FOUNDER, true)).toEqual({ arm: "WITH", said: [] });
    expect(electionArmOf({ valueAtAcquisitionPerShare: null }, true)).toEqual({
      arm: "WITHOUT",
      said: [ELECTION_83B_SAID.withColumnValueMissing],
    });
    expect(electionArmOf(FOUNDER, false).arm).toBe("WITHOUT");
  });
  it("not sure, window open → said that the plan shows the without column", () => {
    const lot: Lot = { ...NSO, election83b: "NOT_SURE" };
    const f = election83bFactsOf(lot, earlyTransferOf(lot, null), false, [], "2026-06-10", 2026 * 12);
    expect(f.windowClosed).toBe(false);
    expect(f.said).toContain(ELECTION_83B_SAID.notSureProjectsWithout);
  });
});
