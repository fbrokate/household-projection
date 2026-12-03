import { describe, it, expect } from "vitest";
import type { CostLine } from "../../planning/cost-lines.js";
import {
  runProjection,
  type ProjectionInput,
  type ProjectionMilestone,
  type ProjectionYear,
} from "../../planning/projection-engine.js";
import { defaultProjectionAssumptions } from "../../planning/projection-defaults.js";
import type { TaxBasis } from "../../types/tax-basis.js";

const CY = 2026;
const MFJ: TaxBasis = {
  filingStatus: "MARRIED_FILING_JOINTLY",
  stateCode: null,
  cityCode: null,
  filing: "STATED",
  state: "NOT_INCLUDED",
  city: "NONE",
  unrecognizedCity: null,
};

interface M {
  id: string;
  age: number;
  retire: number;
  salary: number;
  ss: number;
  claim: number;
}
const member = (m: M) => ({
  memberId: m.id,
  name: m.id,
  currentAge: m.age,
  retirementAge: m.retire,
  currentAnnualSalary: m.salary,
  salaryGrowthRate: 0.02,
  ssBenefitMonthly: m.ss,
  ssClaimingAge: m.claim,
  annualBonusEstimate: 0,
  salaryByYear: {},
  incomeSources: [],
});

function household(ms: ProjectionMilestone[], people: M[], dependents?: { dateOfBirth: Date | null }[]): ProjectionInput {
  return {
    assumptions: { ...defaultProjectionAssumptions(), inflationRate: 0.025 },
    members: people.map(member),
    snapshot: {
      totalAssets: 900_000,
      totalLiabilities: 0,
      investmentAssets: 600_000,
      taxableAssets: 200_000,
      taxDeferredAssets: 300_000,
      taxExemptAssets: 100_000,
      cashAssets: 300_000,
      currentAnnualIncome: people.reduce((s, p) => s + p.salary, 0),
      currentAnnualSpending: 70_000,
      assetAllocation: { equities: 0.6, fixedIncome: 0.4, realEstate: 0, cash: 0, other: 0 },
    },
    projectionYears: 30,
    milestones: ms,
    taxConfig: MFJ,
    ...(dependents ? { dependents } : {}),
  } as ProjectionInput;
}

const WEI: M = { id: "wei", age: 47, retire: 65, salary: 78_000, ss: 2_450, claim: 67 };
const ROBIN: M = { id: "robin", age: 44, retire: 65, salary: 57_000, ss: 1_890, claim: 67 };

const line = (over: Partial<CostLine> & Pick<CostLine, "kind">): CostLine => ({
  label: over.kind,
  amount: null,
  share: null,
  startsAtYear: 2028,
  startsAtMonth: 6,
  runsForMonths: null,
  priceYear: CY,
  ...over,
});
function divorceRow(memberId: string, lines: CostLine[] = [line({ kind: "INCOME_SHARE", share: 0 })]): ProjectionMilestone {
  return { name: "Separating", type: "DIVORCE", milestoneId: "div", triggerYear: 2028, triggerAge: null, anchor: "YEAR", memberId, costLines: lines };
}

const at = (ys: ProjectionYear[], y: number) => ys.find((r) => r.year === y)!;
const earned = (r: ProjectionYear, who: string) =>
  r.incomeBySource.filter((e) => e.kind === "earned" && e.memberId === who).reduce((s, e) => s + e.amount, 0);
const benefit = (r: ProjectionYear, who: string) =>
  r.incomeBySource.filter((e) => e.kind === "benefit" && e.memberId === who).reduce((s, e) => s + e.amount, 0);

describe("the partner's income leaves with them (engine)", () => {
  const base = runProjection(household([], [WEI, ROBIN]), { currentYear: CY }).years;
  const div = runProjection(household([divorceRow("robin")], [WEI, ROBIN]), { currentYear: CY }).years;

  it("2028 carries Robin's wages January–May only; every year from 2029 is Jordan's wage line to the cent", () => {
    expect(earned(at(div, 2028), "robin")).toBeCloseTo((earned(at(base, 2028), "robin") * 5) / 12, 6);
    for (const y of [2029, 2035, 2043]) {
      expect(earned(at(div, y), "robin")).toBe(0);
      expect(earned(at(div, y), "wei")).toBe(earned(at(base, y), "wei"));
    }
  });

  it("without the row, nothing leaves (the departure goes where the row goes)", () => {
    const again = runProjection(household([], [WEI, ROBIN]), { currentYear: CY }).years;
    expect(again).toEqual(base);
    expect(earned(at(base, 2030), "robin")).toBeGreaterThan(0);
  });
});

describe("Social Security and the retirement event stop counting (engine)", () => {
  // Both already claiming; Robin retires (her retirement event) LATER than Jordan.
  const ADA: M = { id: "ada", age: 66, retire: 66, salary: 0, ss: 2_980, claim: 66 };
  const CHIDI: M = { id: "chidi", age: 60, retire: 70, salary: 60_000, ss: 2_240, claim: 62 };
  const base = runProjection(household([], [ADA, CHIDI]), { currentYear: CY }).years;
  const div = runProjection(household([divorceRow("chidi")], [ADA, CHIDI]), { currentYear: CY }).years;

  it("the departing member's benefit counts its months before the month they leave, then $0", () => {
    expect(benefit(at(base, 2028), "chidi")).toBeGreaterThan(0);
    expect(benefit(at(div, 2028), "chidi")).toBeCloseTo((benefit(at(base, 2028), "chidi") * 5) / 12, 6);
    for (const y of [2029, 2040]) expect(benefit(at(div, y), "chidi")).toBe(0);
    // The remaining member's own benefit is untouched.
    expect(benefit(at(div, 2040), "ada")).toBe(benefit(at(base, 2040), "ada"));
  });

  it("the departure is the month the pay stops — a legal fee paid earlier on the row does not move it", () => {
    const earlyFee = runProjection(
      household(
        [
          divorceRow("chidi", [
            line({ kind: "ONE_OFF_COST", amount: 20_000, startsAtMonth: 1 }),
            line({ kind: "INCOME_SHARE", share: 0 }),
          ]),
        ],
        [ADA, CHIDI],
      ),
      { currentYear: CY },
    ).years;
    expect(benefit(at(earlyFee, 2028), "chidi")).toBeCloseTo(benefit(at(div, 2028), "chidi"), 6);
  });

  it("the household step-down follows the remaining adult — it does not wait for the departed one's retirement", () => {
    // Base: Morgan works until 70 (2036), so the step-down applies from 2036. After he leaves
    // (2028), Taylor — retired since the start of the plan — is the whole household.
    const pct = defaultProjectionAssumptions().retirementSpendingPct;
    expect(pct).toBeLessThan(1);
    const lb = at(base, 2030).expensesByKind.living;
    const ld = at(div, 2030).expensesByKind.living;
    expect(ld).toBeCloseTo(lb * pct, 4);
  });
});

describe("filing by year, read off the engine's own tax profile", () => {
  it("tight-budget's shape: MFJ before the divorce year, SINGLE from 2028 on (no dependent)", () => {
    const ys = runProjection(household([divorceRow("robin")], [WEI, ROBIN]), { currentYear: CY }).years;
    expect(at(ys, 2027).filingStatus).toBe("MARRIED_FILING_JOINTLY");
    for (const y of [2028, 2029, 2050]) expect(at(ys, y).filingStatus).toBe("SINGLE");
  });

  it("dual-earner's shape (a dependent born 2027): HEAD_OF_HOUSEHOLD 2028–2045, SINGLE from 2046", () => {
    const ys = runProjection(household([divorceRow("robin")], [WEI, ROBIN], [{ dateOfBirth: new Date("2027-04-18T00:00:00.000Z") }]), { currentYear: CY }).years;
    expect(at(ys, 2027).filingStatus).toBe("MARRIED_FILING_JOINTLY");
    for (const y of [2028, 2036, 2045]) expect(at(ys, y).filingStatus).toBe("HEAD_OF_HOUSEHOLD");
    expect(at(ys, 2046).filingStatus).toBe("SINGLE");
    // …and the tax is computed on it: the same income under HOH differs from MFJ.
    const plain = runProjection(household([divorceRow("robin")], [WEI, ROBIN]), { currentYear: CY }).years;
    expect(at(ys, 2030).federalTax).not.toBe(at(plain, 2030).federalTax);
  });

  it("without the row the household files as it says, every year", () => {
    const ys = runProjection(household([], [WEI, ROBIN], [{ dateOfBirth: new Date("2027-04-18T00:00:00.000Z") }]), { currentYear: CY }).years;
    for (const r of ys) expect(r.filingStatus).toBe("MARRIED_FILING_JOINTLY");
  });
});
