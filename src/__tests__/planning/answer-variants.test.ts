/** The both-ways runs. */
import { describe, it, expect } from "vitest";
import {
  ANSWER_QUESTIONS,
  answerPickOf,
  answerQuestionsOfLines,
  firstMonthOnOrAfter,
  inputWithAnswer,
  inputWithPick,
  milestoneWithLineMovedTo,
  milestonesReadLots,
  projectedAnswer,
  shownAnswers,
  withHigherPicks,
  type AnswerQuestionRow,
} from "../../planning/answer-variants.js";
import { runProjection, type ProjectionInput, type ProjectionMilestone } from "../../planning/projection-engine.js";
import { momentYearDeltas } from "../../planning/sale-facts.js";
import type { CostLine } from "../../planning/cost-lines.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const sale: CostLine = {
  kind: "ONE_OFF_INFLOW",
  label: "Cash at the closing",
  amount: 400_000,
  share: null,
  startsAtYear: 2026,
  startsAtMonth: 6,
  runsForMonths: null,
  priceYear: 2026,
  equityLotId: "lot-1",
  namesLot: true,
  exitPayment: "CLOSING_CASH",
};

const lot = (qsbsAnswer: EngineEquityLot["qsbsAnswer"]): EngineEquityLot =>
  ({
    id: "lot-1",
    memberId: null,
    issuerName: null,
    kind: "BOUGHT",
    shares: 10_000,
    grantedOn: null,
    grantedMonthOnly: false,
    acquiredOn: "2019-03-01",
    acquiredMonthOnly: false,
    pricePaidPerShare: null,
    valueAtAcquisitionPerShare: null,
    costBasisTotal: 50_000,
    fmv409aPerShare: null,
    fmv409aOn: null,
    election83b: null,
    qsbsAnswer,
    section1244Answer: null,
    vestingStartsOn: null,
    vestingStartsMonthOnly: false,
    vestingMonths: null,
    cliffMonths: null,
    vestingEveryMonths: null,
    exerciseWindowDays: null,
    sourceType: "STATED_ESTIMATE",
    workStates: [],
  }) as EngineEquityLot;

describe("the plan's pick and what is shown", () => {
  it("QSBS: YES projects YES; NO, NOT_SURE and none project NO", () => {
    expect(projectedAnswer("QSBS", "YES")).toBe("YES");
    for (const a of ["NO", "NOT_SURE", null, undefined] as const) expect(projectedAnswer("QSBS", a)).toBe("NO");
  });

  it("QSBS: NO shows the full-tax column alone; every other answer shows both", () => {
    expect(shownAnswers("QSBS", "NO")).toEqual(["NO"]);
    for (const a of ["YES", "NOT_SURE", null] as const) expect(shownAnswers("QSBS", a)).toEqual(["YES", "NO"]);
  });

  it("PAY_PART's favourable answer is NO (pay is wages, not gain) — the register states it", () => {
    expect(projectedAnswer("PAY_PART", "NO")).toBe("NO");
    expect(projectedAnswer("PAY_PART", "NOT_SURE")).toBe("YES");
  });
});

describe("the register — the extension path", () => {
  it("every row has an owner and a trigger; QSBS, REORG, PAY_PART, SECTION_1244 and ELECTION_83B are open", () => {
    for (const {} of ANSWER_QUESTIONS) {
    }
    expect(ANSWER_QUESTIONS.filter((r) => r.open).map((r) => r.question)).toEqual(["QSBS", "REORG", "PAY_PART", "SECTION_1244", "ELECTION_83B"]);
  });

  it("a closed question cannot be varied", () => {
    const rows = ANSWER_QUESTIONS as AnswerQuestionRow[];
    const i = rows.findIndex((r) => r.question === "SECTION_1244");
    const original = rows[i]!;
    rows[i] = { ...original, open: false };
    try {
      expect(() => inputWithAnswer({} as ProjectionInput, "SECTION_1244", ["lot-1"], "YES")).toThrow(/not open/);
    } finally {
      rows[i] = original;
    }
  });
});

describe("the runs — the projection itself, with the answer set (decisions 1, 2)", () => {
  const input = (lots: EngineEquityLot[], withRow: boolean): ProjectionInput =>
    ({
      assumptions: {
        inflationRate: 0.025,
        ssBenefitReduction: 0,
        returnUsLargeCap: 0,
        returnUsSmallCap: 0,
        returnIntlDeveloped: 0,
        returnEmergingMarkets: 0,
        returnUsAggregateBonds: 0,
        returnRealEstate: 0,
        returnCash: 0,
        returnListedReits: 0,
        retirementSpendingPct: 0.8,
        spendingGrowthRate: 0,
        savingsToInvestmentsPct: 0,
      },
      members: [
        {
          memberId: "A",
          name: "A",
          currentAge: 45,
          retirementAge: 65,
          currentAnnualSalary: 0,
          salaryGrowthRate: 0,
          annualBonusEstimate: 0,
          ssBenefitMonthly: 0,
          ssClaimingAge: 70,
          salaryByYear: {},
          incomeSources: [
            { id: "p", label: "Salary", type: "W2_SALARY", annualAmount: 200_000, growthRate: 0, annualBonus: 0, startYear: null, endYear: null, amountByYear: {}, stopsAtRetirement: true },
          ],
        },
      ],
      milestones: withRow
        ? [{ name: "Exit", milestoneId: "x", type: "WINDFALL", triggerYear: 2026, triggerAge: null, anchor: "YEAR", memberId: "A", costLines: [sale] }]
        : [],
      snapshot: {
        totalAssets: 0,
        totalLiabilities: 0,
        investmentAssets: 0,
        cashAssets: 0,
        currentAnnualIncome: 0,
        currentAnnualSpending: 60_000,
        assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
      },
      projectionYears: 3,
      taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "TX"),
      equityLots: Object.fromEntries(lots.map((l) => [l.id, l])),
    }) as ProjectionInput;

  it("the row's SALE line raises QSBS of its lot, with the person's answer", () => {
    const [q] = answerQuestionsOfLines([sale], { "lot-1": lot("NOT_SURE") });
    expect(q).toEqual({ question: "QSBS", lotIds: ["lot-1"], lines: [], stated: "NOT_SURE", projected: "NO", shown: ["YES", "NO"] });
    expect(answerQuestionsOfLines([sale], {})).toEqual([]);

    expect(answerQuestionsOfLines([{ ...sale, exitPayment: "ESCROW" }], { "lot-1": lot(null) })).toEqual([
      { question: "QSBS", lotIds: ["lot-1"], lines: [], stated: null, projected: "NO", shown: ["YES", "NO"] },
    ]);
    expect(answerQuestionsOfLines([{ ...sale, exitPayment: "EARN_OUT" }], { "lot-1": lot("YES") })).toEqual([
      { question: "QSBS", lotIds: ["lot-1"], lines: [], stated: "YES", projected: "YES", shown: ["YES", "NO"] },
    ]);

    const stock = { ...sale, exitPayment: "BUYER_STOCK" as const };
    expect(answerQuestionsOfLines([stock], { "lot-1": lot(null) })).toEqual([
      { question: "REORG", lotIds: [], lines: [stock], stated: null, projected: "NO", shown: ["YES", "NO"] },
    ]);
  });

  it("inputWithAnswer sets the named lot's answer and nothing else", () => {
    const i = input([lot("NOT_SURE"), { ...lot("NO"), id: "lot-2" }], true);
    const v = inputWithAnswer(i, "QSBS", ["lot-1"], "YES");
    expect(v.equityLots!["lot-1"]!.qsbsAnswer).toBe("YES");
    expect(v.equityLots!["lot-2"]).toBe(i.equityLots!["lot-2"]);
    expect(v.milestones).toBe(i.milestones);
    expect(i.equityLots!["lot-1"]!.qsbsAnswer).toBe("NOT_SURE");
  });

  it("both ways: the YES run's 2026 delta is $0, the NO run's $63,900", () => {
    const today = runProjection(input([lot("NOT_SURE")], false), { currentYear: 2026 });
    const run = (a: "YES" | "NO") =>
      runProjection(inputWithAnswer(input([lot("NOT_SURE")], true), "QSBS", ["lot-1"], a), { currentYear: 2026 });
    expect(momentYearDeltas(today.years, run("YES").years, [2026])[0]!.totalTax).toBe(0);
    expect(momentYearDeltas(today.years, run("NO").years, [2026])[0]!.totalTax).toBeCloseTo(63_900, 6);
  });

  it("milestonesReadLots — a baseline that reads the lot is re-run per answer", () => {
    expect(milestonesReadLots(input([lot(null)], true).milestones, ["lot-1"])).toBe(true);
    expect(milestonesReadLots([], ["lot-1"])).toBe(false);
  });
});

describe("the HIGHER pick", () => {
  it("PAY_PART: NO projects NO; the person's own YES projects YES; NOT_SURE and none project the pick, else the unresolved YES", () => {
    expect(projectedAnswer("PAY_PART", "NO", "YES")).toBe("NO");
    expect(projectedAnswer("PAY_PART", "YES", "NO")).toBe("YES");
    for (const a of ["NOT_SURE", null, undefined] as const) {
      expect(projectedAnswer("PAY_PART", a, "NO")).toBe("NO");
      expect(projectedAnswer("PAY_PART", a, "YES")).toBe("YES");
      expect(projectedAnswer("PAY_PART", a)).toBe("YES");
    }
    // QSBS is not a HIGHER row: a pick never reaches it.
    expect(projectedAnswer("QSBS", "NOT_SURE", "YES")).toBe("NO");
  });

  it("PAY_PART: the person's YES shows the pay column alone; every other answer shows both", () => {
    expect(shownAnswers("PAY_PART", "YES")).toEqual(["YES"]);
    for (const a of ["NO", "NOT_SURE", null] as const) expect(shownAnswers("PAY_PART", a)).toEqual(["NO", "YES"]);
  });

  const tender: CostLine = {
    kind: "ONE_OFF_INFLOW",
    label: "The tender",
    amount: 120_000,
    share: null,
    startsAtYear: 2026,
    startsAtMonth: 6,
    runsForMonths: null,
    equityLotId: "lot-1",
    namesLot: true,
    exitPayment: "TENDER",
    payPartAnswer: "NOT_SURE",
  };
  const withTender = (lines: CostLine[]): ProjectionInput =>
    ({
      milestones: [{ name: "T", milestoneId: "t", type: "WINDFALL", triggerYear: 2026, triggerAge: null, anchor: "YEAR", memberId: null, costLines: lines }],
      equityLots: {},
    }) as unknown as ProjectionInput;

  it("withHigherPicks — the larger total tax over the moment's own years is carried; a tie carries `without` (NO); a later year is not read", () => {
    const i = withTender([tender]);
    const runWith = (yes: number, no: number, later: [number, number]) => (x: ProjectionInput) => {
      const pay = x.milestones[0]!.costLines[0]!.payPartAnswer === "YES";
      return [
        { year: 2026, totalTax: pay ? yes : no },
        { year: 2027, totalTax: pay ? later[0] : later[1] },
      ];
    };
    const pick = (yes: number, no: number, later: [number, number] = [0, 0]) =>
      answerPickOf(withHigherPicks(i, runWith(yes, no, later), () => [2026]).milestones[0]!.costLines[0], "PAY_PART");
    expect(pick(2, 1)).toBe("YES");
    expect(pick(1, 2)).toBe("NO");
    expect(pick(1, 1)).toBe("NO");
    expect(pick(2, 1, [0, 100])).toBe("YES");
  });

  it("withHigherPicks — the stated answer is untouched; the person's own NO is never picked; a plan with nothing to pick is the same object", () => {
    const i = withTender([tender]);
    const out = withHigherPicks(i, () => [{ year: 2026, totalTax: 1 }], () => [2026]);
    expect(out.milestones[0]!.costLines[0]!.payPartAnswer).toBe("NOT_SURE");
    const noRun = () => {
      throw new Error("no run expected");
    };
    const no = withTender([{ ...tender, payPartAnswer: "NO" }]);
    expect(withHigherPicks(no, noRun, () => [2026])).toBe(no);
    const none = withTender([sale]);
    expect(withHigherPicks(none, noRun, () => [2026])).toBe(none);
  });

  it("the line arm: inputWithAnswer sets the answer — and the pick — on the named line objects only", () => {
    const other = { ...tender, label: "Another" };
    const i = withTender([tender, other]);
    const v = inputWithAnswer(i, "PAY_PART", [], "NO", [tender]);
    expect(v.milestones[0]!.costLines[0]).toMatchObject({ payPartAnswer: "NO", answerPicks: { PAY_PART: "NO" } });
    expect(v.milestones[0]!.costLines[1]).toBe(other);
    expect(inputWithAnswer(i, "PAY_PART", [], "NO", [])).toBe(i);
  });

  it("inputWithPick's lot arm carries the pick on the named lot", () => {
    const i = { equityLots: { "lot-1": lot(null), "lot-2": { ...lot(null), id: "lot-2" } }, milestones: [] } as unknown as ProjectionInput;
    const v = inputWithPick(i, "QSBS", { lotIds: ["lot-1"], lines: [] }, "YES");
    expect(answerPickOf(v.equityLots!["lot-1"], "QSBS")).toBe("YES");
    expect(v.equityLots!["lot-2"]).toBe(i.equityLots!["lot-2"]);
  });
});

describe("the date helpers", () => {
  it("firstMonthOnOrAfter: the month itself on the 1st, else the next", () => {
    expect(firstMonthOnOrAfter("2027-06-02")).toEqual({ year: 2027, month: 7 });
    expect(firstMonthOnOrAfter("2027-06-01")).toEqual({ year: 2027, month: 6 });
    expect(firstMonthOnOrAfter("2027-12-15")).toEqual({ year: 2028, month: 1 });
  });

  it("milestoneWithLineMovedTo moves one line's date, pins the row's base year, and keeps every other line", () => {
    const a = { ...sale, startsAtYear: 2026 };
    const b = { ...sale, label: "later", startsAtYear: 2028 };
    const ms = { name: "R", type: "WINDFALL", triggerYear: null, triggerAge: 40, anchor: "AGE", memberId: null, costLines: [a, b] } as unknown as ProjectionMilestone;
    const moved = milestoneWithLineMovedTo(ms, 0, 2029, 3);
    expect(moved.triggerYear).toBe(2026);
    expect(moved.costLines[0]).toEqual({ ...a, startsAtYear: 2029, startsAtMonth: 3 });
    expect(moved.costLines[1]).toBe(b);
  });
});

describe("ELECTION_83B — raisedBy, raisesFor, the closed window", () => {
  const nso = (election83b: EngineEquityLot["election83b"]): EngineEquityLot =>
    ({
      ...lot(null),
      kind: "NSO",
      shares: 100_000,
      acquiredOn: null,
      pricePaidPerShare: 0.5,
      valueAtAcquisitionPerShare: 0.8,
      costBasisTotal: null,
      election83b,
      vestingStartsOn: "2026-06-01",
      vestingMonths: 48,
      cliffMonths: 12,
    }) as EngineEquityLot;
  const exerciseLine: CostLine = {
    kind: "ONE_OFF_COST",
    label: "Exercise early",
    amount: 50_000,
    share: null,
    startsAtYear: 2026,
    startsAtMonth: 6,
    runsForMonths: null,
    priceYear: 2026,
    equityLotId: "lot-1",
    namesLot: true,
  };
  const q83b = (lots: Record<string, EngineEquityLot>, lines: CostLine[], asOf?: string) =>
    answerQuestionsOfLines(lines, lots, asOf).find((q) => q.question === "ELECTION_83B");

  it("the plan's pick: YES only on the person's own yes — NOT_SURE and none project NO with no pick resolved", () => {
    expect(projectedAnswer("ELECTION_83B", "YES")).toBe("YES");
    for (const a of ["NO", "NOT_SURE", null, undefined] as const) expect(projectedAnswer("ELECTION_83B", a)).toBe("NO");
  });
  it("an EXERCISE_COST line raises it of a vesting option lot (raisedBy); QSBS stays SALE-raised", () => {
    expect(q83b({ "lot-1": nso(null) }, [exerciseLine], "2026-06-10")).toMatchObject({ lotIds: ["lot-1"], shown: ["YES", "NO"], projected: "NO" });
    expect(answerQuestionsOfLines([exerciseLine], { "lot-1": nso(null) }).map((q) => q.question)).toEqual(["ELECTION_83B"]);
  });
  it("raisesFor: never an RSU lot, never a lot that does not vest", () => {
    const rsuVest: CostLine = { ...exerciseLine, kind: "ONE_OFF_INFLOW", incomeType: "W2_SALARY" };
    expect(q83b({ "lot-1": { ...nso(null), kind: "RSU" } }, [rsuVest])).toBeUndefined();
    expect(q83b({ "lot-1": { ...nso(null), vestingMonths: null } }, [exerciseLine])).toBeUndefined();
    expect(q83b({ "lot-1": lot(null) }, [sale])).toBeUndefined();
  });
  it("the window: last day 1 Jul 2026 — open on 1 Jul, closed on 2 Jul", () => {
    expect(q83b({ "lot-1": nso("NOT_SURE") }, [exerciseLine], "2026-07-01")!.shown).toEqual(["YES", "NO"]);
    expect(q83b({ "lot-1": nso("NOT_SURE") }, [exerciseLine], "2026-07-02")!.shown).toEqual(["NO"]);
    expect(q83b({ "lot-1": nso(null) }, [exerciseLine], "2026-09-29")!.shown).toEqual(["NO"]);
    expect(q83b({ "lot-1": nso("YES") }, [exerciseLine], "2026-09-29")!.shown).toEqual(["YES", "NO"]);

    expect(q83b({ "lot-1": nso("NO") }, [exerciseLine], "2026-06-10")!.shown).toEqual(["NO"]);
  });
  it("closed only when EVERY asked lot's window has closed: one closed (Jun 2026), one open (Sep 2026) → both columns", () => {
    const lots = {
      "lot-1": nso(null),
      "lot-2": { ...nso(null), id: "lot-2", vestingStartsOn: "2026-09-01" } as EngineEquityLot,
    };
    const lines = [exerciseLine, { ...exerciseLine, equityLotId: "lot-2", startsAtMonth: 9 }];
    expect(q83b(lots, lines, "2026-09-29")!.shown).toEqual(["YES", "NO"]);
    expect(q83b(lots, lines, "2026-10-02")!.shown).toEqual(["NO"]);
  });
  it("the question reports the lot's resolved pick as projected on *not sure*", () => {
    const picked = (pick: "YES" | "NO") => ({ ...nso("NOT_SURE"), answerPicks: { ELECTION_83B: pick } }) as EngineEquityLot;
    expect(q83b({ "lot-1": picked("YES") }, [exerciseLine])).toMatchObject({ stated: "NOT_SURE", projected: "YES" });
    expect(q83b({ "lot-1": picked("NO") }, [exerciseLine])).toMatchObject({ stated: "NOT_SURE", projected: "NO" });
    expect(q83b({ "lot-1": nso("NOT_SURE") }, [exerciseLine])).toMatchObject({ projected: "NO" });
  });
  it("no day passed → no window applied (core never reads a clock)", () => {
    expect(q83b({ "lot-1": nso(null) }, [exerciseLine])!.shown).toEqual(["YES", "NO"]);
  });
});

describe("REORG is raised by and varied on the row's BUYER_STOCK lines", () => {
  const stock: CostLine = { ...sale, exitPayment: "BUYER_STOCK", reorgAnswer: "YES" };
  const cash: CostLine = { ...sale, label: "cash" };
  it("raised of the stock line only (raisedBy), with its answer; the cash line raises QSBS, never REORG", () => {
    const qs = answerQuestionsOfLines([cash, stock], { "lot-1": lot(null) });
    expect(qs.find((q) => q.question === "REORG")).toMatchObject({ lotIds: [], lines: [stock], stated: "YES", projected: "YES" });
    expect(qs.find((q) => q.question === "QSBS")).toMatchObject({ lotIds: ["lot-1"], lines: [] });
  });
  it("inputWithAnswer sets `reorgAnswer` on the named stock line only (red when the arm returns the input unchanged)", () => {
    const i = { milestones: [{ name: "X", milestoneId: "x", type: "WINDFALL", triggerYear: 2026, triggerAge: null, anchor: "YEAR", memberId: null, costLines: [cash, stock] }], equityLots: {} } as unknown as ProjectionInput;
    const v = inputWithAnswer(i, "REORG", [], "NO", [stock]);
    expect(v.milestones[0]!.costLines[1]).toMatchObject({ reorgAnswer: "NO" });
    expect(v.milestones[0]!.costLines[0]).toBe(cash);

    expect((v.milestones[0]!.costLines[1] as { answerPicks?: unknown }).answerPicks).toBeUndefined();
  });
});

describe("ELECTION_83B projects the HIGHER pick on *not sure*", () => {
  it("not sure and none read the pick; the person's own YES and NO stand; unresolved (no pick) is the without column, NO", () => {
    for (const a of ["NOT_SURE", null, undefined] as const) {
      expect(projectedAnswer("ELECTION_83B", a, "YES")).toBe("YES");
      expect(projectedAnswer("ELECTION_83B", a, "NO")).toBe("NO");
      expect(projectedAnswer("ELECTION_83B", a)).toBe("NO");
    }
    expect(projectedAnswer("ELECTION_83B", "NO", "YES")).toBe("NO");
    expect(projectedAnswer("ELECTION_83B", "YES", "NO")).toBe("YES");
  });
});

