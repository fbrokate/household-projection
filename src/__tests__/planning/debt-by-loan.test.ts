/**
 * The engine's per-loan ledger, and the identity that binds it.
 *
 * `ProjectionYear.debtByLoan` is the amortising ledger's own year-end balances, EXPOSED rather
 * than recomputed. Two things have to be true of it forever, and neither is visible in a
 * total.
 */

import { describe, it, expect } from "vitest";
import { runProjection, type ProjectionInput } from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";

const CURRENT_YEAR = 2026;

/** Three loans of different rates AND different balances, so the two orders differ. */
const LOANS = [
  { label: "Joint Mortgage", balance: 320_000, annualRateRatio: 0.065, monthlyPayment: 2_400 },
  { label: "Sam Student Loan", balance: 48_000, annualRateRatio: 0.055, monthlyPayment: 520 },
  { label: "Alex Auto Loan", balance: 18_000, annualRateRatio: 0.079, monthlyPayment: 460 },
] as const;

const CARD_BALANCE = 4_500;

function input(over: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    assumptions: defaultProjectionAssumptions(),
    members: [
      {
        memberId: "m1",
        name: "Alex",
        currentAge: 40,
        retirementAge: 65,
        currentAnnualSalary: 200_000,
        salaryGrowthRate: 0.03,
        ssBenefitMonthly: 2_400,
        ssClaimingAge: 67,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    snapshot: {
      totalAssets: 900_000,
      totalLiabilities: LOANS.reduce((s, d) => s + d.balance, 0) + CARD_BALANCE,
      investmentAssets: 500_000,
      cashAssets: 60_000,
      currentAnnualIncome: 200_000,
      currentAnnualSpending: 96_000,
      assetAllocation: { equities: 0.7, fixedIncome: 0.25, cash: 0.05 },
      debts: LOANS.map((d) => ({ ...d })),
    },
    projectionYears: 30,
    milestones: [],
    ...over,
  } as ProjectionInput;
}

describe("ProjectionYear.debtByLoan", () => {
  it("Σ loans + Σ riding = totalLiabilities, in EVERY year", () => {
    const { years } = runProjection(input(), { currentYear: CURRENT_YEAR });
    expect(years.length).toBeGreaterThan(10);
    for (const y of years) {
      const scheduled = y.debtByLoan.reduce((s, d) => s + d.balance, 0);

      expect(y.totalLiabilities - scheduled).toBeCloseTo(CARD_BALANCE, 6);
    }
  });

  it("index i is snapshot.debts[i], in every year, whatever the order they clear in", () => {
    const { years } = runProjection(input(), { currentYear: CURRENT_YEAR });
    for (const y of years) {
      expect(y.debtByLoan.map((d) => d.label)).toEqual(LOANS.map((d) => d.label));
    }
  });

  it("every year is its OWN snapshot — the ledger is mutated in place", () => {
    const { years } = runProjection(input(), { currentYear: CURRENT_YEAR });
    const mortgage = (i: number) => years[i]!.debtByLoan[0]!.balance;
    // Strictly falling, and the FIRST year is not the last year's balance.
    expect(mortgage(0)).toBeGreaterThan(mortgage(1));
    expect(mortgage(0)).toBeGreaterThan(mortgage(years.length - 1));
    // …and no two rows share an object.
    expect(years[0]!.debtByLoan[0]).not.toBe(years[1]!.debtByLoan[0]);
  });

  it("a household with no amortising debt carries an empty list, not an absent one", () => {
    const { years } = runProjection(
      input({
        snapshot: { ...input().snapshot, debts: [], totalLiabilities: 0 },
      }),
      { currentYear: CURRENT_YEAR },
    );
    for (const y of years) expect(y.debtByLoan).toEqual([]);
  });

  it("keeps a retired loan's ZERO entry rather than dropping it — its payoff year is the mark", () => {
    const { years } = runProjection(input(), { currentYear: CURRENT_YEAR });
    const last = years[years.length - 1]!;
    // The auto loan is long gone by year 30 and its slot is still there.
    expect(last.debtByLoan).toHaveLength(LOANS.length);
    expect(last.debtByLoan[2]!.balance).toBe(0);
    // …and the year it first reaches zero is a real, single year.
    const payoff = years.find((y) => y.debtByLoan[2]!.balance <= 0)?.year;
    expect(payoff).toBeGreaterThan(CURRENT_YEAR);
    expect(payoff).toBeLessThan(CURRENT_YEAR + 10);
  });
});

describe("the payoff order is a SORT KEY, not a second ledger", () => {
  it("changes NOTHING when there is nothing extra to send", () => {
    const avalanche = runProjection(
      input({ snapshot: { ...input().snapshot, debtOrder: "AVALANCHE" } }),
      { currentYear: CURRENT_YEAR },
    );
    const snowball = runProjection(
      input({ snapshot: { ...input().snapshot, debtOrder: "SNOWBALL" } }),
      { currentYear: CURRENT_YEAR },
    );
    // Byte-for-byte, not "close": with no extra the servicing block takes the untouched path
    // and never consults the order at all.
    expect(snowball.years.map((y) => y.totalLiabilities)).toEqual(
      avalanche.years.map((y) => y.totalLiabilities),
    );
    expect(snowball.years.map((y) => y.debtInterest)).toEqual(
      avalanche.years.map((y) => y.debtInterest),
    );
  });

  it("sends the extra to the highest RATE under AVALANCHE and the smallest BALANCE under SNOWBALL", () => {
    const payoffs = (order: "AVALANCHE" | "SNOWBALL"): (number | null)[] => {
      const { years } = runProjection(
        input({
          snapshot: { ...input().snapshot, debtExtraMonthly: 800, debtOrder: order },
        }),
        { currentYear: CURRENT_YEAR },
      );
      return LOANS.map(
        (_, i) => years.find((y) => y.debtByLoan[i]!.balance <= 0)?.year ?? null,
      );
    };
    const avalanche = payoffs("AVALANCHE");
    const snowball = payoffs("SNOWBALL");

    // The auto loan is BOTH the costliest (7.9%) and the smallest ($18K), so it clears first
    // either way — which is exactly why the assertion is on the OTHER two, where the two
    // strategies genuinely disagree.
    expect(avalanche[2]).toEqual(snowball[2]);
    // Under snowball the student loan ($48K) gets the extra before the mortgage ($320K); under
    // avalanche the mortgage (6.5%) gets it before the student loan (5.5%).
    expect(snowball[1]!).toBeLessThan(avalanche[1]!);
    expect(snowball[0]!).toBeGreaterThan(avalanche[0]!);
  });

  it("pays LESS interest under AVALANCHE — which is the whole claim the pill makes", () => {
    const interest = (order: "AVALANCHE" | "SNOWBALL"): number =>
      runProjection(
        input({
          snapshot: { ...input().snapshot, debtExtraMonthly: 800, debtOrder: order },
        }),
        { currentYear: CURRENT_YEAR },
      ).years.reduce((s, y) => s + y.debtInterest, 0);
    expect(interest("AVALANCHE")).toBeLessThan(interest("SNOWBALL"));
  });

  it("defaults to AVALANCHE — an absent order is today's behaviour, not an unknown", () => {
    const stated = runProjection(
      input({ snapshot: { ...input().snapshot, debtExtraMonthly: 800, debtOrder: "AVALANCHE" } }),
      { currentYear: CURRENT_YEAR },
    );
    const absent = runProjection(
      input({ snapshot: { ...input().snapshot, debtExtraMonthly: 800 } }),
      { currentYear: CURRENT_YEAR },
    );
    expect(absent.years.map((y) => y.totalLiabilities)).toEqual(
      stated.years.map((y) => y.totalLiabilities),
    );
  });
});
