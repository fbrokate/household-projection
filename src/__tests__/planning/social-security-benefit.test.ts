import { describe, it, expect } from "vitest";
import {
  socialSecurityBenefitInYear,
  claimingAgeFactor,
  benefitAtClaimingAge,
  claimFiguresFor,
  SOURCED_REAL_WAGE_DIFFERENTIAL,
} from "../../planning/social-security-benefit.js";
import { runProjection, type ProjectionInput } from "../../planning/projection-engine.js";

const I = 0.03;
const D = 0.0113;

describe("a statement is today's dollars (hand KATs)", () => {
  // Alex: 32 in 2026, a $2,800 statement, claims at 67 (year index 35, 2061).
  //   wage years  = 60 − 32 = 28   →  × 1.0413^28 = × 3.105448382
  //   flat 60–62
  //   COLA years  = 67 − 62 = 5    →  × 1.03^5    = × 1.159274074
  //   2,800 × 12 × 3.105448382 × 1.159274074 = $120,962.21 a year ($10,080.18 a month)
  it("a 32-year-old with a $2,800 statement claiming at 67 — the claim year, nominal", () => {
    const got = socialSecurityBenefitInYear({
      statementMonthly: 2800, claimingAge: 67, ageNow: 32, yearIndex: 35, inflationRate: I, realWageDifferential: D, benefitReduction: 0,});
    expect(got).toBeCloseTo(120_962.21, 1);
  });

  // 2084 = year index 58, age 90. COLA years = 90 − 62 = 28 → × 1.03^28 = × 2.287927676
  //   2,800 × 12 × 3.105448382 × 2.287927676 = $238,729.39 a year
  it("the same member in 2084 (age 90), nominal", () => {
    const got = socialSecurityBenefitInYear({
      statementMonthly: 2800, claimingAge: 67, ageNow: 32, yearIndex: 58, inflationRate: I, realWageDifferential: D, benefitReduction: 0,});
    expect(got).toBeCloseTo(238_729.39, 1);
  });

  // Today's money in the claim year: 120,962.21 ÷ 1.03^35 (2.813862454) = $42,987.96 a year =
  // $3,582.33 a month — MORE than the $2,800 statement, because wages outrun prices by 1.13 pp
  // for 28 years. In 2084: 238,729.39 ÷ 1.03^58 is the same $42,987.96 — after 62 the COLA IS
  // inflation, so the real benefit is flat.
  it("today's-money value: $3,582 a month in the claim year, and the same in 2084", () => {
    const claimYear = socialSecurityBenefitInYear({
      statementMonthly: 2800, claimingAge: 67, ageNow: 32, yearIndex: 35, inflationRate: I, realWageDifferential: D, benefitReduction: 0,});
    const y2084 = socialSecurityBenefitInYear({
      statementMonthly: 2800, claimingAge: 67, ageNow: 32, yearIndex: 58, inflationRate: I, realWageDifferential: D, benefitReduction: 0,});
    expect(claimYear / Math.pow(1.03, 35) / 12).toBeCloseTo(3_582.33, 1);
    expect(y2084 / Math.pow(1.03, 58) / 12).toBeCloseTo(3_582.33, 1);
  });

  it("a member ALREADY CLAIMING is paid the statement in year one — $35,760, not $44,890", () => {
    const y0 = socialSecurityBenefitInYear({ statementMonthly: 2980, claimingAge: 67, ageNow: 77, yearIndex: 0, inflationRate: I, benefitReduction: 0,});
    const y5 = socialSecurityBenefitInYear({ statementMonthly: 2980, claimingAge: 67, ageNow: 77, yearIndex: 5, inflationRate: I, benefitReduction: 0,});
    expect(y0).toBe(35_760);
    expect(y5).toBeCloseTo(41_455.64, 1);
  });

  it("a member who claimed EARLY is paid the statement as the check — no second reduction", () => {
    expect(
      socialSecurityBenefitInYear({ statementMonthly: 1960, claimingAge: 62, ageNow: 70, yearIndex: 0, inflationRate: I, benefitReduction: 0,}),
    ).toBe(23_520);
  });

  it("a member already claiming has no claim-age figure to show; one not yet claiming does", () => {
    // 77, claimed at 67: the statement is the check.
    expect(claimFiguresFor({ statementMonthly: 2980, claimingAge: 67, currentAge: 77 })).toEqual({ atClaim: null, at70: null });
    // 40, claims at 62: $2,500 × 0.70 = $1,750; at 70: $2,500 × 1.24 = $3,100.
    expect(claimFiguresFor({ statementMonthly: 2500, claimingAge: 62, currentAge: 40 })).toEqual({ atClaim: 1750, at70: 3100 });
    // Claiming at 70 already: nothing is added by waiting to 70.
    expect(claimFiguresFor({ statementMonthly: 2500, claimingAge: 70, currentAge: 40 })).toEqual({ atClaim: 3100, at70: null });
  });

  // A member PAST 62, not yet claiming: 64, claims at 67 (index 3). No wage years (already
  // past 60); COLA from now, 3 years → 2,500 × 12 × 1.03^3 = $32,781.81
  it("a member past 62 who has not claimed — COLA from now, no wage years", () => {
    expect(
      socialSecurityBenefitInYear({ statementMonthly: 2500, claimingAge: 67, ageNow: 64, yearIndex: 2, inflationRate: I, benefitReduction: 0,}),
    ).toBe(0);
    expect(
      socialSecurityBenefitInYear({ statementMonthly: 2500, claimingAge: 67, ageNow: 64, yearIndex: 3, inflationRate: I, realWageDifferential: D, benefitReduction: 0,}),
    ).toBeCloseTo(32_781.81, 1);
  });

  // A member BETWEEN 60 AND 62: 61, claims at 67 (index 6). No wage years; flat to 62; COLA 62
  // → 67 = 5 years → 2,500 × 12 × 1.03^5 = $34,778.22
  it("a member between 60 and 62 — flat to 62, COLA from 62", () => {
    expect(
      socialSecurityBenefitInYear({ statementMonthly: 2500, claimingAge: 67, ageNow: 61, yearIndex: 6, inflationRate: I, realWageDifferential: D, benefitReduction: 0,}),
    ).toBeCloseTo(34_778.22, 1);
  });

  it("claiming at 62 pays 70% of the statement; at 70, 124%", () => {
    expect(claimingAgeFactor(62)).toBeCloseTo(0.7, 12);
    expect(claimingAgeFactor(70)).toBeCloseTo(1.24, 12);
    expect(claimingAgeFactor(67)).toBe(1);
    expect(
      socialSecurityBenefitInYear({ statementMonthly: 2800, claimingAge: 62, ageNow: 32, yearIndex: 30, inflationRate: I, realWageDifferential: D, benefitReduction: 0,}),
    ).toBeCloseTo(73_040.15, 1);
    expect(
      socialSecurityBenefitInYear({ statementMonthly: 2800, claimingAge: 70, ageNow: 32, yearIndex: 38, inflationRate: I, realWageDifferential: D, benefitReduction: 0,}),
    ).toBeCloseTo(163_901.56, 1);
    expect(benefitAtClaimingAge(2500, 62)).toBe(1750);
    expect(benefitAtClaimingAge(2500, 70)).toBe(3100);
  });

  it("the factor is clamped to 62–70: an age outside it reads as the nearest real one", () => {
    // The boundary pair: 61 is 62's factor, 71 is 70's.
    expect(claimingAgeFactor(61)).toBeCloseTo(0.7, 12);
    expect(claimingAgeFactor(62)).toBeCloseTo(0.7, 12);
    expect(claimingAgeFactor(70)).toBeCloseTo(1.24, 12);
    expect(claimingAgeFactor(71)).toBeCloseTo(1.24, 12);

    expect(claimingAgeFactor(58)).toBeCloseTo(0.7, 12);
    expect(claimingAgeFactor(58)).not.toBeCloseTo(0.5, 6);
    expect(claimingAgeFactor(75)).toBeCloseTo(1.24, 12);
    expect(benefitAtClaimingAge(2500, 58)).toBe(1750);
    expect(benefitAtClaimingAge(2500, 75)).toBe(3100);
    // The benefit in a year reads the clamped factor too — a stored 58 pays the 62 figure,
    // never $1,458 a month off an age nobody can claim at.
    expect(
      socialSecurityBenefitInYear({ statementMonthly: 2800, claimingAge: 58, ageNow: 32, yearIndex: 30, inflationRate: I, realWageDifferential: D, benefitReduction: 0,}),
    ).toBeCloseTo(
      socialSecurityBenefitInYear({ statementMonthly: 2800, claimingAge: 62, ageNow: 32, yearIndex: 30, inflationRate: I, realWageDifferential: D, benefitReduction: 0,}),
      6,
    );
  });

  // The haircut applies last: 120,962.21 × 0.8 = $96,769.77
  it("the benefit reduction (haircut) applies to the whole payout", () => {
    expect(
      socialSecurityBenefitInYear({ statementMonthly: 2800, claimingAge: 67, ageNow: 32, yearIndex: 35, inflationRate: I, realWageDifferential: D, benefitReduction: 0.2 }),
    ).toBeCloseTo(96_769.77, 1);
  });

  it("the default differential is the sourced 1.13 pp", () => {
    expect(SOURCED_REAL_WAGE_DIFFERENTIAL.rate).toBe(0.0113);
    expect(SOURCED_REAL_WAGE_DIFFERENTIAL.vintage).toMatch(/2025 Trustees/);
    // Omitting the differential uses it: equal to the explicit D run.
    expect(
      socialSecurityBenefitInYear({ statementMonthly: 2800, claimingAge: 67, ageNow: 32, yearIndex: 35, inflationRate: I, benefitReduction: 0,}),
    ).toBeCloseTo(120_962.21, 1);
  });
});

// ── The engine: one inflation reaches the benefit, and nothing else does ──────

function engineInput(over: { inflationRate?: number; claimingAge?: number; age?: number; milestones?: ProjectionInput["milestones"] } = {}): ProjectionInput {
  return {
    assumptions: {
      inflationRate: over.inflationRate ?? 0.03,
      ssBenefitReduction: 0,
      returnUsLargeCap: 0.07,
      returnUsSmallCap: 0.08,
      returnIntlDeveloped: 0.06,
      returnEmergingMarkets: 0.065,
      returnUsAggregateBonds: 0.04,
      returnRealEstate: 0.06,
      returnCash: 0.02,
      returnListedReits: 0.06,
      retirementSpendingPct: 0.8,
      spendingGrowthRate: 0.005,
      savingsToInvestmentsPct: 0.6,
    },
    members: [
      {
        memberId: "ada",
        name: "Taylor",
        currentAge: over.age ?? 77,
        retirementAge: 63,
        currentAnnualSalary: 0,
        salaryGrowthRate: 0,
        annualBonusEstimate: 0,
        ssBenefitMonthly: 2980,
        ssClaimingAge: over.claimingAge ?? 67,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    milestones: over.milestones ?? [],
    snapshot: {
      totalAssets: 800000,
      totalLiabilities: 0,
      investmentAssets: 700000,
      cashAssets: 0,
      currentAnnualSpending: 60000,
      currentAnnualIncome: 0,
      assetAllocation: { equities: 0.5, fixedIncome: 0.4, realEstate: 0, cash: 0.1, other: 0 },
    },
    projectionYears: 10,
  };
}

const ssIn = (r: ReturnType<typeof runProjection>, i: number) =>
  r.years[i].incomeBySource.filter((s) => s.kind === "benefit").reduce((t, s) => t + s.amount, 0);

describe("through the engine", () => {
  it("retired Taylor (77, claimed at 67, $2,980) is paid $35,760 in year one", () => {
    const r = runProjection(engineInput(), { currentYear: 2026 });
    expect(ssIn(r, 0)).toBe(35_760);
  });

  it("the plan's ONE inflation is the COLA", () => {
    const at3 = runProjection(engineInput({ inflationRate: 0.03 }), { currentYear: 2026 });
    const at2 = runProjection(engineInput({ inflationRate: 0.02 }), { currentYear: 2026 });
    expect(ssIn(at3, 5)).toBeCloseTo(41_455.64, 1);
    expect(ssIn(at2, 5)).toBeCloseTo(39_481.93, 1);
  });

  it("the engine applies the claim-age factor", () => {
    const r = runProjection(engineInput({ age: 61, claimingAge: 62 }), { currentYear: 2026 });
    expect(ssIn(r, 0)).toBe(0);
    expect(ssIn(r, 1)).toBeCloseTo(25_032, 6);
  });

  it("the engine ignores the lines on a SOCIAL_SECURITY milestone", () => {
    const withRow = runProjection(
      engineInput({
        milestones: [
          {
            name: "Social Security",
            type: "SOCIAL_SECURITY",
            triggerYear: 2026,
            triggerAge: null,
            anchor: "YEAR",
            memberId: null,
            costLines: [
              { kind: "MONTHLY_INCOME", label: "Benefit", amount: 2000, share: null, startsAtYear: 2026, startsAtMonth: 1, runsForMonths: null },
            ],
          },
        ],
      }),
      { currentYear: 2026 },
    );
    const without = runProjection(engineInput(), { currentYear: 2026 });
    expect(withRow.years[3].grossIncome).toBe(without.years[3].grossIncome);
    expect(withRow.years[9].netWorth).toBe(without.years[9].netWorth);
  });
});
