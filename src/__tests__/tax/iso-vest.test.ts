import { describe, it, expect } from "vitest";
import {
  ISO_EXERCISE_SAID,
  isoBargainElementForYear,
  isoVestPreferenceForYear,
  type IsoVestPlan,
} from "../../tax/iso-exercise.js";
import { earlyTransferOf, isoVestPlanOf, monthIndexOfDay } from "../../tax/equity-income.js";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";

const MFJ = "MARRIED_FILING_JOINTLY" as const;

const LOT: EngineEquityLot = {
  id: "lot-k-se6d",
  memberId: "A",
  issuerName: "Startup",
  kind: "ISO",
  shares: 12_000,
  grantedOn: "2025-11-01",
  grantedMonthOnly: false,
  acquiredOn: null,
  acquiredMonthOnly: false,
  pricePaidPerShare: 1,
  valueAtAcquisitionPerShare: 1,
  costBasisTotal: null,
  fmv409aPerShare: 6,
  fmv409aOn: "2026-01-01",
  election83b: null,
  qsbsAnswer: null,
  section1244Answer: null,
  vestingStartsOn: "2025-12-01",
  vestingStartsMonthOnly: false,
  vestingMonths: 12,
  cliffMonths: 0,
  vestingEveryMonths: 1,
  exerciseWindowDays: null,
  sourceType: "STATED_ESTIMATE",
  workStates: [],
};
const LOTS = { [LOT.id]: LOT };
const EXERCISED = monthIndexOfDay("2025-12-01");

const planOf = (lot: EngineEquityLot): IsoVestPlan => {
  const p = isoVestPlanOf(lot.id, lot, earlyTransferOf(lot, EXERCISED), "WITHOUT");
  if (p == null) throw new Error("no plan");
  return p;
};
const plans = (lot = LOT) => new Map([[lot.id, planOf(lot)]]);
const noSales = () => [];

describe("the AMT at each vest", () => {
  it("the plan: nothing vested by the exercise; 12 vests of 1,000, 1 Jan … 1 Dec 2026", () => {
    const p = planOf(LOT);
    expect(p.vestedByExercise).toBe(0);
    expect(p.vests.map((v) => v.day)).toEqual([
      "2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01",
      "2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01",
    ]);
    expect(p.vests.every((v) => v.shares === 1_000)).toBe(true);
  });
  it("2025 (the exercise year) carries no preference — no share had vested", () => {
    const y = isoBargainElementForYear([{ lotId: LOT.id, monthIndex: EXERCISED }], [], LOTS, 2025, plans());
    expect(y.total).toBe(0);
    expect(isoVestPreferenceForYear(plans(), LOTS, noSales, 2025).total).toBe(0);
  });
  it("2026: 12 × 1,000 × (6 − 1) = 60,000", () => {
    expect(isoVestPreferenceForYear(plans(), LOTS, noSales, 2026).total).toBe(60_000);
  });
  it("the tax: AMTI 310,000, TMT 44,148 against regular 37,468 → AMT 6,680", () => {
    const r = computeAnnualTax({ ...emptyTaxableIncome(), w2Wages: 250_000, isoBargainElement: 60_000 }, MFJ, "TX", 2026);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(44_148, 2);
    expect(r.federalIncomeTax).toBeCloseTo(37_468, 2);
    expect(r.amt.amtLiability).toBeCloseTo(6_680, 2);
  });
  it("the whole preference at the exercise, 12,000 × 5 = 60,000 in 2025 and 0 in 2026", () => {
    const main = isoBargainElementForYear([{ lotId: LOT.id, monthIndex: EXERCISED }], [], LOTS, 2025);
    expect(main.total).toBe(60_000);
  });
});

describe("at each vest — a 409A not current for the vest is NOT COMPUTED, said, never $0 as an answer", () => {
  it("a 409A dated 1 Jan 2026 is current for the 1 Dec 2026 vest and stale for 1 Jan 2027 (its month's last day less 12 months)", () => {
    const lot = { ...LOT, shares: 24_000, vestingMonths: 24 };
    const lots = { [lot.id]: lot };
    expect(isoVestPreferenceForYear(plans(lot), lots, noSales, 2026).vests.every((x) => x.computed)).toBe(true);
    const v = isoVestPreferenceForYear(plans(lot), lots, noSales, 2027);
    expect(v.total).toBe(0);
    const late = v.vests.find((x) => x.day === "2027-01-01")!;
    expect(late).toMatchObject({ computed: false, preference: 0 });
    expect(late.said).toEqual([ISO_EXERCISE_SAID.vestValueNotCurrent, ISO_EXERCISE_SAID.amtNotComputed]);
  });
});

describe("the year-end test at a vest", () => {
  it("6,000 shares sold in November 2026: the first six vests' shares are not held at 31 December", () => {
    const sales = () => [{ monthIndex: monthIndexOfDay("2026-11-01"), shares: 6_000 }];
    expect(isoVestPreferenceForYear(plans(), LOTS, sales, 2026).total).toBe(30_000);
  });
});

describe("the scope — no plan for a lot the vest block does not read", () => {
  it("with the election, an NSO, or a lot exercised before the plan → no plan", () => {
    expect(isoVestPlanOf(LOT.id, LOT, earlyTransferOf(LOT, EXERCISED), "WITH")).toBeNull();
    expect(isoVestPlanOf(LOT.id, { kind: "NSO" }, earlyTransferOf({ ...LOT, kind: "NSO" }, EXERCISED), "WITHOUT")).toBeNull();
    const past = { ...LOT, acquiredOn: "2025-12-01" };
    expect(isoVestPlanOf(past.id, past, earlyTransferOf(past, null), "WITHOUT")).toBeNull();
  });
});
