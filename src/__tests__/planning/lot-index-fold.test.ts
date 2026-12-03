import { describe, it, expect } from "vitest";
import {
  isSaleLine,
  lotEventIndexOf,
  lotStandingIndexOf,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import { isOrphanedLotLine, lineStartMonthIndex, milestoneBaseYear, type CostLine } from "../../planning/cost-lines.js";
import { isExerciseCostLine, isOneOffPayLine, lotLineRole } from "../../planning/exit-line-roles.js";
import { anchorYearOf } from "../../planning/milestone-anchor.js";
import { projectedAnswer } from "../../planning/answer-variants.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import {
  earlyTransferOf,
  electionArmOf,
  isoVestPlanOf,
  type EarlyTransfer,
  type ElectionArm,
  type LotPayLine,
} from "../../tax/equity-income.js";
import type { IsoVestPlan, LotSaleOrdered } from "../../tax/iso-exercise.js";

interface OldLotEventIndex {
  readonly exerciseMonthOf: ReadonlyMap<string, number>;
  readonly salesOf: ReadonlyMap<string, readonly LotSaleOrdered[]>;
  readonly soldBefore: ReadonlyMap<CostLine, number>;
  readonly payLinesOf: ReadonlyMap<string, readonly LotPayLine[]>;
  readonly standingOf: ReadonlyMap<string, { readonly early: EarlyTransfer; readonly arm: ElectionArm }>;
  readonly isoVestPlans: ReadonlyMap<string, IsoVestPlan>;
}
const NO_LOT_INDEX: OldLotEventIndex = {
  exerciseMonthOf: new Map(),
  salesOf: new Map(),
  soldBefore: new Map(),
  payLinesOf: new Map(),
  standingOf: new Map(),
  isoVestPlans: new Map(),
};
function oldLotEventIndexOf<M extends Pick<ProjectionMilestone, "triggerYear" | "costLines">>(
  milestones: readonly M[],
  anchorYearOfRow: (ms: M) => number | null,
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,
): OldLotEventIndex {
  if (lots == null) return NO_LOT_INDEX;
  const exerciseMonthOf = new Map<string, number>();
  const selling: { lotId: string; line: CostLine; monthIndex: number; row: number; at: number; shares: number }[] = [];
  const payLinesOf = new Map<string, LotPayLine[]>();
  for (const [row, ms] of milestones.entries()) {
    const anchorYear = anchorYearOfRow(ms);
    const baseYear = milestoneBaseYear(ms.triggerYear, ms.costLines);
    if (anchorYear == null || baseYear == null) continue;
    for (const [at, line] of ms.costLines.entries()) {
      const lotId = line.equityLotId;
      if (lotId == null || isOrphanedLotLine(line)) continue;
      const lot = lots[lotId];
      if (lot == null) continue;
      const monthIndex = lineStartMonthIndex(line, baseYear, anchorYear);
      if (isExerciseCostLine(line)) {
        const seen = exerciseMonthOf.get(lotId);
        if (seen == null || monthIndex < seen) exerciseMonthOf.set(lotId, monthIndex);
      } else if (isSaleLine(line)) {
        selling.push({ lotId, line, monthIndex, row, at, shares: Math.max(0, line.sharesSold ?? lot.shares ?? 0) });
      } else if (isOneOffPayLine(line) && lotLineRole(line) === "PAY_DELIVERED") {
        const list = payLinesOf.get(lotId) ?? [];
        list.push({ monthIndex, amount: line.amount ?? 0 });
        payLinesOf.set(lotId, list);
      }
    }
  }
  selling.sort((a, b) => a.monthIndex - b.monthIndex || a.row - b.row || a.at - b.at);
  const salesOf = new Map<string, LotSaleOrdered[]>();
  const soldBefore = new Map<CostLine, number>();
  const soldSoFar = new Map<string, number>();
  for (const s of selling) {
    soldBefore.set(s.line, soldSoFar.get(s.lotId) ?? 0);
    soldSoFar.set(s.lotId, (soldSoFar.get(s.lotId) ?? 0) + s.shares);
    const list = salesOf.get(s.lotId) ?? [];
    list.push({ monthIndex: s.monthIndex, shares: s.shares });
    salesOf.set(s.lotId, list);
  }
  const standingOf = new Map<string, { early: EarlyTransfer; arm: ElectionArm }>();
  const isoVestPlans = new Map<string, IsoVestPlan>();
  for (const [id, lot] of Object.entries(lots)) {
    const early = earlyTransferOf(lot, exerciseMonthOf.get(id) ?? null);
    const { arm } = electionArmOf(lot, projectedAnswer("ELECTION_83B", lot.election83b) === "YES");
    standingOf.set(id, { early, arm });
    const plan = isoVestPlanOf(id, lot, early, arm);
    if (plan != null) isoVestPlans.set(id, plan);
  }
  return { exerciseMonthOf, salesOf, soldBefore, payLinesOf, standingOf, isoVestPlans };
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const members = [{ memberId: "A", name: "A", currentAge: 45, retirementAge: 65 }] as unknown as Parameters<typeof anchorYearOf>[1];
const lotOf = (id: string, shares: number | null, kind: EngineEquityLot["kind"] = "NSO"): EngineEquityLot =>
  ({
    id,
    memberId: "A",
    issuerName: "X",
    kind,
    shares,
    grantedOn: null,
    grantedMonthOnly: false,
    acquiredOn: "2025-01-01",
    acquiredMonthOnly: false,
    pricePaidPerShare: 1,
    valueAtAcquisitionPerShare: 2,
    costBasisTotal: null,
    fmv409aPerShare: null,
    fmv409aOn: null,
    election83b: null,
    qsbsAnswer: null,
    section1244Answer: null,
    vestingStartsOn: "2025-01-01",
    vestingStartsMonthOnly: false,
    vestingMonths: 48,
    cliffMonths: 12,
    vestingEveryMonths: 1,
    exerciseWindowDays: null,
    sourceType: "STATED_ESTIMATE",
    workStates: [],
  }) as EngineEquityLot;

function gen(seed: number) {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const lotIds = ["L1", "L2", "L3", "GONE"];
  const lots: Record<string, EngineEquityLot> = { L1: lotOf("L1", 1000), L2: lotOf("L2", null), L3: lotOf("L3", 500) };
  const ms: ProjectionMilestone[] = [];
  const nRows = 1 + Math.floor(r() * 5);
  for (let row = 0; row < nRows; row++) {
    const trig = pick([2026, 2027, 2028, null] as const);
    const anchor = pick(["YEAR", "YEAR", "YEAR", "AGE"] as const);
    const lines: CostLine[] = [];
    const nLines = 1 + Math.floor(r() * 6);
    for (let i = 0; i < nLines; i++) {
      const y = pick([2026, 2027, 2028]);
      const m = 1 + Math.floor(r() * 12);
      const lot = pick(lotIds);
      const k = pick(["EX", "SALE", "SALE", "PAY", "PLAIN", "SALE_NULL"] as const);
      const base = { label: k, amount: 1000, share: null, startsAtYear: y, startsAtMonth: m, runsForMonths: null, priceYear: y } as const;
      if (k === "EX") lines.push({ ...base, kind: "ONE_OFF_COST", equityLotId: lot, namesLot: true } as CostLine);
      else if (k === "SALE") lines.push({ ...base, kind: "ONE_OFF_INFLOW", equityLotId: lot, namesLot: true, exitPayment: "CLOSING_CASH", sharesSold: Math.floor(r() * 300) } as CostLine);
      else if (k === "SALE_NULL") lines.push({ ...base, kind: "ONE_OFF_INFLOW", equityLotId: lot, namesLot: true, exitPayment: "CLOSING_CASH" } as CostLine);
      else if (k === "PAY") lines.push({ ...base, kind: "ONE_OFF_INFLOW", equityLotId: lot, namesLot: true, incomeType: "W2_SALARY" } as CostLine);
      else lines.push({ ...base, kind: "ONE_OFF_INFLOW" } as CostLine);
    }
    ms.push({ name: `r${row}`, milestoneId: `r${row}`, type: "CUSTOM", triggerYear: trig, triggerAge: anchor === "AGE" ? 47 : null, anchor, memberId: "A", costLines: lines } as ProjectionMilestone);
  }
  return { ms, lots };
}

describe("the folded index equals the early-exercise deleted walker on every lot", () => {
  it("2,000 seeded plans: FIFO starts, SALE order, pay lines, standing and vest plans agree; 9,623 events compared", () => {
    let events = 0;
    for (let seed = 1; seed <= 2000; seed++) {
      const { ms, lots } = gen(seed);
      const index = lotEventIndexOf(ms, members, 2026);
      const folded = lotStandingIndexOf(index, lots);
      const old = oldLotEventIndexOf(ms, (m) => anchorYearOf(m, members, 2026), lots);
      for (const id of Object.keys(lots)) {
        expect(index.get(id)?.exercise?.monthIndex ?? null).toBe(old.exerciseMonthOf.get(id) ?? null);
        expect(folded.salesOf.get(id) ?? []).toEqual(old.salesOf.get(id) ?? []);

        const byMonth = (xs: readonly LotPayLine[]) => [...xs].sort((a, b) => a.monthIndex - b.monthIndex || a.amount - b.amount);
        expect(byMonth(folded.payLinesOf.get(id) ?? [])).toEqual(byMonth(old.payLinesOf.get(id) ?? []));
        expect(folded.standingOf.get(id)).toEqual(old.standingOf.get(id));
        expect(folded.isoVestPlans.get(id)).toEqual(old.isoVestPlans.get(id));
        events += (old.salesOf.get(id)?.length ?? 0) + (old.exerciseMonthOf.has(id) ? 1 : 0);
      }
      // FIFO starts, line by line (the same CostLine objects key both maps).
      for (const [line, start] of old.soldBefore) expect(folded.soldBefore.get(line)).toBe(start);
      for (const [line] of folded.soldBefore) {
        if (line.equityLotId != null && lots[line.equityLotId] != null) expect(old.soldBefore.has(line)).toBe(true);
      }
      expect(folded.standingOf.has("GONE")).toBe(false);
    }
    expect(events).toBe(9_623);
  });
});

describe("INSTALLMENT lines are events of the one index, in its order, selling no share of their own", () => {
  const lot = lotOf("L1", 1_000, "FOUNDER_STOCK");
  const line = (y: number, m: number, over: Partial<CostLine>): CostLine =>
    ({ kind: "ONE_OFF_INFLOW", label: "x", amount: 1_000, share: null, startsAtYear: y, startsAtMonth: m, runsForMonths: null, priceYear: y, equityLotId: "L1", namesLot: true, ...over }) as CostLine;
  const closing = line(2026, 6, { exitPayment: "CLOSING_CASH", sharesSold: 400 });
  const escrow = line(2027, 6, { exitPayment: "ESCROW" });
  const earnOut = line(2026, 9, { exitPayment: "EARN_OUT" });
  const later = line(2028, 1, { exitPayment: "CLOSING_CASH", sharesSold: 100 });
  const ms: ProjectionMilestone[] = [
    { name: "deal", milestoneId: "deal", type: "CUSTOM", triggerYear: 2026, triggerAge: null, anchor: "YEAR", memberId: "A", costLines: [escrow, closing, earnOut] } as ProjectionMilestone,
    { name: "later", milestoneId: "later", type: "CUSTOM", triggerYear: 2028, triggerAge: null, anchor: "YEAR", memberId: "A", costLines: [later] } as ProjectionMilestone,
  ];
  const index = lotEventIndexOf(ms, members, 2026);
  it("the selling events: SALE and INSTALLMENT lines by month, then row, then line", () => {
    expect(index.get("L1")!.selling.map((s) => [s.role, s.monthIndex])).toEqual([
      ["SALE", 2026 * 12 + 5],
      ["INSTALLMENT", 2026 * 12 + 8],
      ["INSTALLMENT", 2027 * 12 + 5],
      ["SALE", 2028 * 12],
    ]);

    expect(index.get("L1")!.sales.map((s) => s.sharesSold)).toEqual([400, 100]);
  });
  it("an INSTALLMENT line sells none of its own: the next SALE's FIFO start is the closing's shares, never more", () => {
    const folded = lotStandingIndexOf(index, { L1: lot });
    expect(folded.soldBefore.get(closing)).toBe(0);
    expect(folded.soldBefore.get(earnOut)).toBe(400);
    expect(folded.soldBefore.get(escrow)).toBe(400);
    expect(folded.soldBefore.get(later)).toBe(400);
    expect(folded.salesOf.get("L1")).toEqual([
      { monthIndex: 2026 * 12 + 5, shares: 400 },
      { monthIndex: 2028 * 12, shares: 100 },
    ]);
  });
});
