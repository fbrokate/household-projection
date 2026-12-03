/**
 * A typed income line is taxed by the one path and ends where it should.
 *
 * Frame U: filing jointly in Texas, tax year 2026, the plan opening in 2026 at 2.5% inflation.
 * Member A is 45, retires at 65, W-2 salary stated gross; member B earns nothing. No
 * dependents, no retirement account, every pool at $0 and every return at 0 — so no deferral
 * and no investment income. Every line is $2,000 a month, January–December 2026, priced in
 * 2026: $24,000 in 2026. Each Δ is the difference of two runs differing by the one line only.
 *
 * The base is checked before any delta: at $200,000 federal income tax is $26,340.00 (taxable
 * 167,800 = 10% × 24,800 + 12% × 76,000 + 22% × 67,000) and payroll tax $14,339.00 (6.2% ×
 * 184,500 + 1.45% × 200,000).
 *
 * Red-proving reverts: admit typed dollars to `grossIncome` only; admit every typed line under
 * the row's own key; drop the retirement stop; drop the window cut at departure (the departure
 * case red); multiply by `shareOfEarned`.
 */
import { describe, it, expect } from "vitest";
import type { CostLine } from "../../planning/cost-lines.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
} from "../../planning/projection-engine.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const YEAR = 2026;

function memberA(salary: number, over: Partial<ProjectionMember> = {}): ProjectionMember {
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

const memberB: ProjectionMember = {
  memberId: "B",
  name: "B",
  currentAge: 45,
  retirementAge: 65,
  currentAnnualSalary: 0,
  salaryGrowthRate: 0,
  annualBonusEstimate: 0,
  ssBenefitMonthly: 0,
  ssClaimingAge: 70,
  salaryByYear: {},
  incomeSources: [],
};

function line(incomeType: string | null, over: Partial<CostLine> = {}): CostLine {
  return {
    kind: "MONTHLY_INCOME",
    label: "Each month",
    amount: 2_000,
    share: null,
    startsAtYear: YEAR,
    startsAtMonth: 1,
    runsForMonths: 12,
    priceYear: YEAR,
    ...(incomeType != null ? { incomeType } : {}),
    ...over,
  };
}

function row(l: CostLine, memberId: string | null = "A", over: Partial<ProjectionMilestone> = {}): ProjectionMilestone {
  return {
    name: "Typed income",
    milestoneId: "ms-typed",
    type: "CUSTOM",
    triggerYear: l.startsAtYear,
    triggerAge: null,
    anchor: "YEAR",
    memberId,
    costLines: [l],
    ...over,
  };
}

function input(members: ProjectionMember[], milestones: ProjectionMilestone[]): ProjectionInput {
  return {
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
    members,
    milestones,
    snapshot: {
      totalAssets: 0,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 0,
      currentAnnualIncome: 0,
      currentAnnualSpending: 60_000,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
    },
    projectionYears: 10,
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "TX"),
  } as ProjectionInput;
}

const yearOf = (i: ProjectionInput, y = YEAR) => runProjection(i, { currentYear: YEAR }).years.find((r) => r.year === y)!;
const cents = (x: number) => Math.round(x * 100) / 100;

/** Δ total tax in 2026 from adding the one row to frame U at `base`. */
function deltaTax(base: number, ms: ProjectionMilestone): number {
  const without = yearOf(input([memberA(base), memberB], []));
  const withIt = yearOf(input([memberA(base), memberB], [ms]));
  return cents(withIt.totalTax - without.totalTax);
}

describe("frame U — the base is the statute before any delta", () => {
  it("at $200,000: federal $26,340.00, payroll $14,339.00, no state tax", () => {
    const y = yearOf(input([memberA(200_000), memberB], []));
    expect(cents(y.federalTax)).toBe(26_340);
    expect(cents(y.ficaTax)).toBe(14_339);
    expect(cents(y.stateTax)).toBe(0);
    expect(cents(y.electiveDeferral)).toBe(0);
  });
});

describe("a typed line is taxed by the one path", () => {
  it("PENSION on A, base $200,000: Δ tax +$5,280.00 (24,000 × 22%; no payroll, no NIIT)", () => {
    expect(deltaTax(200_000, row(line("PENSION")))).toBe(5_280);
  });
  it("red · the same line untyped is today's path: Δ tax $0.00", () => {
    expect(deltaTax(200_000, row(line(null)))).toBe(0);
  });
  it("W2_SALARY on A, base $200,000: Δ tax +$5,628.00 (5,280 + Medicare 348; A already past the SS base)", () => {
    expect(deltaTax(200_000, row(line("W2_SALARY")))).toBe(5_628);
  });
  it("PENSION on A, base $240,000: Δ tax +$5,688.00 (3,600 × 22% + 20,400 × 24%)", () => {
    expect(deltaTax(240_000, row(line("PENSION")))).toBe(5_688);
  });
  it.todo(
    "RENTAL on a row with no property and no loan, base $240,000: Δ tax +$6,220.00 (5,688 + NIIT 14,000 × 3.8% = 532) (not implemented)",
  );
  it("W2_SALARY on A, base $240,000: Δ tax +$6,162.00 (5,688 + Medicare 348 + Additional Medicare 0.9% × 14,000 = 126)", () => {
    expect(deltaTax(240_000, row(line("W2_SALARY")))).toBe(6_162);
  });
  it.todo(
    "RENTAL $2,500/mo on a row buying for $400,000 cash, Jan 2026, base $240,000: Δ tax +$4,787.88 (depreciation 11,151.52; red +$7,888.00) (not implemented)",
  );
  it.todo(
    "RENTAL $2,000/mo on a row buying at $400,000 with a $320,000 loan at 6.5% / 360, base $240,000: Δ tax $0.00 (red +$5,688.00) (not implemented)",
  );
  it("W2_SALARY on a row with NO member, runsForMonths 12, base $200,000: Δ tax +$7,116.00 (own wage base: 5,280 + 1,488 + 348)", () => {
    expect(deltaTax(200_000, row(line("W2_SALARY"), null))).toBe(7_116);
  });
  it("the two attributions differ by exactly the second wage base's 6.2% × 24,000 = $1,488.00", () => {
    expect(cents(deltaTax(200_000, row(line("W2_SALARY"), null)) - deltaTax(200_000, row(line("W2_SALARY"))))).toBe(1_488);
  });
});

describe("the end rule: the EARLIER of the window and retirement", () => {
  const lineDollars = (ys: ReturnType<typeof runProjection>["years"], y: number) =>
    cents(ys.find((r) => r.year === y)!.incomeBySource.filter((e) => e.label === "Typed income").reduce((s, e) => s + e.amount, 0));
  const run = (age: number, retire: number, l: CostLine) =>
    runProjection(input([memberA(200_000, { currentAge: age, retirementAge: retire }), memberB], [row(l)]), { currentYear: YEAR }).years;

  it("W2_SALARY on A aged 64 (retired in 2027), no window: 2026 $24,000.00 · 2027 $0", () => {
    const ys = run(64, 65, line("W2_SALARY", { runsForMonths: null }));
    expect(lineDollars(ys, 2026)).toBe(24_000);
    expect(lineDollars(ys, 2027)).toBe(0);
  });
  it("with runsForMonths 36 the retirement still stops it: 2027 $0 (the earlier of)", () => {
    expect(lineDollars(run(64, 65, line("W2_SALARY", { runsForMonths: 36 })), 2027)).toBe(0);
  });
  it("A retiring at 70 with runsForMonths 12: 2027 $0 (the window)", () => {
    expect(lineDollars(run(64, 70, line("W2_SALARY", { runsForMonths: 12 })), 2027)).toBe(0);
  });
  it("PENSION on the same member runs past retirement: 2027 $24,600.00 · 2030 $26,491.51", () => {
    const ys = run(64, 65, line("PENSION", { runsForMonths: null }));
    expect(lineDollars(ys, 2027)).toBe(24_600);
    expect(lineDollars(ys, 2030)).toBe(26_491.51);
  });
  it("nominal · a fixed pension is $24,000.00 in 2027 and 2030", () => {
    const ys = run(64, 65, line("PENSION", { runsForMonths: null, nominal: true }));
    expect(lineDollars(ys, 2027)).toBe(24_000);
    expect(lineDollars(ys, 2030)).toBe(24_000);
  });
});

describe("a departing member takes their typed lines with them", () => {
  it("a PENSION on B, who leaves in July 2028, pays 6 of 12 months in 2028 and nothing in 2029", () => {
    const pension = row(line("PENSION", { runsForMonths: null }), "B", { milestoneId: "ms-b-pension" });
    const divorce: ProjectionMilestone = {
      name: "Divorce",
      milestoneId: "ms-divorce",
      type: "DIVORCE",
      triggerYear: 2028,
      triggerAge: null,
      anchor: "YEAR",
      memberId: "B",
      costLines: [
        { kind: "INCOME_SHARE", label: "Their pay", amount: null, share: 0, startsAtYear: 2028, startsAtMonth: 7, runsForMonths: null, priceYear: YEAR },
      ],
    };
    const ys = runProjection(input([memberA(200_000), memberB], [pension, divorce]), { currentYear: YEAR }).years;
    const dollars = (y: number) =>
      cents(ys.find((r) => r.year === y)!.incomeBySource.filter((e) => e.label === "Typed income").reduce((s, e) => s + e.amount, 0));
    // 24,000 × 1.025² = 25,215.00 a year in 2028; six months = 12,607.50.
    expect(dollars(2027)).toBe(24_600);
    expect(dollars(2028)).toBe(12_607.5);
    expect(dollars(2029)).toBe(0);
  });
});
