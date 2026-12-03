/**
 * Pay at the deal, through the projection.
 *
 * Every figure here is the projection's own: two runs (the plan with the row and without it),
 * read off `ProjectionYear`. The KAT household: 2026, Texas, no deferred pool, cash well above
 * the tax (no draw, no gross-up), every return 0, inflation 0, a WINDFALL row (a work row
 * refuses a type).
 */
import { describe, expect, it } from "vitest";
import {
  applyCostLinesForYear,
  summarizeCostLines,
  type CostLine,
} from "../../planning/cost-lines.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
  type ProjectionYear,
} from "../../planning/projection-engine.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { payAtTheDealBlock, withoutPayLines } from "../../planning/pay-at-the-deal-moment.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";
import type { TaxBasisFilingStatus } from "../../types/tax-basis.js";

const YEAR = 2026;

function member(salary: number, over: Partial<ProjectionMember> = {}): ProjectionMember {
  return {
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
      {
        id: "a-pay",
        label: "Salary",
        type: "W2_SALARY",
        annualAmount: salary,
        growthRate: 0,
        annualBonus: 0,
        startYear: null,
        endYear: null,
        amountByYear: {},
        stopsAtRetirement: true,
      },
    ],
    ...over,
  };
}

function lot(over: Partial<EngineEquityLot> = {}): EngineEquityLot {
  return {
    id: "lot-1",
    memberId: "A",
    issuerName: "Acme Inc",
    kind: "RSU",
    shares: 10_000,
    grantedOn: null,
    grantedMonthOnly: false,
    acquiredOn: null,
    acquiredMonthOnly: false,
    pricePaidPerShare: null,
    valueAtAcquisitionPerShare: null,
    costBasisTotal: null,
    fmv409aPerShare: null,
    fmv409aOn: null,
    election83b: null,
    qsbsAnswer: null,
    section1244Answer: null,
    vestingStartsOn: null,
    vestingStartsMonthOnly: false,
    vestingMonths: null,
    cliffMonths: null,
    vestingEveryMonths: null,
    exerciseWindowDays: null,
    sourceType: "STATED_ESTIMATE",
    workStates: [],
    ...over,
  } as EngineEquityLot;
}

/** A pay line: a lotted RSU vest delivered in June (PAY_DELIVERED) unless overridden. */
function pay(amount: number, over: Partial<CostLine> = {}): CostLine {
  return {
    id: "pay-1",
    kind: "ONE_OFF_INFLOW",
    label: "RSUs at the closing",
    amount,
    share: null,
    startsAtYear: YEAR,
    startsAtMonth: 6,
    runsForMonths: null,
    priceYear: YEAR,
    incomeType: "W2_SALARY",
    equityLotId: "lot-1",
    namesLot: true,
    ...over,
  };
}

function row(lines: CostLine[], memberId: string | null = "A"): ProjectionMilestone {
  return {
    name: "The exit",
    milestoneId: "ms-exit",
    type: "WINDFALL",
    triggerYear: YEAR,
    triggerAge: null,
    anchor: "YEAR",
    memberId,
    costLines: lines,
  };
}

function input(
  milestones: ProjectionMilestone[],
  opts: {
    salary?: number;
    filing?: TaxBasisFilingStatus;
    lots?: EngineEquityLot[];
    memberOver?: Partial<ProjectionMember>;
  } = {},
): ProjectionInput {
  return {
    assumptions: {
      inflationRate: 0,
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
    members: [member(opts.salary ?? 180_000, opts.memberOver)],
    milestones,
    snapshot: {
      totalAssets: 1_000_000,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 1_000_000,
      currentAnnualIncome: 0,
      currentAnnualSpending: 30_000,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
    },
    projectionYears: 2,
    taxConfig: statedTaxBasis(opts.filing ?? "SINGLE", "TX"),
    equityLots: Object.fromEntries((opts.lots ?? [lot()]).map((l) => [l.id, l])),
  } as ProjectionInput;
}

const y2026 = (i: ProjectionInput): ProjectionYear => runProjection(i, { currentYear: YEAR }).years[0]!;

/** Δ of the year with the row against without it. */
function delta(withRow: ProjectionInput, without: ProjectionInput) {
  const a = y2026(withRow);
  const b = y2026(without);
  return {
    a,
    b,
    taxOnPay:
      a.federalReturn.totalTax - a.federalReturn.additionalMedicareTax -
      (b.federalReturn.totalTax - b.federalReturn.additionalMedicareTax),
    line24: a.federalReturn.totalTax - b.federalReturn.totalTax,
    additionalMedicare: a.federalReturn.additionalMedicareTax - b.federalReturn.additionalMedicareTax,
    fica: a.ficaTax - b.ficaTax,
    gross: a.grossIncome - b.grossIncome,
    netWorth: a.netWorth - b.netWorth,
    totalTax: a.totalTax - b.totalTax,
  };
}

describe("RSUs vest at the closing, single, $180,000 salary, $400,000 vest", () => {
  const d = delta(input([row([pay(400_000)])]), input([]));
  it("the year without it is today's figure: income tax 31,934", () => {
    expect(d.b.federalReturn.totalTax).toBeCloseTo(31_934, 6);
  });
  it("the tax on the RSUs is $134,200.25 (line 24 moves 137,620.25 — the oracle)", () => {
    expect(d.taxOnPay).toBeCloseTo(134_200.25, 6);
    expect(d.line24).toBeCloseTo(137_620.25, 6);
  });
  it("FICA on the vest is the engine's own: SS 279 + Medicare 5,800 + Additional Medicare 3,420 = 9,499; NIIT $0", () => {
    expect(d.additionalMedicare).toBeCloseTo(3_420, 6);

    expect(d.fica).toBeCloseTo(279 + 5_800 + 3_420, 6);
  });
  it("the pay block: withheld $88,000, gap $46,200.25", () => {
    const withIt = input([row([pay(400_000)])]);
    const block = payAtTheDealBlock(row([pay(400_000)]), withIt, YEAR, [d.a], [d.b], new Map());
    expect(block).toHaveLength(1);
    expect(block[0]!.gap.withheld).toBe(88_000);
    expect(block[0]!.gap.dueFromPay).toBeCloseTo(46_200.25, 6);
    expect(block[0]!.dueOn).toBe("2026-09-15");
  });
});

describe("a delivered vest is wages, not cash; the cash-out is both", () => {
  it("PAY_DELIVERED: Δ gross = what the shares paid — 88,000 + FICA 279 + 5,800 + ΔW 3,420 — never the $400,000", () => {
    const d = delta(input([row([pay(400_000)])]), input([]));
    expect(d.gross).toBeCloseTo(88_000 + 279 + 5_800 + 3_420, 6);
  });

  it("the delivered-vest credit is its own kind, and gross income is unchanged", () => {
    const d = delta(input([row([pay(400_000)])]), input([]));
    const credit = d.a.incomeBySource.filter((e) => e.kind === "withholding_credit");
    expect(credit).toHaveLength(1);
    expect(credit[0]!.label).toBe("The exit");
    expect(credit[0]!.amount).toBeGreaterThan(0);
    expect(d.a.incomeBySource.filter((e) => e.kind === "effect" && e.label === "The exit")).toEqual([]);
    expect(d.gross).toBeCloseTo(88_000 + 279 + 5_800 + 3_420, 6);
  });
  it("cash: cash moves by −$46,200.25 — the gap, nothing else", () => {
    const d = delta(input([row([pay(400_000)])]), input([]));
    expect(d.netWorth).toBeCloseTo(-46_200.25, 4);
  });
  it("PAY_CASH: Δ gross = $400,000 — the buyer paid cash", () => {
    const d = delta(input([row([pay(400_000, { exitPayment: "CLOSING_CASH" })])]), input([]));
    expect(d.gross).toBeCloseTo(400_000, 6);
    expect(d.taxOnPay).toBeCloseTo(134_200.25, 6);
  });
  it("an unlotted W2 one-off (a signing bonus) is cash", () => {
    const d = delta(input([row([pay(400_000, { equityLotId: null, namesLot: false })])]), input([]));
    expect(d.gross).toBeCloseTo(400_000, 6);
    expect(d.taxOnPay).toBeCloseTo(134_200.25, 6);
  });
  it("*no* (the W-4 method) credits only the mandatory income tax — the worked example's $1.5M: 185,000 vs 405,000; payroll both ways", () => {
    const yes = delta(input([row([pay(1_500_000)])]), input([]));
    const no = delta(input([row([pay(1_500_000, { withheldAtFlatRate: "NO" })])]), input([]));
    expect(yes.gross - no.gross).toBeCloseTo(405_000 - 185_000, 6);
    expect(yes.a.federalReturn.withheldOnPay.mandatoryPart).toBeCloseTo(185_000, 6);
  });
});

describe("the $1,000,000 counts per employer per year across the row's lines", () => {
  const two = (secondIssuer: string) =>
    input(
      [row([pay(600_000), pay(600_000, { id: "pay-2", equityLotId: "lot-2" })])],
      { lots: [lot(), lot({ id: "lot-2", kind: "NSO", issuerName: secondIssuer })] },
    );
  const incomeTaxWithheld = (i: ProjectionInput) => {
    const w = y2026(i).federalReturn.withheldOnPay;
    return w.flatPart + w.mandatoryPart;
  };
  it("an RSU vest and an NSO exercise of $600,000 each, one issuer → $294,000", () => {
    expect(incomeTaxWithheld(two(" acme inc "))).toBeCloseTo(294_000, 4);
  });
  it("two issuers → each its own $1,000,000 → $264,000", () => {
    expect(incomeTaxWithheld(two("Other Co"))).toBeCloseTo(264_000, 4);
  });
});

describe("a vest in the year its holder retires is still wages", () => {
  it("the member retired in 2026: the $400,000 is taxed all the same", () => {
    const retired = { retirementAge: 45 };
    const d = delta(input([row([pay(400_000)])], { memberOver: retired }), input([], { memberOver: retired }));
    expect(d.taxOnPay).toBeGreaterThan(100_000);
  });
});

describe("the orphan rule: an orphaned pay line is taxed as wages, $0 cash", () => {
  it("lot gone, marker kept: the tax on the $400,000 stands; no cash, no withholding credit", () => {
    const d = delta(input([row([pay(400_000, { equityLotId: null })])]), input([]));
    expect(d.taxOnPay).toBeCloseTo(134_200.25, 6);
    expect(d.gross).toBe(0);
  });
  it("an orphaned CASH-OUT is no cash either", () => {
    const d = delta(input([row([pay(400_000, { equityLotId: null, exitPayment: "CLOSING_CASH" })])]), input([]));
    expect(d.taxOnPay).toBeCloseTo(134_200.25, 6);
    expect(d.gross).toBe(0);
  });
});

describe("the earner is the lot's member; with no member anywhere, the line's own row", () => {
  it("a row naming no member: the vest shares member A's wage base — Social Security 279, not 11,439", () => {
    const d = delta(input([row([pay(400_000)], null)]), input([]));
    expect(d.fica).toBeCloseTo(279 + 5_800 + 3_420, 6);
  });
  it("no member on the row or the lot: its own wage base — Social Security 11,439, the higher FICA", () => {
    const d = delta(input([row([pay(400_000)], null)], { lots: [lot({ memberId: null })] }), input([]));
    expect(d.fica).toBeCloseTo(11_439 + 5_800 + 3_420, 6);
  });
});

describe("NOMINAL — a pay line is the dollars stated for its date", () => {
  it("a 2028 vest of $400,000 at 2.5% inflation is $400,000 of wages: 22% = $88,000 withheld", () => {
    const vest2028 = pay(400_000, { startsAtYear: 2028, startsAtMonth: 3 });
    const i = { ...input([{ ...row([vest2028]), triggerYear: 2028 }]), projectionYears: 3 } as ProjectionInput;
    const withInflation = { ...i, assumptions: { ...i.assumptions, inflationRate: 0.025 } };
    const y2028 = runProjection(withInflation, { currentYear: YEAR }).years.find((y) => y.year === 2028)!;
    expect(y2028.federalReturn.withheldOnPay.flatPart).toBeCloseTo(88_000, 6);
  });
});

describe("(the pay part) — NSO exercise, MFJ, $250,000 wages, spread $280,000", () => {
  const nso = [lot({ kind: "NSO" })];
  const withIt = input([row([pay(280_000)])], { salary: 250_000, filing: "MARRIED_FILING_JOINTLY", lots: nso });
  const d = delta(withIt, input([], { salary: 250_000, filing: "MARRIED_FILING_JOINTLY", lots: nso }));
  it("tax before 37,468; the income tax on the exercise $74,740 (Δline 24 77,260)", () => {
    expect(d.b.federalReturn.totalTax).toBeCloseTo(37_468, 6);
    expect(d.taxOnPay).toBeCloseTo(74_740, 6);
    expect(d.line24).toBeCloseTo(77_260, 6);
  });
  it("withheld at 22% $61,600; gap $13,140 (77,260 − 61,600 − ΔW 2,520)", () => {
    const block = payAtTheDealBlock(row([pay(280_000)]), withIt, YEAR, [d.a], [d.b], new Map());
    expect(block[0]!.gap.withheld).toBeCloseTo(61_600, 6);
    expect(block[0]!.gap.additionalMedicareWithheld).toBeCloseTo(2_520, 6);
    expect(block[0]!.gap.dueFromPay).toBeCloseTo(13_140, 6);
  });
  it("cash: cash moves by −$13,140", () => {
    expect(d.netWorth).toBeCloseTo(-13_140, 4);
  });
});

describe("MFJ, two earners: A $150,000; B $150,000 + $100,000 RSUs", () => {
  const twoEarners = (milestones: ProjectionMilestone[]): ProjectionInput => {
    const base = input(milestones, { salary: 150_000, filing: "MARRIED_FILING_JOINTLY", lots: [lot({ memberId: "B" })] });
    const a = base.members[0]!;
    const b: ProjectionMember = {
      ...a,
      memberId: "B",
      name: "B",
      incomeSources: a.incomeSources.map((s) => ({ ...s, id: "b-pay" })),
    };
    return { ...base, members: [a, b] };
  };
  const withIt = twoEarners([row([pay(100_000)], "B")]);
  const d = delta(withIt, twoEarners([]));
  it("Δline 24 = 24,000 income tax + 900 Additional Medicare (MFJ threshold $250k)", () => {
    expect(d.line24).toBeCloseTo(24_900, 6);
  });
  it("the gap carries ΔW: 24,900 − 22,000 − 450 = $2,450 (+$450 over income tax alone)", () => {
    const g = payAtTheDealBlock(row([pay(100_000)], "B"), withIt, YEAR, [d.a], [d.b], new Map())[0]!.gap;
    expect(g.additionalMedicareWithheld).toBeCloseTo(450, 6);
    expect(g.dueFromPay).toBeCloseTo(2_450, 6);
  });
});

describe("the safe harbor through the block", () => {
  const withIt = input([row([pay(400_000)])]);
  const d = delta(withIt, input([]));
  const prior = (taxYear: number) =>
    new Map([[taxYear, { taxYear, totalFederalTax: 120_000, agi: 400_000, filingStatus: "SINGLE" }]]);
  it("prior-year tax $120,000, AGI over $150,000: payments 31,934 + 88,000 + ΔW 3,420 = 123,354 < 132,000 → exposed", () => {
    const sh = payAtTheDealBlock(row([pay(400_000)]), withIt, YEAR, [d.a], [d.b], prior(2025))[0]!.safeHarbor!;
    expect(sh.projectedFederalPayments).toBeCloseTo(123_354, 6);
    expect(sh.verdict).toBe("exposed");
  });
  it("only the return for exactly 2025 counts: a 2024 return → indeterminate", () => {
    const sh = payAtTheDealBlock(row([pay(400_000)]), withIt, YEAR, [d.a], [d.b], prior(2024))[0]!.safeHarbor!;
    expect(sh.verdict).toBe("indeterminate");
  });
});

describe("below the band, single, $40,000 salary, $20,000 RSUs cashed out", () => {
  const block = (answer?: "YES" | "NO" | "NOT_SURE") => {
    const ms = row([pay(20_000, { exitPayment: "CLOSING_CASH", ...(answer ? { withheldAtFlatRate: answer } : {}) })]);
    const withIt = input([ms], { salary: 40_000 });
    const d = delta(withIt, input([], { salary: 40_000 }));
    return { d, y: payAtTheDealBlock(ms, withIt, YEAR, [d.a], [d.b], new Map())[0]! };
  };
  it("tax 2,620 → 5,020: the tax on the RSUs is $2,400 (12%)", () => {
    const { d } = block();
    expect(d.b.federalReturn.totalTax).toBeCloseTo(2_620, 6);
    expect(d.taxOnPay).toBeCloseTo(2_400, 6);
  });
  it("unanswered: due from this pay $0, no excess figure", () => {
    const { y } = block();
    expect(y.gap.dueFromPay).toBe(0);
    expect(y.gap.excessWithheld).toBeNull();
  });
  it("yes: $2,000 more than the tax, stated", () => {
    expect(block("YES").y.gap.excessWithheld).toBeCloseTo(2_000, 6);
  });
  it("no: nothing computed, the safe harbor cannot be formed", () => {
    const { y } = block("NO");
    expect(y.gap.dueFromPay).toBeNull();
    expect(y.safeHarbor).toBeNull();
  });
});

describe("the block's two runs", () => {
  it("withoutPayLines keeps the row's other lines", () => {
    const ms = row([pay(10), { ...pay(5), id: "x", kind: "ONE_OFF_COST", incomeType: null, equityLotId: null, namesLot: false, label: "Fees" }]);
    expect(withoutPayLines(ms).costLines.map((l) => l.id)).toEqual(["x"]);
  });
});

describe("and the cost-lines arm — a delivered vest is not Money in", () => {
  it("summarizeCostLines: the vest is no windfall; the cash-out and the bonus are", () => {
    expect(summarizeCostLines([pay(400_000)]).oneTimeWindfall).toBeNull();
    expect(summarizeCostLines([pay(400_000, { exitPayment: "CLOSING_CASH" })]).oneTimeWindfall).toBe(400_000);
    expect(summarizeCostLines([pay(400_000, { equityLotId: null, namesLot: false })]).oneTimeWindfall).toBe(400_000);
  });
  it("applyCostLinesForYear: the vest lands no windfall; the cash-out lands $400,000", () => {
    expect(applyCostLinesForYear([pay(400_000)], YEAR, YEAR, YEAR).oneTimeWindfall).toBe(0);
    expect(applyCostLinesForYear([pay(400_000, { exitPayment: "CLOSING_CASH" })], YEAR, YEAR, YEAR).oneTimeWindfall).toBe(400_000);
  });
});

describe("the lot's member comes before the row's", () => {
  it("row names B ($0), lot names A ($180,000): the vest is on A's wage base — SS 279, not 11,439", () => {
    const withB = (milestones: ProjectionMilestone[]): ProjectionInput => {
      const base = input(milestones);
      const b: ProjectionMember = { ...base.members[0]!, memberId: "B", name: "B", incomeSources: [] };
      return { ...base, members: [base.members[0]!, b] };
    };
    const d = delta(withB([row([pay(400_000)], "B")]), withB([]));
    expect(d.fica).toBeCloseTo(279 + 5_800 + 3_420, 6);
  });
});

describe("with no member anywhere, each pay LINE gets its own earner row", () => {
  it("two $100,000 vests on one memberless row, memberless lots: SS 2 × 6,200 = 12,400, not one base's 11,439", () => {
    const lots = [lot({ memberId: null }), lot({ id: "lot-2", memberId: null })];
    const two = input([row([pay(100_000), pay(100_000, { id: "pay-2", equityLotId: "lot-2" })], null)], { lots });
    const d = delta(two, input([], { lots }));
    // SS 12,400 + Medicare 1.45% × 200,000 = 2,900 + Additional Medicare 0.9% × (380,000 −
    // 200,000) = 1,620.
    expect(d.fica).toBeCloseTo(12_400 + 2_900 + 1_620, 6);
  });
});

describe("the unanswered credit is capped at the pay's Δ income tax", () => {
  const below = (answer?: "YES") => {
    const ms = row([pay(20_000, answer ? { withheldAtFlatRate: answer } : {})]);
    return delta(input([ms], { salary: 40_000 }), input([], { salary: 40_000 }));
  };
  it("delivered, unanswered: the 22% ($4,400) is credited only up to the tax ($2,400) — cash does not move", () => {
    expect(below().netWorth).toBeCloseTo(0, 4);
  });
  it("delivered, yes: the person's fact — the $2,000 excess reaches cash", () => {
    expect(below("YES").netWorth).toBeCloseTo(2_000, 4);
  });
  it("above the band the cap does not bind: the worked example's cash is still −46,200.25", () => {
    expect(delta(input([row([pay(400_000)])]), input([])).netWorth).toBeCloseTo(-46_200.25, 4);
  });
});
