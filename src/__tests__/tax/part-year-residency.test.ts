import { describe, expect, it } from "vitest";
import { STATE_TAX_RULES } from "../../tax/tax-data.js";
import {
  PART_YEAR_METHODS,
  RESIDENCY_COPY,
  allocateYearIncome,
  isMoveYear,
  moveStateContractError,
  normalisePeriods,
  planYearResidency,
  resolveMoveMonths,
  residencyForYear,
  type YearResidency,
} from "../../tax/part-year-residency.js";

const move = (a: string | null, b: string | null, fromMonth = 7, extra: Partial<YearResidency> = {}): YearResidency => ({
  periods: [
    { stateCode: a, cityCode: null, fromMonth: 1 },
    { stateCode: b, cityCode: null, fromMonth },
  ],
  ...extra,
});
const totals = (agi: number, lt = 0, st = 0) => ({ agi, longTermCapitalGains: lt, shortTermCapitalGains: st });

describe("the method table", () => {
  it("every row is dated, sourced and has an engine state row", () => {
    for (const [code, row] of Object.entries(PART_YEAR_METHODS)) {
      expect(row.verifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      // the source is a terse citation token — provenance data, never a sentence
      expect(row.source.length, code).toBeGreaterThan(0);
      expect(row.source.length, code).toBeLessThanOrEqual(60);
      expect(row.source, code).not.toMatch(/\.\s/);
      expect(STATE_TAX_RULES[code], code).toBeDefined();
      // a NONE row is a state the engine computes no tax for
      if (row.method === "NONE") expect(STATE_TAX_RULES[code].type).toBe("none");
    }
  });
  it("verifies the no-tax states, IL, CA, NY and CO — and nothing else", () => {
    expect(Object.keys(PART_YEAR_METHODS).sort()).toEqual(
      ["AK", "CA", "CO", "FL", "IL", "NH", "NV", "NY", "SD", "TN", "TX", "WA", "WY"].sort(),
    );
    expect(PART_YEAR_METHODS.IL.method).toBe("PERIOD_INCOME");
    expect(PART_YEAR_METHODS.CA.method).toBe("PRORATE");
    expect(PART_YEAR_METHODS.NY.method).toBe("PRORATE");
    expect(PART_YEAR_METHODS.CO.method).toBe("PRORATE");
  });
});

describe("the move month's two sides", () => {
  it("NEW: the move counts from its month; OLD: from the month after", () => {
    expect(resolveMoveMonths(move("IL", "TX"), "NEW").map((p) => [p.stateCode, p.fromMonth])).toEqual([
      ["IL", 1],
      ["TX", 7],
    ]);
    expect(resolveMoveMonths(move("IL", "TX"), "OLD").map((p) => [p.stateCode, p.fromMonth])).toEqual([
      ["IL", 1],
      ["TX", 8],
    ]);
  });
  it("a January move: NEW is the whole year elsewhere; OLD keeps January home", () => {
    expect(resolveMoveMonths(move("NY", "FL", 1), "NEW").map((p) => [p.stateCode, p.fromMonth])).toEqual([["FL", 1]]);
    expect(resolveMoveMonths(move("NY", "FL", 1), "OLD").map((p) => [p.stateCode, p.fromMonth])).toEqual([
      ["NY", 1],
      ["FL", 2],
    ]);
  });
  it("a December move counted OLD leaves the year to the old residence", () => {
    expect(resolveMoveMonths(move("IL", "TX", 12), "OLD").map((p) => p.stateCode)).toEqual(["IL"]);
  });
  it("a move year is one with a move in it", () => {
    expect(isMoveYear(move("IL", "TX", 1))).toBe(true);
    expect(isMoveYear({ periods: [{ stateCode: "TX", cityCode: null, fromMonth: 1 }] })).toBe(false);
  });
  it("a malformed residency is a caller's bug: it throws", () => {
    expect(() => resolveMoveMonths({ periods: [] }, "NEW")).toThrow();
    expect(() => resolveMoveMonths({ periods: [{ stateCode: "IL", cityCode: null, fromMonth: 2 }] }, "NEW")).toThrow();
    expect(() =>
      resolveMoveMonths(
        {
          periods: [
            { stateCode: "IL", cityCode: null, fromMonth: 1 },
            { stateCode: "TX", cityCode: null, fromMonth: 5 },
            { stateCode: "CA", cityCode: null, fromMonth: 4 },
          ],
        },
        "NEW",
      ),
    ).toThrow();
  });
});

describe("periods and their income", () => {
  it("months count from each period's start; neighbours of one residence merge", () => {
    const ps = normalisePeriods([
      { stateCode: "il", cityCode: null, fromMonth: 1 },
      { stateCode: "IL", cityCode: null, fromMonth: 3 },
      { stateCode: "TX", cityCode: null, fromMonth: 7 },
    ]);
    expect(ps.map((p) => [p.stateCode, p.fromMonth, p.months, p.method])).toEqual([
      ["IL", 1, 6, "PERIOD_INCOME"],
      ["TX", 7, 6, "NONE"],
    ]);
  });
  it("split counted OLD: wages by months (7 in IL), the dated September gain to Texas", () => {
    const ps = normalisePeriods(resolveMoveMonths(move("IL", "TX"), "OLD"));
    const out = allocateYearIncome(ps, [{ month: 9, longTerm: 1_000_000, shortTerm: 0 }], totals(1_240_000, 1_000_000));
    expect(out[0].agi).toBeCloseTo(140_000, 9);
    expect(out[0].longTermCapitalGains).toBe(0);
    expect(out[1].agi).toBeCloseTo(1_100_000, 9);
    expect(out[1].longTermCapitalGains).toBe(1_000_000);
  });
  it("a sale dated IN the move month follows the month's side", () => {
    const gain = [{ month: 7, longTerm: 500_000, shortTerm: 0 }];
    const asNew = allocateYearIncome(normalisePeriods(resolveMoveMonths(move("IL", "TX"), "NEW")), gain, totals(500_000, 500_000));
    const asOld = allocateYearIncome(normalisePeriods(resolveMoveMonths(move("IL", "TX"), "OLD")), gain, totals(500_000, 500_000));
    expect(asNew[1].longTermCapitalGains).toBe(500_000);
    expect(asOld[0].longTermCapitalGains).toBe(500_000);
  });
  it("an undated gain and every other undated dollar splits by months", () => {
    const ps = normalisePeriods(resolveMoveMonths(move("IL", "TX", 4), "NEW"));
    const out = allocateYearIncome(ps, undefined, totals(120_000, 12_000));
    expect(out[0].agi).toBeCloseTo(30_000, 9);
    expect(out[0].longTermCapitalGains).toBeCloseTo(3_000, 9);
    expect(out[0].share).toBeCloseTo(0.25, 12);
  });
});

describe("the decision", () => {
  it("the home all year computes as today", () => {
    expect(planYearResidency({ periods: [{ stateCode: "CA", cityCode: null, fromMonth: 1 }] }, { stateCode: "CA", cityCode: null }, totals(1), "NEW").kind).toBe("HOME");
  });
  it("two verified states, one move → PART_YEAR, said", () => {
    const p = planYearResidency(move("IL", "TX"), { stateCode: "IL", cityCode: null }, totals(300_000), "NEW");
    expect(p.kind === "MOVE" && p.move.kind).toBe("PART_YEAR");
    expect(p.kind === "MOVE" && p.cautious).toBe(false);
    expect(p.says.map((s) => s.key)).toEqual([RESIDENCY_COPY.assumesMove, RESIDENCY_COPY.undatedByPeriod]);
  });
  it("an unverified state → HIGHER_OF; two moves in a year → HIGHER_OF", () => {
    const p = planYearResidency(move("MA", "TX"), { stateCode: "MA", cityCode: null }, totals(300_000), "NEW");
    expect(p.kind === "MOVE" && p.move.kind).toBe("HIGHER_OF");
    const two = planYearResidency(
      {
        periods: [
          { stateCode: "IL", cityCode: null, fromMonth: 1 },
          { stateCode: "TX", cityCode: null, fromMonth: 4 },
          { stateCode: "CA", cityCode: null, fromMonth: 9 },
        ],
      },
      { stateCode: "IL", cityCode: null },
      totals(300_000),
      "NEW",
    );
    expect(two.kind === "MOVE" && two.move.kind).toBe("HIGHER_OF");
  });
  it("a side with no row, or no state on file, is cautious and said", () => {
    const p = planYearResidency(move("CA", "OR"), { stateCode: "CA", cityCode: null }, totals(300_000), "NEW");
    expect(p.kind === "MOVE" && p.cautious).toBe(true);
    expect(p.says).toContainEqual({ key: RESIDENCY_COPY.noRow, slots: { state: "OR" } });
    const n = planYearResidency(move(null, "CA"), { stateCode: null, cityCode: null }, totals(300_000), "NEW");
    expect(n.kind === "MOVE" && n.cautious).toBe(true);
    expect(n.says).toContainEqual({ key: RESIDENCY_COPY.noRow, slots: { state: null } });
  });
  it("a verified pair is never cautious", () => {
    const p = planYearResidency(move("CA", "TX"), { stateCode: "CA", cityCode: null }, totals(300_000), "NEW");
    expect(p.kind === "MOVE" && p.cautious).toBe(false);
  });
  it("Washington is cautious only for a DATED long-term gain in the move year", () => {
    const home = { stateCode: "CA", cityCode: null };
    const dated = { datedGains: [{ month: 9, longTerm: 1, shortTerm: 0 }] };
    const yes = planYearResidency(move("CA", "WA", 7, dated), home, totals(300_000, 1), "NEW");
    expect(yes.kind === "MOVE" && yes.cautious).toBe(true);
    // an undated gain (a draw, a probe's gain) never flips it
    const undated = planYearResidency(move("CA", "WA"), home, totals(300_000, 50_000), "NEW");
    expect(undated.kind === "MOVE" && undated.cautious).toBe(false);
    // a later Washington year is a Washington year
    const later = planYearResidency({ periods: [{ stateCode: "WA", cityCode: null, fromMonth: 1 }], ...dated }, home, totals(300_000, 1), "NEW");
    expect(later.kind === "MOVE" && later.cautious).toBe(false);
  });
  it("a move year touching NYC says the full-year city; a move into NY says no city", () => {
    const out = planYearResidency(
      { periods: [{ stateCode: "NY", cityCode: "NYC", fromMonth: 1 }, { stateCode: "TX", cityCode: null, fromMonth: 7 }] },
      { stateCode: "NY", cityCode: "NYC" },
      totals(300_000),
      "NEW",
    );
    expect(out.kind === "MOVE" && out.move.kind === "PART_YEAR" && out.move.cityCode).toBe("NYC");
    const into = planYearResidency(move("TX", "NY"), { stateCode: "TX", cityCode: null }, totals(300_000), "NEW");
    expect(into.says).toContainEqual({ key: RESIDENCY_COPY.noCityOnMove, slots: { state: "NY" } });
  });
});

describe("the timeline (built like the year-keyed filing step)", () => {
  const home = { stateCode: "NY", cityCode: "NYC" };
  const at = (y: number, m: number) => y * 12 + m - 1;
  it("no move, or a year before it, is null", () => {
    expect(residencyForYear(home, [], 2026)).toBeNull();
    expect(residencyForYear(home, [{ monthIndex: at(2027, 7), toStateCode: "TX" }], 2026)).toBeNull();
  });
  it("the move year opens at home and moves in its month; later years live in the new state, the city gone", () => {
    const moves = [{ monthIndex: at(2027, 7), toStateCode: "TX" }];
    expect(residencyForYear(home, moves, 2027)).toEqual({
      periods: [
        { stateCode: "NY", cityCode: "NYC", fromMonth: 1 },
        { stateCode: "TX", cityCode: null, fromMonth: 7 },
      ],
    });
    expect(residencyForYear(home, moves, 2030)).toEqual({ periods: [{ stateCode: "TX", cityCode: null, fromMonth: 1 }] });
  });
  it("the latest move on or before the year wins; a move back home is null after it", () => {
    const moves = [
      { monthIndex: at(2028, 3), toStateCode: "NY" },
      { monthIndex: at(2027, 7), toStateCode: "TX" },
    ];
    expect(residencyForYear({ stateCode: "NY", cityCode: null }, moves, 2027)?.periods.at(-1)?.stateCode).toBe("TX");
    expect(residencyForYear({ stateCode: "NY", cityCode: null }, moves, 2029)).toBeNull();
  });
  it("two moves in one month are both kept", () => {
    const moves = [
      { monthIndex: at(2027, 7), toStateCode: "NV" },
      { monthIndex: at(2027, 7), toStateCode: "TX" },
    ];
    expect(residencyForYear({ stateCode: "CA", cityCode: null }, moves, 2027)?.periods.map((p) => [p.stateCode, p.fromMonth])).toEqual([
      ["CA", 1],
      ["NV", 7],
      ["TX", 7],
    ]);
  });
  it("a January move keeps its opening residence, so the month can count to either side", () => {
    expect(residencyForYear(home, [{ monthIndex: at(2027, 1), toStateCode: "FL" }], 2027)).toEqual({
      periods: [
        { stateCode: "NY", cityCode: "NYC", fromMonth: 1 },
        { stateCode: "FL", cityCode: null, fromMonth: 1 },
      ],
    });
  });
});

describe("the write contract", () => {
  it("a code rides only on RELOCATION, and names a jurisdiction", () => {
    expect(moveStateContractError("RELOCATION", "TX")).toBeNull();
    expect(moveStateContractError("RELOCATION", "OR")).toBeNull();
    expect(moveStateContractError("RELOCATION", null)).toBeNull();
    expect(moveStateContractError("CUSTOM", undefined)).toBeNull();
    expect(moveStateContractError("CUSTOM", "TX")).not.toBeNull();
    expect(moveStateContractError("RELOCATION", "ZZ")).not.toBeNull();
    expect(moveStateContractError("RELOCATION", "tx")).not.toBeNull();
    expect(moveStateContractError("RELOCATION", "Texas")).not.toBeNull();
    expect(moveStateContractError("RELOCATION", 7)).not.toBeNull();
  });
});
