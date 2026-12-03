import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import { PART_YEAR_METHODS } from "../../tax/part-year-residency.js";
import { STATE_TAX_RULES } from "../../tax/tax-data.js";
import { caRsuLowerRateSlots } from "../../tax/supplemental-withholding.js";
import { CA_SCHEDULE_S_STATES, EQUITY_SOURCING_COPY, EQUITY_SOURCING_NOT_REACHED, EQUITY_SOURCING_ROWS, californiaResidentCredit, datedPayOf, executeSourcedPay, planSourcedPay, sourcedPayLineOf, type SourcedPayLine, type SourcingTaxes, type SourcingTimeline } from "../../tax/equity-sourcing.js";

const mi = (year: number, month: number) => year * 12 + month - 1;

/** The engine's full-year state tax on wages alone. */
const st = (wages: number, state: string | null, year: number, cpi = 0) =>
  computeAnnualTax({ ...emptyTaxableIncome(), w2Wages: wages }, "SINGLE", state, year, cpi).stateTax;

const taxesFor = (resident: string | null, agi: number, year: number): SourcingTaxes => ({
  agi,
  residentTax: st(agi, resident, year),
  residentTaxWithout: (removed) => st(agi - removed, resident, year),
  fullYearTax: (s) => st(agi, s, year),
});

/** A plan's residence: `before` until `moveMonth`, `after` from it. */
const timeline = (before: string | null, moveMonth: number, after: string | null): SourcingTimeline => ({
  stateAt: (m) => (m < moveMonth ? before : after),
});

const line = (over: Partial<SourcedPayLine>): SourcedPayLine => ({
  kind: "RSU_VEST",
  amount: 300_000,
  eventMonthIndex: mi(2027, 1),
  grantMonthIndex: mi(2024, 1),
  firstVestMonthIndex: mi(2027, 1),
  vestsInStages: false,
  workRows: [],
  ...over,
});

const run = (l: SourcedPayLine, t: SourcingTimeline, resident: string | null, agi: number, year: number) => {
  const plan = planSourcedPay(l, t);
  return { plan, out: executeSourcedPay([plan], taxesFor(resident, agi, year)) };
};

describe("the sourcing table", () => {
  it("every row is dated and sourced; every state has an engine row and a verified PRORATE or NOT_ALLOCATED reading", () => {
    for (const [code, kinds] of Object.entries(EQUITY_SOURCING_ROWS)) {
      expect(STATE_TAX_RULES[code], code).toBeDefined();
      for (const [kind, r] of Object.entries(kinds)) {
        expect(r!.verifiedOn, `${code} ${kind}`).toBe("2026-10-10");
        expect(r!.source.length, `${code} ${kind}`).toBeGreaterThan(0);
        expect(r!.source.length, `${code} ${kind}`).toBeLessThanOrEqual(60);
        expect(r!.source, `${code} ${kind}`).not.toMatch(/\.\s/);
        if (r!.window !== "NOT_ALLOCATED") expect(PART_YEAR_METHODS[code]?.method, code).toBe("PRORATE");
      }
    }
  });
  it("verifies CA, NY and IL's ISO row only; NY's RSUs are not read", () => {
    expect(Object.keys(EQUITY_SOURCING_ROWS).sort()).toEqual(["CA", "IL", "NY"]);
    expect(EQUITY_SOURCING_ROWS.NY.RSU_VEST).toBeUndefined();
    expect(EQUITY_SOURCING_ROWS.NY.OPTION_SPREAD?.window).toBe("TO_VEST");
    expect(EQUITY_SOURCING_ROWS.CA.OPTION_SPREAD?.window).toBe("TO_EVENT");
    expect([...CA_SCHEDULE_S_STATES].sort()).toEqual(["CO", "IL", "MA", "NJ", "NY"]);
  });
  it("every row no line reaches today is SAID, with its key", () => {
    expect(EQUITY_SOURCING_NOT_REACHED.map((r) => r.kind).sort()).toEqual(["ESPP_ORDINARY", "ISO_AMT_ADJUSTMENT", "ISO_DISQUALIFYING"]);
    for (const r of EQUITY_SOURCING_NOT_REACHED) {
      expect(Object.values(EQUITY_SOURCING_COPY), r.kind).toContain(r.key);
      for (const f of [r.why]) expect(f.trim().length, r.kind).toBeGreaterThan(0);
    }
  });
});

describe("no rows elsewhere and no move: the residence's figure, byte-identical", () => {
  it("a lot with no work-state rows", () => {
    const { plan, out } = run(line({ workRows: [] }), timeline("CA", 0, "CA"), "CA", 500_000, 2027);
    expect(plan.rule).toBe("RESIDENT_ONLY");
    expect(out.stateTax).toBe(st(500_000, "CA", 2027));
    expect(out.says).toEqual([]);
  });
  it("rows naming only the residence, and a no-tax state", () => {
    const { plan, out } = run(line({ workRows: [{ stateCode: "TX", months: 24 }, { stateCode: "CA", months: 12 }] }), timeline("CA", 0, "CA"), "CA", 500_000, 2027);
    expect(plan.rule).toBe("RESIDENT_ONLY");
    expect(out.stateTax).toBe(st(500_000, "CA", 2027));
  });
});

describe("an RSU, CA → TX (moved 1 Jan 2026), vests whole 1 Jan 2027 at $300,000", () => {
  // Rows to the event, as stated: CA 24, TX 12.
  const l = line({ workRows: [{ stateCode: "CA", months: 24 }, { stateCode: "TX", months: 12 }] });
  const t = timeline("CA", mi(2026, 1), "TX");
  it("CA's share 24 ÷ 36 → CA-source $200,000; CA = exactly 0.4 × the engine's full-year CA on $500,000 = 17,648.54; TX $0", () => {
    const { plan, out } = run(l, t, "TX", 500_000, 2027);
    expect(plan.rule).toBe("SOURCED");
    if (plan.rule !== "SOURCED") return;
    expect(plan.sources).toHaveLength(1);
    expect(plan.sources[0].share).toBeCloseTo(2 / 3, 12);
    expect(plan.sources[0].sourceAmount).toBeCloseTo(200_000, 6);
    expect(out.stateTax).toBeCloseTo(0.4 * st(500_000, "CA", 2027), 9);

    expect(out.stateTax).toBeCloseTo(17_648.544, 2);
    expect(out.residentTax).toBe(0);
    expect(out.says).toEqual([{ key: EQUITY_SOURCING_COPY.byMonths, slots: {} }]);
    // *red when* the vest-date state takes the whole RSU (CA $0), or CA taxes all $300,000
    // (0.6 × C = 26,472.82)
    expect(out.stateTax).not.toBeCloseTo(0, 0);
    expect(out.stateTax).not.toBeCloseTo(0.6 * st(500_000, "CA", 2027), 0);
  });
});

describe("an NSO, NY → FL; NY's window is grant → VEST", () => {
  // Granted 1 Jan 2024, vests whole 1 Jan 2025, exercised 1 Jul 2027 for $100,000; still
  // employed. Rows to the event: NY 24, FL 18.
  const l = line({
    kind: "OPTION_SPREAD",
    amount: 100_000,
    eventMonthIndex: mi(2027, 7),
    firstVestMonthIndex: mi(2025, 1),
    workRows: [{ stateCode: "NY", months: 24 }, { stateCode: "FL", months: 18 }],
  });
  const t = timeline("NY", mi(2026, 1), "FL");
  it("V = 12 → min(24, 12) ÷ 12 = 1 → NY-source $100,000; NY = exactly 0.4 × the engine's full-year NY on $250,000 = 6,351.86", () => {
    const { plan, out } = run(l, t, "FL", 250_000, 2027);
    expect(plan.rule).toBe("SOURCED");
    if (plan.rule !== "SOURCED") return;
    expect(plan.sources).toEqual([{ stateCode: "NY", share: 1, sourceAmount: 100_000, bounded: true }]);
    expect(out.stateTax).toBeCloseTo(0.4 * st(250_000, "NY", 2027), 9);
    expect(out.stateTax).toBeCloseTo(6_351.8648, 2);
    expect(out.says).toContainEqual({ key: EQUITY_SOURCING_COPY.windowBound, slots: { state: "NY" } });
    // *red when* the window runs to exercise: 24 ÷ 42 → 3,629.64
    expect(out.stateTax).not.toBeCloseTo(3_660.09, 0);
  });
});

describe("a NY option vesting in STAGES takes the cautious rule until the early-exercise tranches", () => {
  it("NY on the whole $100,000 (the higher of NY and FL): 0.4 × the engine's full-year NY on $250,000", () => {
    const l = line({
      kind: "OPTION_SPREAD",
      amount: 100_000,
      eventMonthIndex: mi(2027, 7),
      firstVestMonthIndex: mi(2025, 1),
      vestsInStages: true,
      workRows: [{ stateCode: "NY", months: 6 }, { stateCode: "FL", months: 36 }],
    });
    const { plan, out } = run(l, timeline("NY", mi(2024, 7), "FL"), "FL", 250_000, 2027);
    expect(plan.rule).toBe("HIGHER_OF");
    if (plan.rule === "HIGHER_OF") expect(plan.reason).toBe("WINDOW_UNKNOWN");
    expect(out.stateTax).toBeCloseTo(0.4 * st(250_000, "NY", 2027), 9);
  });
});

describe("a NY window the stated months cannot answer takes the cautious rule", () => {
  // Rows NY 24, FL 18; a FL resident at the event; 2027, AGI $250,000.
  const rows = [{ stateCode: "NY", months: 24 }, { stateCode: "FL", months: 18 }];
  const t = timeline("NY", mi(2026, 1), "FL");
  it("(a) an NY option VESTED AT GRANT (first vest = grant): that year's wage allocation → HIGHER_OF, WINDOW_UNKNOWN", () => {
    const l = line({ kind: "OPTION_SPREAD", amount: 100_000, eventMonthIndex: mi(2027, 7), firstVestMonthIndex: mi(2024, 1), workRows: rows });
    const plan = planSourcedPay(l, t);
    expect(plan.rule).toBe("HIGHER_OF");
    if (plan.rule === "HIGHER_OF") expect(plan.reason).toBe("WINDOW_UNKNOWN");
  });
  it("(b) an NY restricted-stock line with an 83(b) election: the receipt year's allocation → HIGHER_OF, WINDOW_UNKNOWN", () => {
    const l = line({ kind: "RESTRICTED_STOCK_83B", amount: 100_000, eventMonthIndex: mi(2027, 7), workRows: rows });
    const plan = planSourcedPay(l, t);
    expect(plan.rule).toBe("HIGHER_OF");
    if (plan.rule === "HIGHER_OF") expect(plan.reason).toBe("WINDOW_UNKNOWN");
  });
});

describe("on a line whose window ends before the rows do: V = grant → the FIRST vest", () => {
  // Granted 1 Jan 2024, vests whole 1 Jan 2025, exercised 1 Jul 2027; rows to the event NY 6,
  // FL 36. V = 12 → min(6, 12) ÷ 12 = 0.5 → NY-source $50,000.
  const l = line({
    kind: "OPTION_SPREAD",
    amount: 100_000,
    eventMonthIndex: mi(2027, 7),
    firstVestMonthIndex: mi(2025, 1),
    workRows: [{ stateCode: "NY", months: 6 }, { stateCode: "FL", months: 36 }],
  });
  it("NY = 0.2 × the engine's full-year NY on $250,000 (= 3,175.93)", () => {
    const { plan, out } = run(l, timeline("NY", mi(2024, 7), "FL"), "FL", 250_000, 2027);
    if (plan.rule !== "SOURCED") throw new Error(plan.rule);
    expect(plan.sources[0]).toEqual({ stateCode: "NY", share: 0.5, sourceAmount: 50_000, bounded: true });
    expect(out.stateTax).toBeCloseTo(0.2 * st(250_000, "NY", 2027), 9);
    expect(out.stateTax).toBeCloseTo(3_175.9324, 2);
    // *red when* the window runs to the event (6 ÷ 42 → 907.41)
    expect(out.stateTax).not.toBeCloseTo((6 / 42) * 0.4 * st(250_000, "NY", 2027), 0);
  });
});

describe("the same NSO, CA → FL; CA's window is grant → EXERCISE", () => {
  const l = line({
    kind: "OPTION_SPREAD",
    amount: 100_000,
    eventMonthIndex: mi(2027, 7),
    firstVestMonthIndex: mi(2025, 1),
    workRows: [{ stateCode: "CA", months: 24 }, { stateCode: "FL", months: 18 }],
  });
  const t = timeline("CA", mi(2026, 1), "FL");
  it("24 ÷ 42 = 4/7 → CA-source $57,142.86; CA = exactly (57,142.86 ÷ 250,000) × the engine's full-year CA = 4,344.00", () => {
    const { plan, out } = run(l, t, "FL", 250_000, 2027);
    if (plan.rule !== "SOURCED") throw new Error(plan.rule);
    expect(plan.sources[0].share).toBeCloseTo(4 / 7, 12);
    expect(plan.sources[0].sourceAmount).toBeCloseTo(57_142.857, 3);
    expect(out.stateTax).toBeCloseTo(((100_000 * 4) / 7 / 250_000) * st(250_000, "CA", 2027), 9);

    expect(out.stateTax).toBeCloseTo(4_343.995, 2);
    // *red when* the window stops at vest (CA 100%): 0.4 × 19,004.98 = 7,601.99
    expect(out.stateTax).not.toBeCloseTo(7_601.99, 0);
  });
});

describe("left the company first (Dec 2025): no FL row is stated", () => {
  // The rows are the months worked for THIS company: CA 24, and no FL row (a row of 0 cannot
  // be stored, `api-schemas.ts` months ≥ 1). The engine adds nothing, so the months after
  // leaving are never counted.
  const l = line({
    kind: "OPTION_SPREAD",
    amount: 100_000,
    eventMonthIndex: mi(2027, 7),
    firstVestMonthIndex: mi(2025, 1),
    workRows: [{ stateCode: "CA", months: 24 }],
  });
  it("CA share 1 → CA-source $100,000; CA = 0.4 × the engine's full-year CA on $250,000 = 7,601.99", () => {
    const { plan, out } = run(l, timeline("CA", mi(2026, 1), "FL"), "FL", 250_000, 2027);
    if (plan.rule !== "SOURCED") throw new Error(plan.rule);
    expect(plan.sources[0].share).toBe(1);
    expect(out.stateTax).toBeCloseTo(0.4 * st(250_000, "CA", 2027), 9);

    expect(out.stateTax).toBeCloseTo(7_601.992, 2);
    // *red when* FL months after leaving are counted (24 ÷ 33 → 5,528.72)
    expect(out.stateTax).not.toBeCloseTo(5_528.72, 0);
  });
});

describe("resident on the vest date (TX → CA): CA taxes the WHOLE $300,000", () => {
  const l = line({ workRows: [{ stateCode: "TX", months: 24 }, { stateCode: "CA", months: 12 }] });
  const t = timeline("TX", mi(2026, 1), "CA");
  it("CA = the engine's full-year CA on $500,000 (CA salary $200,000) = 44,121.36 (today's figure); TX $0", () => {
    const { plan, out } = run(l, t, "CA", 500_000, 2027);
    expect(plan.rule).toBe("RESIDENT_ONLY");
    expect(out.stateTax).toBe(st(500_000, "CA", 2027));

    expect(out.stateTax).toBeCloseTo(44_121.36, 2);
    // *red when* CA takes only its third, as a nonresident would: 0.2 × C = 8,824.27
    expect(out.stateTax).not.toBeCloseTo(8_824.27, 0);
  });
});

describe("the CA resident credit (Schedule S), NY → CA", () => {
  // NSO granted 1 Jan 2024, vests whole 1 Jan 2026, exercised 1 Jul 2027 for $200,000; rows NY
  // 24. A CA resident in 2027 with CA salary $300,000 → AGI $500,000.
  const l = line({
    kind: "OPTION_SPREAD",
    amount: 200_000,
    eventMonthIndex: mi(2027, 7),
    firstVestMonthIndex: mi(2026, 1),
    workRows: [{ stateCode: "NY", months: 24 }],
  });
  const t = timeline("NY", mi(2026, 1), "CA");
  const C = st(500_000, "CA", 2027);
  const N = st(500_000, "NY", 2027);
  it("NY = 0.4N = 13,480.42; credit = min(0.4C, 0.4N) = 13,480.42 (NY's limb); CA after = 30,640.94; total = C + max(0, 0.4N − 0.4C) = 44,121.36", () => {
    const { plan, out } = run(l, t, "CA", 500_000, 2027);
    if (plan.rule !== "SOURCED") throw new Error(plan.rule);
    expect(plan.creditBy).toBe("CA_SCHEDULE_S");
    expect(plan.sources).toEqual([{ stateCode: "NY", share: 1, sourceAmount: 200_000, bounded: true }]);
    expect(out.sources[0].tax).toBeCloseTo(0.4 * N, 9);
    expect(out.sources[0].tax).toBeCloseTo(13_480.42, 2);
    expect(out.credit).toBeCloseTo(Math.min(0.4 * C, 0.4 * N), 9);
    expect(out.credit).toBeCloseTo(13_480.42, 2);
    // C(500k) 44,121.36 − NY's limb 13,480.42
    expect(out.residentTax - out.credit).toBeCloseTo(30_640.94, 2);
    expect(out.stateTax).toBeCloseTo(C + Math.max(0, 0.4 * N - 0.4 * C), 9);
    expect(out.stateTax).toBeCloseTo(44_121.36, 2); // = C, since 0.4N < 0.4C
    // *red when* no credit is given (double tax): C + 0.4N = 57,601.78
    expect(out.stateTax).not.toBeCloseTo(57_601.78, 0);
  });
  it("the CA limb binds: AGI $60,000 of which $50,000 NY-sourced → credit 1,366.28, total 2,432.42", () => {
    const small = line({ ...l, amount: 50_000 });
    const { out } = run(small, t, "CA", 60_000, 2027);
    const c = st(60_000, "CA", 2027);
    const n = st(60_000, "NY", 2027);

    expect(c).toBeCloseTo(1_639.53, 2);
    // Single TI 52,000 on 2027 law: 323 + 137.60 + 111.10 + 38,100 × 5.30% = 2,591.00
    expect(n).toBeCloseTo(2_591.0, 2);
    expect(out.sources[0].tax).toBeCloseTo((n * 50) / 60, 9); // the NY limb, 2,159.17
    expect(out.credit).toBeCloseTo((c * 50) / 60, 9); // the CA limb, 1,639.53 × 5/6 = 1,366.275 — the lesser
    expect(out.credit).toBeCloseTo(1_366.275, 2);
    // c − credit + NY limb = 1,639.53 ÷ 6 + 2,159.167 = 2,432.422
    expect(out.stateTax).toBeCloseTo(2_432.422, 2);
  });
  it("the credit never exceeds either limb (Schedule S lines 2–11)", () => {
    expect(californiaResidentCredit({ caTax: 1_000, caAgi: 100, otherTax: 300, otherTaxedAgi: 50, doubleTaxed: 50 })).toBe(300);
    expect(californiaResidentCredit({ caTax: 100, caAgi: 100, otherTax: 300, otherTaxedAgi: 50, doubleTaxed: 50 })).toBe(50);
    expect(californiaResidentCredit({ caTax: 100, caAgi: 100, otherTax: 300, otherTaxedAgi: 50, doubleTaxed: 0 })).toBe(0);
  });
});

describe("an unverified kind: an MA RSU, MA → TX", () => {
  const l = line({ workRows: [{ stateCode: "MA", months: 24 }, { stateCode: "TX", months: 12 }] });
  const t = timeline("MA", mi(2026, 1), "TX");
  it("MA's RSU window is unread → the whole $300,000 to the higher of MA and TX: MA, on all of it (15,000), said", () => {
    const { plan, out } = run(l, t, "TX", 500_000, 2027);
    expect(plan.rule).toBe("HIGHER_OF");
    if (plan.rule !== "HIGHER_OF") return;
    expect(plan.reason).toBe("UNVERIFIED_KIND");
    expect(out.stateTax).toBeCloseTo((st(500_000, "MA", 2027) * 300_000) / 500_000, 9);
    expect(out.stateTax).toBeCloseTo(15_000, 2);
    expect(out.says).toEqual([
      { key: EQUITY_SOURCING_COPY.unverifiedHigher, slots: { states: "MA, TX", taken: "MA", reason: "UNVERIFIED_KIND" } },
    ]);
    // *red when* an unverified 2/3 is printed as verified (10,000), or TX's $0 is used
    expect(out.stateTax).not.toBeCloseTo(10_000, 0);
    expect(out.stateTax).not.toBeCloseTo(0, 0);
  });
});

describe("a move-year line the planner cannot date (an outside taxing state) takes the cautious rule", () => {
  it("CA → TX in July 2027, an RSU vesting in September 2027: HIGHER_OF, MOVE_YEAR", () => {
    const l = line({ eventMonthIndex: mi(2027, 9), firstVestMonthIndex: mi(2027, 9), workRows: [{ stateCode: "CA", months: 42 }, { stateCode: "TX", months: 2 }] });
    const plan = planSourcedPay(l, timeline("CA", mi(2027, 7), "TX"));
    expect(plan.rule).toBe("HIGHER_OF");
    if (plan.rule === "HIGHER_OF") expect(plan.reason).toBe("MOVE_YEAR");
  });
});

describe("the cautious rule's two measures", () => {
  // An IL resident (its credit is unread) with a CA-sourced RSU: the residence's figure is its
  // difference with and without the $300,000; CA's is its proration on the whole. CA's is
  // higher, so CA takes it and IL is computed without it.
  it("IL resident, CA RSU: IL(200k) + C(500k) × 300/500", () => {
    const l = line({ workRows: [{ stateCode: "CA", months: 24 }, { stateCode: "IL", months: 12 }] });
    const { plan, out } = run(l, timeline("CA", mi(2026, 1), "IL"), "IL", 500_000, 2027);
    expect(plan.rule).toBe("HIGHER_OF");
    if (plan.rule === "HIGHER_OF") expect(plan.reason).toBe("UNVERIFIED_CREDIT");
    const ca = (st(500_000, "CA", 2027) * 300_000) / 500_000;
    expect(ca).toBeGreaterThan(st(500_000, "IL", 2027) - st(200_000, "IL", 2027));
    expect(out.residentTax).toBe(st(200_000, "IL", 2027));
    expect(out.stateTax).toBeCloseTo(st(200_000, "IL", 2027) + ca, 9);
  });
  it("a tie, or the residence higher, keeps the residence: nothing moves", () => {
    const l = line({ workRows: [{ stateCode: "MA", months: 24 }, { stateCode: "CA", months: 12 }] });
    const { out } = run(l, timeline("MA", mi(2026, 1), "CA"), "CA", 500_000, 2027);
    expect(out.residentTax).toBe(st(500_000, "CA", 2027));
    expect(out.stateTax).toBe(st(500_000, "CA", 2027));
  });
});

describe("a graduated pair: a NY RSU, NY → TX", () => {
  const l = line({ workRows: [{ stateCode: "NY", months: 24 }, { stateCode: "TX", months: 12 }] });
  it("NY = 0.6 × N(500k) 33,701.05 = 20,220.63 (the proration form); TX $0", () => {
    const { plan, out } = run(l, timeline("NY", mi(2026, 1), "TX"), "TX", 500_000, 2027);
    expect(plan.rule).toBe("HIGHER_OF");
    expect(out.stateTax).toBeCloseTo(0.6 * st(500_000, "NY", 2027), 9);
    expect(out.stateTax).toBeCloseTo(20_220.63, 2);

    expect(out.stateTax).not.toBeCloseTo(st(500_000, "NY", 2027) - st(200_000, "NY", 2027), 0);
    expect(out.stateTax).not.toBeCloseTo(st(300_000, "NY", 2027), 0);
    expect(out.stateTax).not.toBeCloseTo(13_480.42, 0);
  });
});

describe("datedPayOf — a line dated into a move year", () => {
  const caToTx = { periods: [{ stateCode: "CA", cityCode: null, fromMonth: 1 }, { stateCode: "TX", cityCode: null, fromMonth: 7 }] };
  it("line (a CA RSU vesting in February while resident): dated to February, no source share needed", () => {
    const d = datedPayOf(line({ eventMonthIndex: mi(2026, 2), workRows: [{ stateCode: "CA", months: 25 }] }), caToTx, 2026);
    expect(d).toEqual({ month: 2, amount: 300_000, sourceShares: [] });
  });
  it("line (vests October, a TX resident; rows CA 30, TX 3): CA's source share 30/33", () => {
    const d = datedPayOf(line({ eventMonthIndex: mi(2026, 10), workRows: [{ stateCode: "CA", months: 30 }, { stateCode: "TX", months: 3 }] }), caToTx, 2026);
    expect(d?.month).toBe(10);
    expect(d?.sourceShares).toHaveLength(1);
    expect(d?.sourceShares[0].stateCode).toBe("CA");
    expect(d?.sourceShares[0].share).toBeCloseTo(30 / 33, 12);
  });
  it("cannot be dated: a taxing state outside the year's residences, or an unverified kind in a nonresident period", () => {
    expect(datedPayOf(line({ eventMonthIndex: mi(2026, 10), workRows: [{ stateCode: "NY", months: 24 }] }), caToTx, 2026)).toBeNull();
    const nyToTx = { periods: [{ stateCode: "NY", cityCode: null, fromMonth: 1 }, { stateCode: "TX", cityCode: null, fromMonth: 7 }] };
    expect(datedPayOf(line({ eventMonthIndex: mi(2026, 10), workRows: [{ stateCode: "NY", months: 24 }] }), nyToTx, 2026)).toBeNull();
    // …but the residence on the recognition date takes all of it, its row unread
    expect(datedPayOf(line({ eventMonthIndex: mi(2026, 3), workRows: [{ stateCode: "NY", months: 24 }] }), nyToTx, 2026)).toEqual({ month: 3, amount: 300_000, sourceShares: [] });
  });
});

describe("sourcedPayLineOf — a lot's pay line as a sourced line", () => {
  const lot = {
    kind: "NSO",
    grantedOn: "2024-01-01",
    vestingStartsOn: "2024-01-01",
    vestingMonths: 12,
    cliffMonths: 12,
    vestingEveryMonths: null,
    election83b: null,
    workStates: [{ stateCode: "NY", months: 24 }],
  };
  it("an NSO vesting whole after a 12-month cliff: OPTION_SPREAD, first vest Jan 2025, one vest", () => {
    expect(sourcedPayLineOf(lot, { amount: 100_000, monthIndex: mi(2027, 7), cashedOut: false })).toEqual({
      kind: "OPTION_SPREAD",
      amount: 100_000,
      eventMonthIndex: mi(2027, 7),
      grantMonthIndex: mi(2024, 1),
      firstVestMonthIndex: mi(2025, 1),
      vestsInStages: false,
      workRows: [{ stateCode: "NY", months: 24 }],
    });
  });
  it("four years monthly after a one-year cliff vests in stages; an unvested option cashed out vests at the deal", () => {
    const staged = { ...lot, vestingMonths: 48, vestingEveryMonths: 1 };
    const l = sourcedPayLineOf(staged, { amount: 1, monthIndex: mi(2024, 6), cashedOut: true });
    expect(l.vestsInStages).toBe(true);
    expect(l.firstVestMonthIndex).toBe(mi(2024, 6));
  });
  it("the kinds: RSU → RSU_VEST; founder stock → restricted stock (83(b) → the receipt year's); unknown → other pay", () => {
    const at = { amount: 1, monthIndex: 0, cashedOut: false };
    expect(sourcedPayLineOf({ ...lot, kind: "RSU" }, at).kind).toBe("RSU_VEST");
    expect(sourcedPayLineOf({ ...lot, kind: "FOUNDER_STOCK" }, at).kind).toBe("RESTRICTED_STOCK_VEST");
    expect(sourcedPayLineOf({ ...lot, kind: "BOUGHT", election83b: "YES" }, at).kind).toBe("RESTRICTED_STOCK_83B");
    expect(sourcedPayLineOf({ ...lot, kind: "UNKNOWN" }, at).kind).toBe("OTHER_PAY");
  });
});

describe("the words map holds exactly the transcribable the equity-sourcing keys", () => {
  it("the CA RSU line's two rates come from the one table, for the pay's year; none where a row is missing", () => {
    expect(caRsuLowerRateSlots(2026)).toEqual({ rate: 0.066, optionRate: 0.1023 });
    expect(caRsuLowerRateSlots(2027)).toBeNull();
  });
});
