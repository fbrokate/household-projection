/**
 * A two-earner household, projected to age 95, then run through 1,000 simulated market paths.
 *
 *   npx tsx examples/basic.ts
 */

import {
  ASSUMPTION_REGISTER,
  monteCarloSeedForHousehold,
  resolveProjectionHorizon,
  resolveStoredAssumptions,
  runMonteCarloSimulation,
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
} from "../src/index.js";

// Pinned so the example prints the same figures every time it is run.
const CURRENT_YEAR = 2026;
const PATHS = 1_000;

const members: ProjectionMember[] = [
  earner("member-a", "Alex", 45, 120_000, 2_900),
  earner("member-b", "Sam", 43, 85_000, 2_300),
];

const horizon = resolveProjectionHorizon(members, CURRENT_YEAR);

// No stored row, so the labelled default set. One override, to show the resolution order.
const resolved = resolveStoredAssumptions(null, {
  assumptions: { spendingGrowthRate: 0.0025 },
});

const input: ProjectionInput = {
  assumptions: resolved.assumptions,
  members,
  milestones: [],
  projectionYears: horizon.years,
  snapshot: {
    totalAssets: 1_230_000,
    totalLiabilities: 310_000,
    investmentAssets: 560_000,
    cashAssets: 50_000,
    currentAnnualSpending: 120_000,
    currentAnnualIncome: 205_000,
    assetAllocation: { equities: 0.65, fixedIncome: 0.25, realEstate: 0.03, cash: 0.05, other: 0.02 },
    assetAllocationBasis: "HOLDINGS",
    taxableAssets: 110_000,
    taxDeferredAssets: 400_000,
    taxExemptAssets: 50_000,
    taxableBasisRatio: 0.7,
    taxableBasisSource: "HOLDINGS",
    debts: [
      {
        id: "mortgage",
        label: "Mortgage",
        balance: 310_000,
        annualRateRatio: 0.045,
        monthlyPayment: 1_900,
      },
    ],
  },
  taxConfig: {
    filingStatus: "MARRIED_FILING_JOINTLY",
    stateCode: "IL",
    cityCode: null,
    filing: "STATED",
    state: "STATED",
    city: "NONE",
    unrecognizedCity: null,
  },
};

const plan = runProjection(input, { currentYear: CURRENT_YEAR });
const { summary, completeness } = plan;

console.log(`Projecting ${horizon.years} years, ${CURRENT_YEAR} to ${CURRENT_YEAR + horizon.years - 1}`);
console.log(`Basis: ${completeness.basis}`);
if (completeness.missingImproving.length > 0) {
  console.log(`Would sharpen it: ${completeness.missingImproving.join(", ")}`);
}

console.log("\nyear   age       income     spending          tax    net worth");
for (const y of plan.years) {
  if ((y.year - CURRENT_YEAR) % 5 !== 0) continue;
  const cells = [y.grossIncome, y.totalExpenses, y.totalTax, y.netWorth].map((n) => usd(n).padStart(11));
  console.log(`${y.year}   ${String(y.age).padStart(3)}  ${cells.join("  ")}`);
}

console.log(`\nRetirement in ${summary.retirementYear}, net worth then ${usd(summary.netWorthAtRetirement ?? 0)}`);
console.log(
  summary.firstUnfundedYear == null
    ? "On the expected path the spending is funded every year."
    : `On the expected path the money runs short in ${summary.firstUnfundedYear}.`,
);

const mc = runMonteCarloSimulation(input, {
  numSimulations: PATHS,
  projectionYears: horizon.years,
  seed: monteCarloSeedForHousehold("example-household"),
  currentYear: CURRENT_YEAR,
});

if (mc.successRate == null) {
  console.log(`\nNo simulation: ${mc.completeness.missingRequired.join(", ")} missing.`);
} else {
  const poorMarkets = mc.depletion?.poorMarketsYear;
  console.log(`\nMonte Carlo, ${mc.runsCompleted} paths`);
  console.log(`  Depletion probability: ${((1 - mc.successRate) * 100).toFixed(1)}%`);
  console.log(`  In poor markets (the worst 1 in 10) the money lasts to: ${poorMarkets ?? "the end of the plan"}`);
  console.log(`  Net worth at the end: p10 ${usd(mc.atEnd.p10)}, p50 ${usd(mc.atEnd.p50)}, p90 ${usd(mc.atEnd.p90)}`);
}

const pending = ASSUMPTION_REGISTER.filter((e) => e.citation.status === "pending");
console.log(`\nDefaults in use with no source: ${pending.map((e) => e.id).join(", ")}`);

function earner(
  memberId: string,
  name: string,
  currentAge: number,
  salary: number,
  ssBenefitMonthly: number,
): ProjectionMember {
  return {
    memberId,
    name,
    currentAge,
    birthYear: CURRENT_YEAR - currentAge,
    retirementAge: 66,
    currentAnnualSalary: salary,
    salaryGrowthRate: 0.03,
    annualBonusEstimate: 0,
    ssBenefitMonthly,
    ssClaimingAge: 67,
    salaryByYear: {},
    incomeSources: [
      {
        label: `${name}'s salary`,
        type: "W2_SALARY",
        annualAmount: salary,
        growthRate: 0.03,
        annualBonus: 0,
        startYear: null,
        endYear: null,
        amountByYear: {},
        stopsAtRetirement: true,
      },
    ],
  };
}

function usd(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}
