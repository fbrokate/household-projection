import { describe, expect, it } from "vitest";
import {
  runProjection,
  stateMovesOf,
  type ProjectionInput,
  type ProjectionMilestone,
  type ProjectionYear,
} from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";
import type { TaxBasis } from "../../types/tax-basis.js";

const CY = 2026;

const basis = (stateCode: string | null): TaxBasis => ({
  filingStatus: "SINGLE",
  stateCode,
  cityCode: null,
  filing: "STATED",
  state: stateCode == null ? "NOT_INCLUDED" : "STATED",
  city: "NONE",
  unrecognizedCity: null,
});

/** One earner, $300,000 a year, no growth, no pools, no deferral: AGI is the wages alone. */
function earner(state: string | null, milestones: ProjectionMilestone[]): ProjectionInput {
  return {
    assumptions: { ...defaultProjectionAssumptions(), inflationRate: 0.025 },
    members: [
      {
        memberId: "ana",
        name: "ana",
        currentAge: 40,
        retirementAge: 65,
        currentAnnualSalary: 300_000,
        salaryGrowthRate: 0,
        ssBenefitMonthly: 0,
        ssClaimingAge: 67,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    snapshot: {
      totalAssets: 0,
      totalLiabilities: 0,
      investmentAssets: 0,
      taxableAssets: 0,
      taxDeferredAssets: 0,
      taxExemptAssets: 0,
      cashAssets: 0,
      currentAnnualIncome: 300_000,
      currentAnnualSpending: 120_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    },
    projectionYears: 5,
    milestones,
    taxConfig: basis(state),
  } as ProjectionInput;
}

/** A retiree drawing on a tax-deferred pool — every year runs the gross-up probes. */
function retiree(state: string | null, milestones: ProjectionMilestone[]): ProjectionInput {
  return {
    assumptions: { ...defaultProjectionAssumptions(), inflationRate: 0.025 },
    members: [
      {
        memberId: "bo",
        name: "bo",
        currentAge: 70,
        retirementAge: 65,
        currentAnnualSalary: 0,
        salaryGrowthRate: 0,
        ssBenefitMonthly: 0,
        ssClaimingAge: 70,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    snapshot: {
      totalAssets: 2_000_000,
      totalLiabilities: 0,
      investmentAssets: 2_000_000,
      taxableAssets: 400_000,
      taxDeferredAssets: 1_600_000,
      taxExemptAssets: 0,
      cashAssets: 0,
      currentAnnualIncome: 0,
      currentAnnualSpending: 150_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    },
    projectionYears: 4,
    milestones,
    taxConfig: basis(state),
  } as ProjectionInput;
}

/**
 * A move on the 1st of `month` of `year`: one dated line (the moving moment writes every line
 * at the move's month).
 */
function move(year: number, month: number, toStateCode?: string, type = "RELOCATION"): ProjectionMilestone {
  return {
    name: "Moving",
    type,
    milestoneId: "mv",
    triggerYear: year,
    triggerAge: null,
    anchor: "YEAR",
    memberId: null,
    costLines: [
      { kind: "ONE_OFF_COST", label: "Moving", amount: 5_000, share: null, startsAtYear: year, startsAtMonth: month, runsForMonths: null },
    ],
    ...(toStateCode != null ? { toStateCode } : {}),
  } as ProjectionMilestone;
}

const years = (input: ProjectionInput) => runProjection(input, { currentYear: CY }).years;
const at = (ys: readonly ProjectionYear[], y: number) => ys.find((r) => r.year === y)!;

describe("IL → TX in July 2026, $300,000 wages, through the projection", () => {
  const ys = years(earner("IL", [move(2026, 7, "TX")]));
  const stay = years(earner("IL", [move(2026, 7)]));

  it("the household's AGI is the wages alone (no pool, no deferral)", () => {
    expect(at(ys, 2026).adjustedGrossIncome).toBe(300_000);
  });
  it("2026: July to Illinois (the higher), 4.95% × 175,000 = $8,662.50; full-year IL without the move $14,850", () => {
    expect(at(ys, 2026).stateTax).toBeCloseTo(8_662.5, 6);
    expect(at(ys, 2026).residency?.moveMonth).toBe("OLD");
    expect(at(stay, 2026).stateTax).toBeCloseTo(14_850, 6);
    expect(at(ys, 2026).residency?.rule).toBe("PART_YEAR");
  });
  it("2027 on: Texas, $0", () => {
    for (const y of [2027, 2028, 2029, 2030]) {
      expect(at(ys, y).stateTax).toBe(0);
      expect(at(ys, y).residency?.rule).toBe("FULL_YEAR_ELSEWHERE");
    }
  });
  it("the federal figures and the wages do not move", () => {
    expect(at(ys, 2026).federalTax).toBe(at(stay, 2026).federalTax);
  });
});

describe("no code is no move, byte-identical", () => {
  it("a RELOCATION row without a code: no year carries a residency; every figure equals the row naming the home state", () => {
    const none = years(earner("IL", [move(2026, 7)]));
    const home = years(earner("IL", [move(2026, 7, "IL")]));
    expect(none.some((y) => "residency" in y)).toBe(false);
    expect(home.some((y) => "residency" in y)).toBe(false);
    expect(none).toEqual(home);
  });
  it("a code on a non-RELOCATION row moves nothing", () => {
    const custom = years(earner("IL", [move(2026, 7, "TX", "CUSTOM")]));
    const plain = years(earner("IL", [move(2026, 7, undefined, "CUSTOM")]));
    expect(custom).toEqual(plain);
  });
  it("no tax config: no move is read", () => {
    const input = { ...earner("IL", [move(2026, 7, "TX")]), taxConfig: undefined };
    expect(years(input).some((y) => "residency" in y)).toBe(false);
  });
});

describe("a retiree's move year is decided on the next dollar, not a $0 tie", () => {
  it("CA → TX in July: before its draws the retiree has no taxable income; July goes to California", () => {
    const ys = years(retiree("CA", [move(2026, 7, "TX")]));
    // the retiree draws from the taxable pool: the year has tax only after its draws
    expect(at(ys, 2026).taxableCapitalGains).toBeGreaterThan(0);
    expect(at(ys, 2026).residency?.moveMonth).toBe("OLD");
    expect(at(ys, 2026).residency?.periods[0].stateCode).toBe("CA");
    // CA-TABLE: at the law the year's California tax is $0 — AGI ≈ 14,943, taxable ≈ 9,094
    // after the 5,849 deduction → ≈ 90.94 of bracket tax, under the 157 exemption credit (153
    // × 1.025). The table without the credit said 54.05.
    expect(at(ys, 2026).stateTax).toBe(0);
  });
  it("TX → CA in July: July goes to California — the new side", () => {
    const ys = years(retiree("TX", [move(2026, 7, "CA")]));
    expect(at(ys, 2026).residency?.moveMonth).toBe("NEW");
  });
});

describe("several moves; stateMovesOf reads RELOCATION rows with a code and a line", () => {
  it("places a move at its earliest line's month; skips a lineless row", () => {
    const lineless = { ...move(2027, 3, "TX"), costLines: [] } as ProjectionMilestone;
    const moves = stateMovesOf([move(2027, 3, "TX"), lineless, move(2027, 3, "TX", "CUSTOM")], [], CY);
    expect(moves).toEqual([{ monthIndex: 2027 * 12 + 2, toStateCode: "TX" }]);
  });
  it("a year with two moves takes the higher state, whole", () => {
    const two = [move(2026, 4, "TX"), { ...move(2026, 9, "CA"), milestoneId: "mv2" } as ProjectionMilestone];
    const ys = years(earner("IL", two));
    const caFull = years(earner("CA", [])).find((y) => y.year === 2026)!.stateTax;
    expect(at(ys, 2026).residency?.rule).toBe("UNVERIFIED_HIGHER");
    expect(at(ys, 2026).stateTax).toBeCloseTo(caFull, 6);
    // and the latest move holds from 2027
    expect(at(ys, 2027).residency?.periods[0].stateCode).toBe("CA");
  });
});
