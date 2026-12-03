/**
 * The ledger contract for a loan the plan takes on later.
 *
 * `debtByLoan` is positional to the ledger, fixed length, zero entries kept. A loan that
 * starts in 2028 therefore cannot be APPENDED mid-run; it is PRE-REGISTERED before the loop,
 * after the loans the household holds today, and.
 *
 *   · reads 0 before its month, takes its principal on IN its month, and is
 *     serviced in every month from then on (payment in `debtService`)
 *   · `Σ loans + Σ riding = totalLiabilities` still holds every year
 *   · AVALANCHE orders it by rate among all loans; SNOWBALL by its amount at start
 *   · its payoff year is searched from its OWN first year — a pre-start zero is
 *     "not yet", never "paid off"
 *   · a label shared with another loan is NOT a defect: the ledger
 *     keys each loan by its id, numbers the repeated label for display, and
 *     never throws; an aimed extra keyed by the label reaches the FIRST loan
 *     that carries it (a loan held today before one a row takes on)
 */
import { describe, it, expect } from "vitest";
import { runProjection, type ProjectionInput, type ProjectionDebt } from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";

const CURRENT_YEAR = 2026;
const TODAY: ProjectionDebt = { label: "Auto Loan", balance: 18_000, annualRateRatio: 0.079, monthlyPayment: 460 };
/** A $400,000 mortgage at 6% over 30 years, taken on in March 2028. */
const MORTGAGE_START = 2028 * 12 + 2;
const RATE = 0.06;
const PAYMENT = (400_000 * (RATE / 12)) / (1 - Math.pow(1 + RATE / 12, -360));
const LATER: ProjectionDebt = {
  label: "New home mortgage",
  balance: 400_000,
  annualRateRatio: RATE,
  monthlyPayment: PAYMENT,
  startsAtMonthIndex: MORTGAGE_START,
};

function input(debts: ProjectionDebt[], over: Partial<ProjectionInput["snapshot"]> = {}): ProjectionInput {
  return {
    assumptions: defaultProjectionAssumptions(),
    members: [
      {
        memberId: "m1",
        name: "Alex",
        currentAge: 40,
        retirementAge: 65,
        currentAnnualSalary: 250_000,
        salaryGrowthRate: 0,
        ssBenefitMonthly: 0,
        ssClaimingAge: 70,
        annualBonusEstimate: 0,
        salaryByYear: {},
        incomeSources: [],
      },
    ],
    snapshot: {
      totalAssets: 900_000,

      totalLiabilities: TODAY.balance,
      investmentAssets: 600_000,
      cashAssets: 60_000,
      currentAnnualIncome: 250_000,
      currentAnnualSpending: 90_000,
      assetAllocation: { equities: 0.7, fixedIncome: 0.25, cash: 0.05 },
      debts: debts.map((d) => ({ ...d })),
      ...over,
    },
    projectionYears: 40,
    milestones: [],
  } as ProjectionInput;
}

describe("a later loan is pre-registered, 0 until its month, serviced from it", () => {
  const { years } = runProjection(input([TODAY, LATER]), { currentYear: CURRENT_YEAR });
  const y = (year: number) => years.find((r) => r.year === year)!;

  it("the ledger order is today's loans, then the later one — in every year", () => {
    for (const r of years) expect(r.debtByLoan.map((d) => d.label)).toEqual([TODAY.label, LATER.label]);
  });

  it("reads 0 in 2026 and 2027, and its principal less ten months of amortisation at the end of 2028", () => {
    expect(y(2026).debtByLoan[1]!.balance).toBe(0);
    expect(y(2027).debtByLoan[1]!.balance).toBe(0);
    let b = 400_000;
    for (let m = 0; m < 10; m++) b = b + b * (RATE / 12) - PAYMENT;
    expect(y(2028).debtByLoan[1]!.balance).toBeCloseTo(b, 6);
  });

  it("its payment lands in debtService from its first month — ten payments in 2028, twelve after", () => {
    const base = runProjection(input([TODAY]), { currentYear: CURRENT_YEAR }).years;
    const extra = (year: number) => y(year).debtService - base.find((r) => r.year === year)!.debtService;
    expect(extra(2027)).toBeCloseTo(0, 6);
    expect(extra(2028)).toBeCloseTo(10 * PAYMENT, 4);
    expect(extra(2029)).toBeCloseTo(12 * PAYMENT, 4);
  });

  it("Σ loans + riding = totalLiabilities, every year (nothing rides here)", () => {
    for (const r of years) {
      expect(r.totalLiabilities - r.debtByLoan.reduce((s, d) => s + d.balance, 0)).toBeCloseTo(0, 6);
    }
  });
});

describe("the payoff order counts the later loan", () => {
  it("AVALANCHE: an extra dollar goes to the highest RATE among all loans", () => {
    const hot: ProjectionDebt = { ...LATER, label: "Hot loan", annualRateRatio: 0.2, balance: 50_000, monthlyPayment: 1_000 };
    const { years } = runProjection(input([TODAY, hot], { debtExtraMonthly: 500, debtOrder: "AVALANCHE" }), {
      currentYear: CURRENT_YEAR,
    });
    const base = runProjection(input([TODAY, hot], { debtExtraMonthly: 0 }), { currentYear: CURRENT_YEAR }).years;
    // From 2029 (the hot loan live all year) the extra goes to it, not the auto loan.
    const hot2029 = years.find((r) => r.year === 2029)!.debtByLoan[1]!.balance;
    const hotBase = base.find((r) => r.year === 2029)!.debtByLoan[1]!.balance;
    expect(hot2029).toBeLessThan(hotBase - 5_000);
  });

  it("SNOWBALL orders a later loan by its amount AT START, not by the 0 it reads today", () => {
    // Today: $60K at 3% (a long tail). Later: $200K from March 2028. By amount at start the
    // $60K loan is smaller → it takes the $400 extra. Ordered by the 0 the later loan reads
    // today, the $200K loan would sort first and take it.
    const today: ProjectionDebt = { label: "Today loan", balance: 60_000, annualRateRatio: 0.03, monthlyPayment: 300 };
    const large: ProjectionDebt = { ...LATER, label: "Large later loan", balance: 200_000, annualRateRatio: 0.03, monthlyPayment: 900 };
    const run = (extra: number) =>
      runProjection(
        input([today, large], { debtExtraMonthly: extra, debtOrder: "SNOWBALL", totalLiabilities: today.balance }),
        { currentYear: CURRENT_YEAR },
      ).years;
    const withExtra = run(400);
    const noExtra = run(0);
    const at = (ys: typeof withExtra, yr: number, i: number) => ys.find((r) => r.year === yr)!.debtByLoan[i]!.balance;
    expect(at(withExtra, 2030, 0)).toBeLessThan(at(noExtra, 2030, 0) - 10_000);
    expect(at(withExtra, 2030, 1)).toBeCloseTo(at(noExtra, 2030, 1), 6);
  });
});

describe("a shared label is household data, not a defect", () => {
  const acct: ProjectionDebt = { ...TODAY, id: "account:a1" };
  const line: ProjectionDebt = { ...LATER, id: "line:l1", label: TODAY.label };

  it("never throws; each loan keeps its id, and the repeated label is numbered for display", () => {
    const { years } = runProjection(input([acct, line]), { currentYear: CURRENT_YEAR });
    const y = years.find((r) => r.year === 2029)!;
    expect(y.debtByLoan.map((d) => d.id)).toEqual(["account:a1", "line:l1"]);
    expect(y.debtByLoan.map((d) => d.label)).toEqual(["Auto Loan", "Auto Loan (2)"]);
    expect(y.debtByLoan[1]!.balance).toBeGreaterThan(300_000);
  });

  it("a fixture that states no id is keyed by its ledger position", () => {
    const { years } = runProjection(input([TODAY, { ...LATER, label: TODAY.label }]), { currentYear: CURRENT_YEAR });
    expect(years[0]!.debtByLoan.map((d) => d.id)).toEqual(["ledger:0", "ledger:1"]);
  });

  it("an extra aimed by the (unchanged) label key reaches ONE loan — the first that carries it — never both", () => {
    const run = (aimed: Record<string, number>) =>
      runProjection(input([acct, line], { debtExtraByLoan: aimed }), { currentYear: CURRENT_YEAR }).years;
    const base = run({});
    const aimed = run({ "Auto Loan": 300 });
    const at = (ys: typeof base, yr: number, i: number) => ys.find((r) => r.year === yr)!.debtByLoan[i]!.balance;

    expect(at(aimed, 2027, 0)).toBeLessThan(at(base, 2027, 0) - 3_000);
    // The second loan is read at 2029, After it starts (March 2028). At 2027 its balance is 0
    // in both runs, so a join by label — both loans taking the aimed money — could not show.
    // Mutation that reddens it: the aimed-extra map keyed by label instead of id.
    expect(at(base, 2029, 1)).toBeGreaterThan(0);
    expect(at(aimed, 2029, 1)).toBe(at(base, 2029, 1));
  });
});
