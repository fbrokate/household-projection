import { describe, expect, it, vi } from "vitest";

vi.mock("../../tax/tax-engine.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../tax/tax-engine.js")>();
  return { ...real, computeAnnualTax: vi.fn(real.computeAnnualTax) };
});

import { computeAnnualTax } from "../../tax/tax-engine.js";
import { runProjection, type ProjectionInput, type ProjectionMilestone } from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";

/** A retiree drawing on taxable and deferred pools: every year runs the gross-up probes. */
const retiree = (milestones: ProjectionMilestone[]): ProjectionInput =>
  ({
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
    projectionYears: 3,
    milestones,
    taxConfig: {
      filingStatus: "SINGLE",
      stateCode: "CA",
      cityCode: null,
      filing: "STATED",
      state: "STATED",
      city: "NONE",
      unrecognizedCity: null,
    },
  }) as ProjectionInput;

const julyMove = {
  name: "Moving",
  type: "RELOCATION",
  milestoneId: "mv",
  triggerYear: 2026,
  triggerAge: null,
  anchor: "YEAR",
  memberId: null,
  toStateCode: "TX",
  costLines: [
    { kind: "ONE_OFF_COST", label: "Moving", amount: 5_000, share: null, startsAtYear: 2026, startsAtMonth: 7, runsForMonths: null },
  ],
} as ProjectionMilestone;

describe("one decision, one residency, every call of the move year", () => {
  it("the move year asks once (side undecided), then every call carries the same frozen residency", () => {
    const spy = vi.mocked(computeAnnualTax);
    spy.mockClear();
    const ys = runProjection(retiree([julyMove]), { currentYear: 2026 }).years;
    const calls = spy.mock.calls.filter(([, , , taxYear]) => taxYear === 2026).map(([income]) => income.residency);
    // the decision, then the final call(s) and the probes
    expect(calls.length).toBeGreaterThan(3);
    expect(calls[0]?.moveMonth).toBeUndefined();
    const frozen = calls.slice(1);
    expect(frozen.every((r) => r != null)).toBe(true);
    for (const r of frozen) expect(r).toEqual(frozen[0]);
    expect(frozen[0]?.moveMonth).toBe(ys[0].residency?.moveMonth);
  });
  it("a year after the move carries its full-year residency on every call; no decision is asked", () => {
    const spy = vi.mocked(computeAnnualTax);
    spy.mockClear();
    runProjection(retiree([julyMove]), { currentYear: 2026 });
    const calls = spy.mock.calls.filter(([, , , taxYear]) => taxYear === 2027).map(([income]) => income.residency);
    expect(calls.length).toBeGreaterThan(1);
    for (const r of calls) expect(r).toEqual({ periods: [{ stateCode: "TX", cityCode: null, fromMonth: 1 }] });
  });
});
