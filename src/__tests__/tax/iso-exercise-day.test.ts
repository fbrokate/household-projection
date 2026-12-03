import { describe, it, expect } from "vitest";
import { ELECTION_83B_SAID, earlyTransferOf, isoDispositionOfVestSlice, lotSlicesSold } from "../../tax/equity-income.js";
import { ISO_DISPOSITION_SAID, isoExerciseOnFile } from "../../tax/iso-dispositions.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";

const CASE_6E_LOT: EngineEquityLot = {
  id: "iso",
  memberId: "A",
  issuerName: "Startup",
  kind: "ISO",
  shares: 12_000,
  grantedOn: "2024-01-01",
  grantedMonthOnly: false,
  acquiredOn: "2025-12-01",
  acquiredMonthOnly: false,
  pricePaidPerShare: 1,
  valueAtAcquisitionPerShare: 1,
  costBasisTotal: null,
  fmv409aPerShare: 6,
  fmv409aOn: "2026-01-01",
  election83b: "NO",
  qsbsAnswer: null,
  section1244Answer: null,
  vestingStartsOn: "2026-01-01",
  vestingStartsMonthOnly: false,
  vestingMonths: 12,
  cliffMonths: 0,
  vestingEveryMonths: 1,
  exerciseWindowDays: null,
  sourceType: "STATED_ESTIMATE",
  workStates: [],
};

const exercise = isoExerciseOnFile(CASE_6E_LOT, null);
const tranche = { vestedOn: "2026-06-01", amtAtVest: false } as const;
const sell = (soldOn: string, lot: EngineEquityLot = CASE_6E_LOT, vest = tranche) =>
  isoDispositionOfVestSlice(lot, exercise, { soldOn, proceeds: 10 * 1_000, sharesSold: 1_000 }, vest);

describe("(a) — sold 1 Jan 2027: QUALIFYING, both tests from the exercise", () => {
  const d = sell("2027-01-01");
  it("the tests: two years from the grant (2 Jan 2026), one year from the EXERCISE (2 Dec 2026) — never from the vest", () => {
    expect(d.grantTestFrom).toBe("2026-01-02");
    expect(d.exerciseTestFrom).toBe("2026-12-02");
    expect(d.qualifying).toBe(true);
  });
  it("pay 0, basis the strike (1,000), gain 9,000, long term — held from the exercise", () => {
    expect(d.pay).toBe(0);
    expect(d.basis).toBe(1_000);
    expect(d.gain).toBe(9_000);
    expect(d.longTerm).toBe(true);
    expect(d.heldFrom).toBeUndefined(); // the exercise day (`exercise.exercisedOn`)
    expect(d.exercise.exercisedOn).toBe("2025-12-01");
    expect(d.said).not.toContain(ISO_DISPOSITION_SAID.payFromVest);
  });
});

describe("(b) — sold 1 Jul 2026: disqualifying, measured by §83(a) at the vest", () => {
  const d = sell("2026-07-01");
  it("pay (6 − 1) × 1,000 = 5,000 — the vest's 409A, never the exercise value", () => {
    expect(d.qualifying).toBe(false);
    expect(d.pay).toBe(5_000);
  });
  it("basis 6,000, gain 4,000, SHORT term — held from the vest, 1 Jun 2026", () => {
    expect(d.basis).toBe(6_000);
    expect(d.gain).toBe(4_000);
    expect(d.longTerm).toBe(false);
    expect(d.heldFrom).toBe("2026-06-01");

    expect(d.longTermFrom).toBe("2026-12-02");
  });
  it("the dates shown stay the exercise's; `pay_from_vest` speaks in its `vest_value` arm, `{vestOn}` the vest", () => {
    expect(d.exerciseTestFrom).toBe("2026-12-02");
    expect(d.said).toEqual(expect.arrayContaining([ISO_DISPOSITION_SAID.qualifiesFrom, ISO_DISPOSITION_SAID.disqualifyingPay, ISO_DISPOSITION_SAID.payFromVest]));
    expect(d.payFromVest).toEqual({ arm: "vest_value", vestOn: "2026-06-01" });
  });
  it("no current 409A for the vest → the bound, the `vest_value_missing` arm", () => {
    const stale = sell("2026-07-01", { ...CASE_6E_LOT, fmv409aOn: "2025-01-01" });
    expect(stale.payFromVest).toEqual({ arm: "vest_value_missing", vestOn: "2026-06-01" });
    // Short term with no value: all gain — 10,000 − 1,000.
    expect(stale.pay).toBe(0);
    expect(stale.gain).toBe(9_000);
    expect(stale.said).not.toContain(ISO_DISPOSITION_SAID.valueAtExerciseAsked);
  });
  it("the AMT reads the vest only where the plan took the vest's preference (`amtAtVest`); otherwise none", () => {
    expect(d.isoDispositionAmtReversal).toBe(0);
    expect(d.amtDispositionAdjustment).toBe(0);
  });
});

describe("the slice carries its vest — and `iso_transfer_day_vest_taken` is retired", () => {
  const early = earlyTransferOf(CASE_6E_LOT, null);
  it("the lot is an early transfer; its vest slices carry `vestedOn`, the at-transfer group none", () => {
    expect(early.status).toBe("EARLY");
    const slices = lotSlicesSold(CASE_6E_LOT, { early, arm: "WITHOUT", sharesSold: 12_000, soldBefore: 0, soldOn: "2027-06-01", payLines: [] });
    expect(slices.length).toBeGreaterThan(1);
    for (const s of slices) {
      expect(s.vestedOn).toBe(s.acquiredOn);
      expect(s.said as readonly string[]).not.toContain("equity83b.said.iso_transfer_day_vest_taken");
    }
  });
  it("the key is no longer a key of ELECTION_83B_SAID", () => {
    expect(Object.values(ELECTION_83B_SAID) as string[]).not.toContain("equity83b.said.iso_transfer_day_vest_taken");
  });
});

describe("the once-long-term day is the qualifying day, under both answers", () => {
  const both = [
    ["NO", tranche],
    ["YES", { ...tranche, amtAtExercise: true }],
  ] as const;
  it.each(both)("the worked example: a disqualifying sale's once-long-term day is 2 Dec 2026", (_a, vest) => {
    expect(sell("2026-07-01", CASE_6E_LOT, vest).longTermFrom).toBe("2026-12-02");
  });
  it.each(both)("the worked example: the 1 Jun 2026 tranche sold 1 Jan 2027 — qualifying, pay 0, gain 9,000 long term", (_a, vest) => {
    expect(sell("2027-01-01", CASE_6E_LOT, vest)).toMatchObject({ qualifying: true, pay: 0, gain: 9_000, longTerm: true });
  });
  it.each(both)("the worked example: granted 1 Jun 2025 → 2 Jun 2027 (the grant test binds)", (_a, vest) => {
    const late = { ...CASE_6E_LOT, grantedOn: "2025-06-01" };
    expect(isoDispositionOfVestSlice(late, isoExerciseOnFile(late, null), { soldOn: "2026-07-01", proceeds: 10_000, sharesSold: 1_000 }, vest).longTermFrom).toBe(
      "2027-06-02",
    );
  });
  it("a tranche vesting after both tests: its own vest day binds (an unvested share cannot be sold)", () => {
    const early = isoDispositionOfVestSlice(
      { ...CASE_6E_LOT, acquiredOn: "2026-01-01" },
      isoExerciseOnFile({ ...CASE_6E_LOT, acquiredOn: "2026-01-01" }, null),
      { soldOn: "2026-12-01", proceeds: 10_000, sharesSold: 1_000 },
      { vestedOn: "2027-03-01", amtAtVest: false },
    );
    expect(early.longTermFrom).toBe("2027-03-01");
  });
  it("under YES, a slice exercised and sold in the same year carries no AMT adjustment and no reversal", () => {
    const ex = { ...exercise, exercisedOn: "2026-01-15", valuePerShare: 3 };
    const d = isoDispositionOfVestSlice(CASE_6E_LOT, ex, { soldOn: "2026-07-01", proceeds: 10_000, sharesSold: 1_000 }, { ...tranche, amtAtExercise: true });
    expect(d.qualifying).toBe(false);
    expect([d.amtDispositionAdjustment, d.isoDispositionAmtReversal]).toEqual([0, 0]);
  });
});
