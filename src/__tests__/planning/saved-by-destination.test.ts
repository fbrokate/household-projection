/**
 * One number, two directions — `saved`, And where it went or came from.
 *
 * The Saved lens draws one mark a year: what the household kept, split by destination above
 * the zero rule and by pool below it.
 */

import { describe, it, expect } from "vitest";
import { milestoneFromImpact } from "../../planning/cost-lines.js";
import { runProjection, type ProjectionInput, type ProjectionYear } from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

const CURRENT_YEAR = 2026;
/** Dollars. A cent is float; a dollar is a defect. */
const CENT = 0.01;

const POOLS = ["cash", "taxable", "taxDeferred", "taxExempt"] as const;

const sum = (p: ProjectionYear["savedByDestination"]): number =>
  p.cash + p.taxable + p.taxDeferred + p.taxExempt;

function flatAssumptions() {
  return {
    ...defaultProjectionAssumptions(),
    inflationRate: 0,
    spendingGrowthRate: 0,
    returnUsLargeCap: 0,
    returnUsSmallCap: 0,
    returnIntlDeveloped: 0,
    returnEmergingMarkets: 0,
    returnUsAggregateBonds: 0,
    returnRealEstate: 0,
    returnCash: 0,
    returnListedReits: 0,
  };
}

function input(over: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: defaultProjectionAssumptions(),
    members: [
      {
        memberId: "m1",
        name: "Alex",
        currentAge: 45,
        retirementAge: 65,
        currentAnnualSalary: 220_000,
        salaryGrowthRate: 0.03,
        ssBenefitMonthly: 2_600,
        ssClaimingAge: 67,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    snapshot: {
      totalAssets: 1_500_000,
      totalLiabilities: 0,
      investmentAssets: 1_100_000,
      taxableAssets: 300_000,
      taxDeferredAssets: 700_000,
      taxExemptAssets: 100_000,
      cashAssets: 120_000,
      currentAnnualIncome: 220_000,
      currentAnnualSpending: 130_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    },
    projectionYears: 45,
    milestones: [],
    taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", "CA"),
    ...over,
  } as ProjectionInput;
}

/**
 * The engine's gross-up overshoot, named rather than tolerated.
 *
 * `withdrawalByPool.total + unfundedShortfall` is what the year's deficit cost the pools, and
 * `−netSavings` is the deficit.
 */
function grossUpOvershoot(y: ProjectionYear): number {
  // Only a DEFICIT year can overshoot: in a saving year nothing is sold, so the landings are
  // the whole of the flow and the identity is exact by construction. E-cash-tax: a deficit
  // year is one where something is SOLD or left unfunded — never read off the sign of
  // `netSavings`. A year whose only gap is the cash interest's own tax is a saving year (the
  // cash pool pays it out of the interest it holds), and its `netSavings` is below zero with
  // nothing drawn.
  if (y.netSavings >= 0 || (y.withdrawalByPool.total === 0 && y.unfundedShortfall === 0)) return 0;
  return y.withdrawalByPool.total + y.unfundedShortfall + y.netSavings;
}

/** The four identities, over every year of a run. Returns the worst residuals. */
function assertIdentities(years: readonly ProjectionYear[]): {
    saved: number;
    split: number;
    overshoot: number;
} {
  let worstSaved = 0;
  let worstSplit = 0;
  let worstOvershoot = 0;
  for (const y of years) {
    // ① — the definition against the engine's own accumulator.
    const d1 = Math.abs(y.saved + y.fromSale - (y.netSavings - y.rmdAmount));
    if (d1 > worstSaved) worstSaved = d1;
    expect(d1).toBeLessThan(CENT);

    // ② — the two sides against the number they decompose, WITH the engine's own overshoot
    // stated as a term. Exact, not tolerated.
    const over = grossUpOvershoot(y);
    if (Math.abs(over) > worstOvershoot) worstOvershoot = Math.abs(over);
    // The household never sells LESS than the year needed — that case is `unfundedShortfall`,
    // which is already on the left.
    expect(over).toBeGreaterThan(-CENT);
    // …and the overshoot is small: never a dollar in a year with no taxable draw, and never
    // more than a quarter of one percent of what was sold.
    if (y.withdrawalByPool.taxable === 0) expect(over).toBeLessThan(1 + CENT);
    else expect(over).toBeLessThan(Math.max(1, y.withdrawalByPool.total * 0.0025));
    const d2 = Math.abs(
      sum(y.savedByDestination) - sum(y.drawnByPool) - y.unfundedShortfall - (y.saved + y.fromSale) + over,
    );

    if (d2 > worstSplit) worstSplit = d2;
    expect(d2).toBeLessThan(CENT);

    // Every member of both sides is non-negative — one pool, one side, per year.
    for (const p of POOLS) {
      expect(y.savedByDestination[p]).toBeGreaterThanOrEqual(0);
      expect(y.drawnByPool[p]).toBeGreaterThanOrEqual(0);
      // …and never both, which is what the netting guarantees.
      expect(Math.min(y.savedByDestination[p], y.drawnByPool[p])).toBeLessThan(CENT);
    }

    // ③ — the deficit draw is a floor.
    expect(sum(y.drawnByPool)).toBeGreaterThanOrEqual(y.withdrawalByPool.total - CENT);
    // …per pool as well as in total, which is the half a sum cannot see.
    for (const p of POOLS) {
      expect(y.drawnByPool[p]).toBeGreaterThanOrEqual(y.withdrawalByPool[p] - CENT);
    }

    // ④ — only the RMD may open the tax-deferred gap.
    expect(y.drawnByPool.taxDeferred - y.withdrawalByPool.taxDeferred).toBeLessThanOrEqual(
      y.rmdAmount + CENT,
    );
    // …and no OTHER pool may open a gap at all — but the cash pool paying its own interest's
    // tax, which is stated as its own term, never a tolerance.
    expect(y.drawnByPool.cash - y.withdrawalByPool.cash).toBeLessThan(y.cashInterestTax + CENT);
    for (const p of ["taxable", "taxExempt"] as const) {
      expect(y.drawnByPool[p] - y.withdrawalByPool[p]).toBeLessThan(CENT);
    }
  }
  return { saved: worstSaved, split: worstSplit, overshoot: worstOvershoot };
}

const MILESTONES = [
  milestoneFromImpact({
    name: "Baby",
    type: "FAMILY",
    triggerYear: 2028,
    triggerAge: null,
    oneTimeCost: 8_000,
    oneTimeWindfall: null,
    monthlyIncomeChange: null,
    monthlyExpenseChange: 500,
    assetChange: null,
    liabilityChange: null,
    durationMonths: null,
  }),
  milestoneFromImpact({
    name: "Inheritance",
    type: "WINDFALL",
    triggerYear: 2031,
    triggerAge: null,
    oneTimeCost: null,
    oneTimeWindfall: 120_000,
    monthlyIncomeChange: null,
    monthlyExpenseChange: null,
    assetChange: null,
    liabilityChange: null,
    durationMonths: null,
  }),
];

describe("ProjectionYear.saved / savedByDestination / drawnByPool", () => {
  it("all four identities hold in EVERY year — accumulating, retiring, drawing down and past the RMD age", () => {
    const inp = input({
      milestones: MILESTONES,
      snapshot: {
        ...input().snapshot,
        totalLiabilities: 320_000,
        debts: [
          { label: "Mortgage", balance: 320_000, annualRateRatio: 0.065, monthlyPayment: 2_400 },
        ],
        debtExtraMonthly: 200,
      },
    });
    const { years } = runProjection(inp, { currentYear: CURRENT_YEAR });
    expect(years).toHaveLength(45);
    // The run must actually reach the states the identities are about.
    expect(years.some((y) => y.saved > 0)).toBe(true);
    expect(years.some((y) => y.saved < 0)).toBe(true);
    expect(years.some((y) => y.rmdAmount > 0)).toBe(true);
    expect(years.some((y) => y.withdrawalByPool.total > 0)).toBe(true);
    assertIdentities(years);
  });

  it("the identities hold on a household with NO tax pools and NO tax config — the single-pool path", () => {
    const { years } = runProjection(
      input({
        projectionYears: 40,
        taxConfig: undefined,
        snapshot: {
          totalAssets: 300_000,
          totalLiabilities: 0,
          investmentAssets: 150_000,
          cashAssets: 20_000,
          currentAnnualIncome: 90_000,
          currentAnnualSpending: 80_000,
          assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
        },
      }),
      { currentYear: CURRENT_YEAR },
    );
    expect(years.some((y) => y.withdrawalByPool.total > 0)).toBe(true);
    assertIdentities(years);
  });

  it("the identities hold on a household that runs out — `unfundedShortfall` is part of the subtraction, not an escape from it", () => {
    const { years } = runProjection(
      input({
        projectionYears: 40,
        members: [{ ...input().members[0]!, currentAge: 70, retirementAge: 60, ssBenefitMonthly: 900 }],
        snapshot: {
          totalAssets: 120_000,
          totalLiabilities: 0,
          investmentAssets: 60_000,
          taxableAssets: 30_000,
          taxDeferredAssets: 25_000,
          taxExemptAssets: 5_000,
          cashAssets: 10_000,
          currentAnnualIncome: 12_000,
          currentAnnualSpending: 90_000,
          assetAllocation: { equities: 0.4, fixedIncome: 0.6, realEstate: 0, cash: 0, other: 0 },
        },
      }),
      { currentYear: CURRENT_YEAR },
    );
    expect(years.some((y) => y.unfundedShortfall > 0)).toBe(true);
    assertIdentities(years);
  });

  it("in an ordinary saving year the destination split IS the contribution allocator's, unscaled", () => {
    // 60% of savings reaches the investment accounts (the registered `savings_to_investments`
    // default) and the rest lands in cash; the investable share follows the pools the
    // household ALREADY holds.
    const inp = input({
      projectionYears: 1,
      assumptions: { ...flatAssumptions(), savingsToInvestmentsPct: 0.6 },
    });
    const y = runProjection(inp, { currentYear: CURRENT_YEAR }).years[0]!;
    expect(y.rmdAmount).toBe(0);
    expect(y.saved).toBeCloseTo(y.netSavings, 6);
    expect(y.saved).toBeGreaterThan(0);

    const s = inp.snapshot;
    const priorTotal = s.taxableAssets! + s.taxDeferredAssets! + s.taxExemptAssets!;
    const investable = y.saved * 0.6;
    expect(y.savedByDestination.cash).toBeCloseTo(y.saved * 0.4, 6);
    expect(y.savedByDestination.taxable).toBeCloseTo(
      investable * (s.taxableAssets! / priorTotal),
      6,
    );
    expect(y.savedByDestination.taxDeferred).toBeCloseTo(
      investable * (s.taxDeferredAssets! / priorTotal),
      6,
    );
    expect(y.savedByDestination.taxExempt).toBeCloseTo(
      investable * (s.taxExemptAssets! / priorTotal),
      6,
    );
    expect(sum(y.drawnByPool)).toBe(0);
    expect(sum(y.savedByDestination)).toBeCloseTo(y.saved, 6);
  });

  it("a two-year fixture, `saved` and both splits verified by hand", () => {
    const { years } = runProjection(
      {
        ...input({
          projectionYears: 2,
          assumptions: { ...flatAssumptions(), savingsToInvestmentsPct: 1 },
          taxConfig: undefined,
          members: [
            {
              memberId: "m1",
              name: "Alex",
              currentAge: 40,
              retirementAge: 65,
              currentAnnualSalary: 200_000,
              salaryGrowthRate: 0,
              ssBenefitMonthly: 0,
              ssClaimingAge: 67,
              annualBonusEstimate: 0,
              salaryByYear: {},
              incomeSources: [],
            },
          ],
          snapshot: {
            totalAssets: 100_000,
            totalLiabilities: 0,
            investmentAssets: 100_000,
            taxableAssets: 100_000,
            taxDeferredAssets: 0,
            taxExemptAssets: 0,
            cashAssets: 0,
            currentAnnualIncome: 200_000,
            currentAnnualSpending: 100_000,
            assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
          },
          milestones: [
            milestoneFromImpact({
              name: "Baby",
              type: "FAMILY",
              triggerYear: 2027,
              triggerAge: null,
              oneTimeCost: 8_000,
              oneTimeWindfall: null,
              monthlyIncomeChange: null,
              monthlyExpenseChange: 500,
              assetChange: null,
              liabilityChange: null,
              durationMonths: null,
            }),
            milestoneFromImpact({
              name: "Bonus",
              type: "WINDFALL",
              triggerYear: 2027,
              triggerAge: null,
              oneTimeCost: null,
              oneTimeWindfall: 50_000,
              monthlyIncomeChange: null,
              monthlyExpenseChange: null,
              assetChange: null,
              liabilityChange: null,
              durationMonths: null,
            }),
          ],
        }),
      },
      { currentYear: CURRENT_YEAR },
    );

    expect(years[0]!.saved).toBeCloseTo(100_000, 6);
    expect(years[0]!.savedByDestination).toEqual({
      cash: 0,
      taxable: 100_000,
      taxDeferred: 0,
      taxExempt: 0,
    });
    expect(years[0]!.drawnByPool).toEqual({ cash: 0, taxable: 0, taxDeferred: 0, taxExempt: 0 });

    expect(years[1]!.saved).toBeCloseTo(136_000, 6);
    expect(years[1]!.netSavings).toBeCloseTo(136_000, 6);
    expect(years[1]!.savedByDestination.taxable).toBeCloseTo(136_000, 6);
    expect(years[1]!.savedByDestination.cash).toBeCloseTo(0, 6);
    expect(sum(years[1]!.drawnByPool)).toBeCloseTo(0, 6);
  });

  it("a required minimum the household LIVES ON is a draw from tax-deferred; one it re-saves is a transfer that nets to nothing", () => {
    // A retiree past the RMD age, drawing on her pools every year: the required minimum is
    // consumed, so it must appear below the zero rule and it must be charged to the pool it
    // left.
    const drawing = runProjection(
      input({
        projectionYears: 20,
        members: [{ ...input().members[0]!, currentAge: 76, retirementAge: 60, ssBenefitMonthly: 2_200 }],
        snapshot: {
          totalAssets: 1_400_000,
          totalLiabilities: 0,
          investmentAssets: 1_200_000,
          taxableAssets: 200_000,
          taxDeferredAssets: 900_000,
          taxExemptAssets: 100_000,
          cashAssets: 60_000,
          currentAnnualIncome: 26_400,
          currentAnnualSpending: 180_000,
          assetAllocation: { equities: 0.4, fixedIncome: 0.6, realEstate: 0, cash: 0, other: 0 },
        },
      }),
      { currentYear: CURRENT_YEAR },
    );
    assertIdentities(drawing.years);
    const spent = drawing.years.find((y) => y.rmdAmount > 0 && y.saved < 0)!;
    expect(spent).toBeDefined();
    // The whole distribution is below the line, on top of whatever the deficit block sold —
    // because in a year the household un-saved, none of it was kept.
    expect(spent.drawnByPool.taxDeferred - spent.withdrawalByPool.taxDeferred).toBeCloseTo(
      spent.rmdAmount,
      4,
    );

    // …and a household that saves MORE than its required minimum re-saves all of it, so the
    // transfer cancels: `saved` is `netSavings − rmd`, and the tax-deferred pool's net
    // movement is the allocator's landing less the RMD.
    const saving = runProjection(
      input({
        projectionYears: 12,
        members: [{ ...input().members[0]!, currentAge: 76, retirementAge: 90, ssBenefitMonthly: 2_200 }],
        snapshot: {
          totalAssets: 1_000_000,
          totalLiabilities: 0,
          investmentAssets: 800_000,
          taxableAssets: 400_000,
          taxDeferredAssets: 300_000,
          taxExemptAssets: 100_000,
          cashAssets: 80_000,
          currentAnnualIncome: 400_000,
          currentAnnualSpending: 60_000,
          assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
        },
      }),
      { currentYear: CURRENT_YEAR },
    );
    assertIdentities(saving.years);
    const kept = saving.years.find((y) => y.rmdAmount > 0 && y.netSavings > y.rmdAmount)!;
    expect(kept).toBeDefined();
    expect(kept.withdrawalByPool.total).toBe(0);
    expect(kept.saved).toBeCloseTo(kept.netSavings - kept.rmdAmount, 6);
    // Nothing was SOLD, so nothing may be drawn beyond the pool the transfer left — and the
    // two sides still sum to `saved`.
    expect(kept.drawnByPool.cash).toBe(0);
    expect(kept.drawnByPool.taxable).toBe(0);
    expect(kept.drawnByPool.taxExempt).toBe(0);
    expect(sum(kept.savedByDestination) - sum(kept.drawnByPool)).toBeCloseTo(kept.saved, 6);
  });

  it("`saved` equals `netSavings` in every RMD-free year — the one check that leaves the lens and asks the engine", () => {
    const { years } = runProjection(input({ milestones: MILESTONES }), {
      currentYear: CURRENT_YEAR,
    });
    const free = years.filter((y) => y.rmdAmount === 0);
    expect(free.length).toBeGreaterThan(20);
    // Not bit-exact: `saved` is assembled from `expensesByKind`, which re-associates the same
    // terms, so the two differ by float dust (measured at ~3e-11 on a $15,089 figure). A cent
    // is the claim; a dollar is a defect.
    for (const y of free) expect(Math.abs(y.saved - y.netSavings)).toBeLessThan(CENT);
  });
});
