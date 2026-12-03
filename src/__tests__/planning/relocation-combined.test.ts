import { describe, expect, it } from "vitest";
import type { CostLine } from "../../planning/cost-lines.js";
import {
  datedSaleGains,
  runProjection,
  saleGainCharacters,
  type ProjectionInput,
  type ProjectionMilestone,
  type ProjectionYear,
  type SaleGain,
} from "../../planning/projection-engine.js";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { allocateYearIncome, type PlannedPeriod } from "../../tax/part-year-residency.js";
import type { TaxBasis } from "../../types/tax-basis.js";

const CY = 2026;

const basis = (stateCode: string): TaxBasis => ({
  filingStatus: "SINGLE",
  stateCode,
  cityCode: null,
  filing: "STATED",
  state: "STATED",
  city: "NONE",
  unrecognizedCity: null,
});

const lot = (qsbsAnswer: "YES" | "NO"): EngineEquityLot =>
  ({
    id: "lot-1",
    memberId: null,
    issuerName: "Acme",
    kind: "BOUGHT",
    shares: 10_000,
    grantedOn: null,
    grantedMonthOnly: false,
    acquiredOn: "2015-01-01",
    acquiredMonthOnly: false,
    pricePaidPerShare: null,
    valueAtAcquisitionPerShare: null,
    costBasisTotal: 0,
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

const sale = (month: number, amount: number): ProjectionMilestone => ({
  name: "The exit",
  type: "WINDFALL",
  milestoneId: "exit",
  triggerYear: CY,
  triggerAge: null,
  anchor: "YEAR",
  memberId: null,
  costLines: [
    {
      kind: "ONE_OFF_INFLOW",
      label: "The sale",
      amount,
      share: null,
      startsAtYear: CY,
      startsAtMonth: month,
      runsForMonths: null,
      priceYear: CY,
      equityLotId: "lot-1",
      namesLot: true,
      exitPayment: "CLOSING_CASH",
    } as CostLine,
  ],
});

const move = (toStateCode?: string): ProjectionMilestone =>
  ({
    name: "Moving",
    type: "RELOCATION",
    milestoneId: "mv",
    triggerYear: CY,
    triggerAge: null,
    anchor: "YEAR",
    memberId: null,
    costLines: [{ kind: "ONE_OFF_COST", label: "Moving", amount: 5_000, share: null, startsAtYear: CY, startsAtMonth: 7, runsForMonths: null }],
    ...(toStateCode != null ? { toStateCode } : {}),
  }) as ProjectionMilestone;

function input(home: string, wages: number, milestones: ProjectionMilestone[], qsbs: "YES" | "NO" = "NO"): ProjectionInput {
  return {
    assumptions: { ...defaultProjectionAssumptions(), inflationRate: 0.025 },
    members: [
      {
        memberId: "ana",
        name: "ana",
        currentAge: 40,
        retirementAge: 65,
        currentAnnualSalary: wages,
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
      currentAnnualIncome: wages,
      currentAnnualSpending: 120_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    },
    projectionYears: 2,
    milestones,
    taxConfig: basis(home),
    equityLots: { "lot-1": lot(qsbs) },
  } as ProjectionInput;
}

const y2026 = (i: ProjectionInput): ProjectionYear => runProjection(i, { currentYear: CY }).years.find((y) => y.year === CY)!;

describe("through the projection — the $1,000,000 gain sold after the move is Texas's", () => {
  const moved = y2026(input("IL", 240_000, [move("TX"), sale(9, 1_000_000)]));
  const stayed = y2026(input("IL", 240_000, [move(), sale(9, 1_000_000)]));

  it("Illinois taxes the resident period's wages only: 4.95% × 140,000 = $6,930 (July to the higher state)", () => {
    expect(moved.stateTax).toBeCloseTo(6_930, 6);
    expect(moved.residency?.rule).toBe("PART_YEAR");
    expect(moved.residency?.moveMonth).toBe("OLD");
  });

  it("full-year Illinois without the move: 4.95% × 1,240,000 = $61,380; the move saves $54,450", () => {
    expect(stayed.stateTax).toBeCloseTo(61_380, 6);
    expect(stayed.stateTax - moved.stateTax).toBeCloseTo(54_450, 6);
  });

  it("the sale adds $0 of Illinois tax: the move year with it equals the move year without it, state-wise", () => {
    const noSale = y2026(input("IL", 240_000, [move("TX")]));
    expect(moved.stateTax).toBeCloseTo(noSale.stateTax, 6);
  });
});

describe("§1202 under a move, CA → TX in July (relational)", () => {
  const col = (month: number, q: "YES" | "NO") => y2026(input("CA", 200_000, [move("TX"), sale(month, 2_000_000)], q));

  it("a sale in the California-resident period (March): California's qualified column equals its not-qualified column", () => {
    const yes = col(3, "YES");
    const no = col(3, "NO");
    expect(yes.stateTax).toBeGreaterThan(0);
    expect(yes.stateTax).toBeCloseTo(no.stateTax, 6);

    expect(no.federalTax - yes.federalTax).toBeGreaterThan(0);
  });

  it("a sale after the move (September): Texas taxes the gain $0 in both columns, and the columns are equal", () => {
    const yes = col(9, "YES");
    const no = col(9, "NO");
    for (const r of [yes, no]) {
      const tx = r.residency!.periods.find((p) => p.stateCode === "TX")!;
      expect(tx.stateTax).toBe(0);
    }
    expect(yes.stateTax).toBeCloseTo(no.stateTax, 6);
  });
});

describe("the balance — dated gains above the totals never unbalance the periods", () => {
  const periods: PlannedPeriod[] = [
    { stateCode: "IL", cityCode: null, fromMonth: 1, months: 6, method: "PERIOD_INCOME" },
    { stateCode: "TX", cityCode: null, fromMonth: 7, months: 6, method: "NONE" },
  ];
  it("a whole sale dated (1,000,000) against a state total of 400,000: the periods' AGIs still sum to the year's", () => {
    const totals = { agi: 640_000, longTermCapitalGains: 400_000, shortTermCapitalGains: 0 };
    const out = allocateYearIncome(periods, [{ month: 9, longTerm: 1_000_000, shortTerm: 0 }], totals);
    expect(out.reduce((s, p) => s + p.agi, 0)).toBeCloseTo(640_000, 6);
    expect(out.reduce((s, p) => s + p.longTermCapitalGains, 0)).toBeCloseTo(400_000, 6);
    expect(out[1]!.longTermCapitalGains).toBeCloseTo(400_000, 6);
  });
  it("CONTROL — dated gains inside the totals are placed as dated (unchanged)", () => {
    const totals = { agi: 1_240_000, longTermCapitalGains: 1_000_000, shortTermCapitalGains: 0 };
    const out = allocateYearIncome(periods, [{ month: 9, longTerm: 1_000_000, shortTerm: 0 }], totals);
    expect(out[0]!.agi).toBeCloseTo(120_000, 6);
    expect(out[1]!.agi).toBeCloseTo(1_120_000, 6);
  });
});

/**
 * FIX — the dated amount is each sale's FEDERALLY TAXABLE gain, and an excess never comes off
 * pro-rata. IL → TX in July, $240,000 wages; sale A in March (Illinois) $1,000,000 taxable;
 * sale B in September (Texas) $1,000,000 the §1202 exclusion takes out federally.
 */
describe("the two-sale case — Illinois keeps sale A whole: 4.95% × (140,000 + 1,000,000) = $56,430", () => {
  const residency = (gains: { month: number; longTerm: number; shortTerm: number }[]) => ({
    periods: [
      { stateCode: "IL", cityCode: null, fromMonth: 1 },
      { stateCode: "TX", cityCode: null, fromMonth: 7 },
    ],
    datedGains: gains,
    moveMonth: "OLD" as const,
  });
  const income = { ...emptyTaxableIncome(), w2Wages: 240_000, longTermCapitalGains: 1_000_000 };

  it("with sale B dated at its taxable $0 (the feeder's rule): Illinois $56,430", () => {
    const r = computeAnnualTax(
      { ...income, residency: residency([{ month: 3, longTerm: 1_000_000, shortTerm: 0 }, { month: 9, longTerm: 0, shortTerm: 0 }]) },
      "SINGLE",
      "IL",
      2026,
    );
    expect(r.stateTax).toBeCloseTo(56_430, 6);
  });

  it("even dated WHOLE (2,000,000 against a 1,000,000 total), the excess comes off Texas, never pro-rata: $56,430 (pro-rata printed 31,680)", () => {
    const r = computeAnnualTax(
      { ...income, residency: residency([{ month: 3, longTerm: 1_000_000, shortTerm: 0 }, { month: 9, longTerm: 1_000_000, shortTerm: 0 }]) },
      "SINGLE",
      "IL",
      2026,
    );
    expect(r.stateTax).toBeCloseTo(56_430, 6);
  });

  it("the feeder dates each sale at its own federally taxable gain, after its §1202 exclusion", () => {
    const sale = (soldOn: string, qualified: boolean): SaleGain =>
      ({
        role: "SALE",
        lineIndex: 0,
        lotId: soldOn,
        lotFound: true,
        proceeds: 1_000_000,
        basis: 0,
        basisMissing: [],
        gain: 1_000_000,
        soldOn,
        acquiredOn: "2015-01-01",
        longTerm: true,
        longTermFrom: "2016-01-02",
        projectsQualified: qualified,
        standing: { era: "SBJA_2010", computed: true, pct: 1, dollarCap: 10_000_000, nextTier: null },
      }) as SaleGain;
    const gains = [sale("2026-03-01", false), sale("2026-09-01", true)];
    const sold = saleGainCharacters(gains, 0);
    expect(sold.longTermCapitalGains).toBe(1_000_000);
    expect(sold.section1202ExcludedGain).toBe(1_000_000);
    expect(datedSaleGains(gains, sold.taxableBySale)).toEqual([
      { month: 3, longTerm: 1_000_000, shortTerm: 0 },
      // Its exclusion rides beside it, for Step 7's dated add-back only.
      { month: 9, longTerm: 0, shortTerm: 0, section1202Excluded: 1_000_000 },
    ]);
  });

  it("through the projection, IL → TX: sale A (March) taxable, sale B (September) qualified — Illinois $56,430 (the add-back of B is Texas's)", () => {
    const lotA = { ...lot("NO"), id: "lot-a" };
    const lotB = { ...lot("YES"), id: "lot-b" };
    const twoSales: ProjectionMilestone = {
      ...sale(3, 1_000_000),
      costLines: [
        { ...sale(3, 1_000_000).costLines[0]!, equityLotId: "lot-a" },
        { ...sale(9, 1_000_000).costLines[0]!, equityLotId: "lot-b" },
      ],
    };
    const i = { ...input("IL", 240_000, [move("TX"), twoSales]), equityLots: { "lot-a": lotA, "lot-b": lotB } };
    expect(y2026(i).stateTax).toBeCloseTo(56_430, 6);
  });
});
