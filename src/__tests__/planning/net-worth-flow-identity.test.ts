/** The NET-worth flow, exposed — And the three identities that bind it. */

import { describe, it, expect } from "vitest";
import type { CostLine } from "../../planning/cost-lines.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMilestone,
  type ProjectionYear,
} from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";
import { HOUSEHOLD_INPUTS } from "./fixtures/sample-household-inputs.js";

const CURRENT_YEAR = 2026;
/** "Exact to the cent" — two decimal places, same tolerance the spec measures to. */
const CENT_PLACES = 2;

const SAMPLE_EMAILS = Object.keys(HOUSEHOLD_INPUTS);

// ── I-1 — the asset-side flow ──

function assetFlow(y: ProjectionYear, prevTotalAssets: number) {
  const rhs =
    y.saved +

    y.fromSale +
    y.unfundedShortfall +
    y.investmentGrowth +
    y.nonInvestableGrowth +
    y.cashGrowth +
    y.assetChange +

    (y.buyerStock?.value ?? 0);
  return { rhs, preFloor: prevTotalAssets + rhs };
}

describe("totalAssets(y) − totalAssets(y−1) = saved + fromSale + unfundedShortfall + investmentGrowth + nonInvestableGrowth + cashGrowth + assetChange", () => {
  for (const profile of SAMPLE_EMAILS) {
    it(`${profile}: exact to the cent, every year, and the floor never has to fire`, () => {
      const { input } = HOUSEHOLD_INPUTS[profile]!;
      const { years } = runProjection(input, { currentYear: CURRENT_YEAR });
      // thin is `CANNOT_PROJECT` and publishes NO years at all; there is nothing for the
      // identity to assert there.
      if (years.length === 0) return;
      expect(years.length).toBeGreaterThan(5);
      let prev = input.snapshot.totalAssets;
      for (const y of years) {
        const { preFloor } = assetFlow(y, prev);

        expect(preFloor).toBeGreaterThanOrEqual(-0.005);
        expect(y.totalAssets).toBeCloseTo(Math.max(0, preFloor), CENT_PLACES);
        prev = y.totalAssets;
      }
    });
  }

  it("a constructed household whose OPENING assets are already negative: the floor fires, and breaks the naive identity on purpose", () => {
    // Every flow this year is zero (no income, no spending, no growth, no milestones) so the
    // ONLY thing that can move `totalAssets` is the floor itself — proving the assertion above
    // is a real check: a production line that forgot the floor (or published the PRE-floor
    // value) would pass this household's I-1 at face value and only THIS case catches it.
    const underwater: ProjectionInput = {
      assumptions: { ...defaultProjectionAssumptions(), inflationRate: 0, returnCash: 0 },
      members: [
        {
          memberId: "m1",
          name: "Alex",
          currentAge: 40,
          retirementAge: 65,
          currentAnnualSalary: 0,
          salaryGrowthRate: 0,
          ssBenefitMonthly: 0,
          ssClaimingAge: 67,
          annualBonusEstimate: 0,
          salaryByYear: {},
          incomeSources: [],
        },
      ],
      snapshot: {
        totalAssets: -10_000,

        totalLiabilities: 5_000,
        investmentAssets: 0,
        cashAssets: 0,
        currentAnnualIncome: 10_000,
        currentAnnualSpending: 10_000,
        assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
      },
      projectionYears: 2,
      milestones: [],
    } as ProjectionInput;

    const { years } = runProjection(underwater, { currentYear: CURRENT_YEAR });
    const y0 = years[0]!;
    const { rhs, preFloor } = assetFlow(y0, underwater.snapshot.totalAssets);

    // The household's own opening position is already underwater — the clamp's precondition,
    // demonstrated directly rather than asserted.
    expect(preFloor).toBeLessThan(0);
    // The engine floors it...
    expect(y0.totalAssets).toBe(0);
    // ...and the NAIVE identity (no floor accounted for) is now FALSE — this is the red the
    // production floor is named against. If it ever passed, the floor had silently stopped
    // firing.
    expect(y0.totalAssets - underwater.snapshot.totalAssets).not.toBeCloseTo(rhs, CENT_PLACES);
  });
});

// ── I-2 — the liability-side flow ──

describe("totalLiabilities(y) − totalLiabilities(y−1) = liabilitiesTaken − principalRepaid", () => {
  for (const profile of SAMPLE_EMAILS) {
    it(`${profile}: exact, every year`, () => {
      const { input } = HOUSEHOLD_INPUTS[profile]!;
      const { years } = runProjection(input, { currentYear: CURRENT_YEAR });
      let prev = input.snapshot.totalLiabilities;
      for (const y of years) {
        expect(y.totalLiabilities - prev).toBeCloseTo(y.liabilitiesTaken - y.principalRepaid, CENT_PLACES);
        prev = y.totalLiabilities;
      }
    });
  }

  it("a financed home: a later loan's principal lands in liabilitiesTaken exactly the year it starts", () => {
    const { input, years } = financedHomeHousehold();
    let prev = input.snapshot.totalLiabilities;
    const startYear = 2028;
    let sawTheLoanLand = false;
    for (const y of years) {
      expect(y.totalLiabilities - prev).toBeCloseTo(y.liabilitiesTaken - y.principalRepaid, CENT_PLACES);
      if (y.year === startYear) {
        expect(y.liabilitiesTaken).toBeCloseTo(240_000, CENT_PLACES);
        sawTheLoanLand = true;
      } else {
        expect(y.liabilitiesTaken).toBeCloseTo(0, CENT_PLACES);
      }
      prev = y.totalLiabilities;
    }
    expect(sawTheLoanLand).toBe(true);
  });

  it("a financed goal dated BEFORE the plan's first year: the loan the ledger activates at month 0 lands in year one's liabilitiesTaken", () => {
    // The same household read as the plan of 2029: the mortgage line is dated March 2028,
    // before the plan starts — a home bought last year that the household has not marked done.
    // The ledger activates that loan in the plan's FIRST month (`inService`, `mi >=
    // startsAtMonthIndex`), so its balance sits in year one's `totalLiabilities`; the
    // principal must sit in year one's `liabilitiesTaken` too, or I-2 is off by the whole
    // loan.
    const { input, years } = financedHomeHousehold(2029);
    expect(years[0]!.year).toBe(2029);
    let prev = input.snapshot.totalLiabilities;
    for (const y of years) {
      expect(y.totalLiabilities - prev).toBeCloseTo(y.liabilitiesTaken - y.principalRepaid, CENT_PLACES);
      prev = y.totalLiabilities;
    }
    const y0 = years[0]!;
    expect(y0.liabilitiesTaken).toBeCloseTo(240_000, CENT_PLACES);
    for (const y of years.slice(1)) expect(y.liabilitiesTaken).toBeCloseTo(0, CENT_PLACES);
    // I-3: the principal still attributes to the goal that took it on.
    const forThisGoal = y0.goalEffects.find((e) => e.milestoneId === "ms-home");
    expect(forThisGoal?.liabilityTaken).toBeCloseTo(240_000, CENT_PLACES);
  });
});

// ── I-3 — the per-goal breakdown sums to the aggregate ──

function sumGoalEffects(y: ProjectionYear) {
  return y.goalEffects.reduce(
    (s, e) => ({
      cost: s.cost + e.cost,
      assetChange: s.assetChange + e.assetChange,
      liabilityTaken: s.liabilityTaken + e.liabilityTaken,
    }),
    { cost: 0, assetChange: 0, liabilityTaken: 0 },
  );
}

describe("Σ goalEffects.{cost,assetChange,liabilityTaken} = expensesByKind.goals / assetChange / liabilitiesTaken", () => {
  for (const profile of SAMPLE_EMAILS) {
    it(`${profile}: cost and liabilityTaken exact every year; assetChange exact`, () => {
      const { input } = HOUSEHOLD_INPUTS[profile]!;
      const { years } = runProjection(input, { currentYear: CURRENT_YEAR });
      for (const y of years) {
        const sum = sumGoalEffects(y);
        expect(sum.cost).toBeCloseTo(y.expensesByKind.goals, CENT_PLACES);
        expect(sum.liabilityTaken).toBeCloseTo(y.liabilitiesTaken, CENT_PLACES);

        expect(sum.assetChange).toBeCloseTo(y.assetChange, CENT_PLACES);
      }
    });
  }

  it("an empty year publishes the SAME frozen array", () => {
    const { input } = HOUSEHOLD_INPUTS[SAMPLE_EMAILS[0]!]!;
    const { years } = runProjection(input, { currentYear: CURRENT_YEAR });
    const empties = years.filter((y) => y.goalEffects.length === 0);
    expect(empties.length).toBeGreaterThan(0);
    for (let i = 1; i < empties.length; i++) {
      expect(empties[i]!.goalEffects).toBe(empties[0]!.goalEffects);
    }
  });

  it("a financed home: the loan's principal attributes to ITS milestone, by id — the provenance round-trip", () => {
    const { years } = financedHomeHousehold();
    const startYear = 2028;
    const y = years.find((r) => r.year === startYear)!;
    const forThisGoal = y.goalEffects.find((e) => e.milestoneId === "ms-home");
    expect(forThisGoal).toBeDefined();
    expect(forThisGoal!.liabilityTaken).toBeCloseTo(240_000, CENT_PLACES);
    expect(forThisGoal!.assetChange).toBeCloseTo(300_000, CENT_PLACES);
    // The identity still ties on this household too.
    const sum = sumGoalEffects(y);
    expect(sum.liabilityTaken).toBeCloseTo(y.liabilitiesTaken, CENT_PLACES);
    expect(sum.assetChange).toBeCloseTo(y.assetChange, CENT_PLACES);
  });

  it("a constructed over-sale household: the goal's sale follows the clamp to what was applied", () => {
    // The row claims to sell a $50,000 asset; the household owns no
    // non-investable asset at all (`investmentAssets === totalAssets`), so
    // the sale-limit clamp lets nothing through. `ProjectionYear.assetChange`
    // publishes the APPLIED total (0, nothing to sell) and the goal's entry
    // follows it — before the fix it kept the STATED −50,000.
    const line = (over: Partial<CostLine> & Pick<CostLine, "kind" | "amount">): CostLine => ({
      label: over.kind,
      share: null,
      startsAtYear: 2027,
      startsAtMonth: 1,
      runsForMonths: null,
      priceYear: 2027,
      ...over,
    });
    const sell: ProjectionMilestone = {
      name: "Sell the lake house",
      type: "ASSET_SALE",
      milestoneId: "ms-oversell",
      triggerYear: 2027,
      triggerAge: null,
      anchor: "YEAR",
      memberId: null,
      costLines: [line({ kind: "ASSET_CHANGE", amount: -50_000 })],
    };
    const input: ProjectionInput = {
      assumptions: { ...defaultProjectionAssumptions(), inflationRate: 0 },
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
        totalAssets: 500_000,
        totalLiabilities: 0,
        investmentAssets: 500_000,
        cashAssets: 0,
        currentAnnualIncome: 200_000,
        currentAnnualSpending: 100_000,
        assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
      },
      projectionYears: 3,
      milestones: [sell],
    } as ProjectionInput;

    const { years } = runProjection(input, { currentYear: CURRENT_YEAR });
    const y = years.find((r) => r.year === 2027)!;
    const sum = sumGoalEffects(y);
    expect(y.assetChange).toBeCloseTo(0, CENT_PLACES);
    // The red this clamp is named against: a consumer summing goalEffects would otherwise
    // believe $50,000 left the household when nothing did.
    expect(sum.assetChange).toBeCloseTo(y.assetChange, CENT_PLACES);
    // A sale scaled to nothing publishes 0, never −0.
    expect(Object.is(y.goalEffects.find((e) => e.milestoneId === "ms-oversell")!.assetChange, -0)).toBe(false);
  });

  it("a partial over-sale beside a purchase: every sale is cut by ONE factor, the purchase is not, and the entries add to the applied total", () => {
    // Inflation 0, so the non-investable half holds exactly $80,000 when the clamp reads it.
    // Same year: goal A sells $90,000, goal B sells $30,000, goal C buys $10,000 — a net sale
    // of $110,000 against $80,000 held. The engine applies −$80,000; the sales are scaled by f
    // = (−80,000 − 10,000) / (−120,000) = 0.75 → A −67,500, B −22,500.
    const line = (amount: number): CostLine => ({
      label: "ASSET_CHANGE",
      kind: "ASSET_CHANGE",
      amount,
      share: null,
      startsAtYear: 2027,
      startsAtMonth: 1,
      runsForMonths: null,
      priceYear: 2027,
    });
    const ms = (milestoneId: string, amount: number): ProjectionMilestone => ({
      name: milestoneId,
      type: amount < 0 ? "ASSET_SALE" : "HOME_PURCHASE",
      milestoneId,
      triggerYear: 2027,
      triggerAge: null,
      anchor: "YEAR",
      memberId: null,
      costLines: [line(amount)],
    });
    const input: ProjectionInput = {
      assumptions: { ...defaultProjectionAssumptions(), inflationRate: 0 },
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
        totalAssets: 580_000,
        totalLiabilities: 0,
        investmentAssets: 500_000,
        cashAssets: 0,
        currentAnnualIncome: 200_000,
        currentAnnualSpending: 100_000,
        assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
      },
      projectionYears: 3,
      milestones: [ms("ms-a", -90_000), ms("ms-b", -30_000), ms("ms-c", 10_000)],
    } as ProjectionInput;

    const { years } = runProjection(input, { currentYear: CURRENT_YEAR });
    const y = years.find((r) => r.year === 2027)!;
    expect(y.assetChange).toBeCloseTo(-80_000, CENT_PLACES);
    const by = (id: string) => y.goalEffects.find((e) => e.milestoneId === id)!.assetChange;
    expect(by("ms-a")).toBeCloseTo(-67_500, CENT_PLACES);
    expect(by("ms-b")).toBeCloseTo(-22_500, CENT_PLACES);
    expect(by("ms-c")).toBeCloseTo(10_000, CENT_PLACES);
    expect(sumGoalEffects(y).assetChange).toBeCloseTo(y.assetChange, CENT_PLACES);
  });
});

// ── Shared fixture — a financed home (I-2's and I-3's "a later loan lands") ──

function financedHomeHousehold(currentYear: number = CURRENT_YEAR) {
  const line = (over: Partial<CostLine> & Pick<CostLine, "kind" | "amount">): CostLine => ({
    label: over.kind,
    share: null,
    startsAtYear: 2028,
    startsAtMonth: 3,
    runsForMonths: null,
    priceYear: 2028,
    ...over,
  });
  const buy: ProjectionMilestone = {
    name: "Buy a home",
    type: "HOME_PURCHASE",
    milestoneId: "ms-home",
    triggerYear: 2028,
    triggerAge: null,
    anchor: "YEAR",
    memberId: null,
    costLines: [
      line({ kind: "ONE_OFF_COST", amount: 60_000, label: "Down payment" }),
      line({ kind: "ASSET_CHANGE", amount: 300_000, label: "The home" }),
      line({ kind: "LIABILITY_CHANGE", amount: 240_000, label: "New mortgage", annualRate: 0.065, termMonths: 360 }),
    ],
  };
  const input: ProjectionInput = {
    assumptions: { ...defaultProjectionAssumptions(), inflationRate: 0.03 },
    members: [
      {
        memberId: "m1",
        name: "Alex",
        currentAge: 35,
        retirementAge: 65,
        currentAnnualSalary: 300_000,
        salaryGrowthRate: 0,
        ssBenefitMonthly: 0,
        ssClaimingAge: 70,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    snapshot: {
      totalAssets: 1_000_000,
      totalLiabilities: 0,
      investmentAssets: 900_000,
      cashAssets: 100_000,
      currentAnnualIncome: 300_000,
      currentAnnualSpending: 120_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    },
    projectionYears: 10,
    milestones: [buy],
  } as ProjectionInput;
  return { input, ...runProjection(input, { currentYear }) };
}
