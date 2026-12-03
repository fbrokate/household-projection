/**
 * Projection Engine — Year-by-year financial projection computation.
 *
 * A pure function. Takes assumptions, member overrides, cost lines, milestones,
 * and current financial snapshot to produce a year-by-year projection of net worth, income,
 * expenses, assets, and liabilities.
 *
 * Includes tax-aware calculations: federal + state income tax, FICA, capital gains, RMDs, and
 * withdrawal sequencing in retirement.
 */

import { issuerKeyOf } from "../equity/issuer-key.js";
import {
  emptyTaxableIncome,
  type EarnerIncome,
  type TaxableIncome,
  type TaxDependents,
  type TaxResult,
} from "../tax/tax-engine.js";
import { qualifyingChildrenOfYear, withPlannedChildren } from "../tax/dependent-age.js";
import { rmdApplicableAge, rmdDivisor } from "../tax/tax-data.js";
import type { TaxBasis } from "../types/tax-basis.js";
import { tallyEngineWork } from "./engine-work.js";
import {
  resolveProjectionCompleteness,
  type ProjectionCompleteness,
  type ProjectionPrerequisites,
} from "./projection-completeness.js";
// One implementation of the member-income arm.
import { earnedIncomeForYear, stopsAtRetirementFor } from "./earned-income.js";
import { classifyIncome } from "./income-classification.js";
// One predicate for "This member is retired in YEAR i".
import { memberRetiredInYear } from "./retired-today.js";
import { WORK_TYPES } from "./work-types.js";
import type { EngineEquityLot } from "./engine-equity-lot.js";
import { isExerciseCostLine, isLottedLine, isOneOffPayLine, lotLineRole, payLineCashOf, type PayLineCash } from "./exit-line-roles.js";
import { answerPickOf, projectedAnswer } from "./answer-variants.js";
import { payPartStatedForProjection, tender409aUsable, tenderSplit, type TenderSplit } from "../tax/tender-offer.js";
import { isLongTerm, longTermFrom } from "../tax/holding-period.js";
import { keptVestBasisUnknown, type LotBasisGap } from "../tax/lot-basis.js";
import { section1202Standing, splitSection1202, type Section1202Standing } from "../tax/section-1202.js";
import {
  contractLotFacts,
  installmentContractsOfRow,
  installmentResidenceMonth,
  installmentSchedule,
  type ContractPaymentKind,
  type InstallmentContract,
} from "../tax/installment-sale.js";
import {
  isoBargainElementForYear,
  isoVestPreferenceForYear,
  type IsoExerciseEvent,
  type IsoExerciseFigure,
  type IsoVestPlan,
  type LotSaleEvent,
  type LotSaleOrdered,
} from "../tax/iso-exercise.js";
import {
  earlyTransferOf,
  electionArmOf,
  isoDispositionOfVestSlice,
  isoVestPlanOf,
  lotSlicesSold,
  transferSpreadOf,
  type EarlyTransfer,
  type ElectionArm,
  type LotPayLine,
  type LotSlice,
} from "../tax/equity-income.js";
import { carryMinimumTaxCredit, type AMTResultWithCredit } from "../tax/amt.js";
import {
  exchangeOutcome,
  exchangePartOf,
  exchangesOfLines,
  exchangeSharesOf,
  isExchangeCashLine,
  projectedReorgColumn,
  statedReorgAnswer,
  type ExchangeOutcome,
} from "../tax/reorganization.js";
import { isoDisposition, isoExerciseOnFile, type IsoDisposition } from "../tax/iso-dispositions.js";
import {
  NO_PAY_WITHHOLDING,
  creditedWithholding,
  flatRateAnswerOf,
  sumPayWithholding,
  withholdingOnPayLines,
  type FlatRateAnswer,
  type PayWithholdingTotals,
} from "../tax/supplemental-withholding.js";
import {
  hasCapitalLossCarry,
  NO_CAPITAL_LOSS_CARRY,
  LOSS_SAID,
  type CapitalLossCarry,
  type CapitalLossResult,
  type LossSaid,
} from "../tax/capital-loss.js";
// The growth model lives in one place now.
import { computeBlendedReturn, computeDividendYield } from "./asset-allocation.js";
import type { AssetAllocationBasis } from "./asset-allocation.js";
import {
  resolveAllocationPath,
  pathIndexForYear,
  type AllocationPlan,
} from "./glidepath.js";
import type { TaxableBasisSource } from "./taxable-basis.js";
import type { AssetAllocation } from "../types/asset-allocation.js";
// The order is a sort key, not a second ledger. One loop, one accrual, one accumulation order;
// this decides only the sequence the extra dollar is offered to the loans in. See
// `debt-order.ts` for why it is a module.
import { DEFAULT_DEBT_ORDER, type DebtOrderKey } from "./debt-order.js";
import {
  applyCostLinesForYear,
  isOrphanedLotLine,
  isShareSaleLine,
  linePricingFor,
  lineStartMonthIndex,
  milestoneBaseYear,
  milestoneLineOrigin,
  type CostLine,
  type LinePricing,
} from "./cost-lines.js";
import type { FoldedRaise } from "./earned-income.js";
import { isRetirementStageLine, retiredSpendingFactor, retirementStageRowOf } from "./retired-spending.js";
import { allocateRothContribution, type TaxExemptHolding } from "./roth-contributions.js";
import {
  allocateElectiveDeferral,
  type DeferralEarner,
  type TaxDeferredHolding,
  type WageBasis,
} from "./elective-deferrals.js";
import { anchorYearOf, type MilestoneAnchor } from "./milestone-anchor.js";
import { milestoneLoansOf, milestonePayoffsOf } from "./milestone-loans.js";
import {
  assetSplitsOf,
  filingStatusForYear,
  filingBasisForYear,
  keptFactorByMonth,
  memberDeparturesOf,
  monthsPresentInYear,
} from "./household-separation.js";
import type { TaxBasisFilingStatus } from "../types/tax-basis.js";
import { computeHouseholdTax, computeHouseholdTaxReturns, type HouseholdTaxBasis } from "../tax/filing-units.js";
import {
  isMoveYear,
  MOVE_MILESTONE_TYPE,
  residencyForYear,
  type ResidencyOutcome,
  type StateMove,
  type YearResidency,
  type DatedGain,
} from "../tax/part-year-residency.js";
import { sourcedPayLineOf, type SourcedPayKind, type SourcedPayLine, type SourcedPayOutcome } from "../tax/equity-sourcing.js";
import { preMedicareAnnualInYear, type PremiumShare } from "./pre-medicare-health.js";
import {
  memberBenefitInYear,
  type SocialSecurityRecord,
  SOCIAL_SECURITY_MILESTONE_TYPE,
} from "./social-security-benefit.js";
// One producer of the growth model, priced per posture. The engine calls the SAME
// `computeBlendedReturn` its year loop calls, on the same allocation, over an assumption set
// `applyReturnPosture` derives — it does not re-implement a blend or a tilt.
// `ProjectionResult.returns` exists so that no consumer has to.
import {
  RETURN_POSTURES,
  SOURCED_RETURN_VINTAGE,
  applyReturnPosture,
  type ReturnPostureKey,
} from "./return-posture.js";

// ── Input types ──

/** The assumption set the year loop reads. */
export interface ProjectionAssumptions {
  inflationRate: number;
  ssBenefitReduction: number;
  returnUsLargeCap: number;
  returnUsSmallCap: number;
  returnIntlDeveloped: number;
  returnEmergingMarkets: number;
  returnUsAggregateBonds: number;
  returnRealEstate: number;
  returnCash: number;
  returnListedReits: number;
  retirementSpendingPct: number;
  spendingGrowthRate: number;  // real growth above inflation (lifestyle creep)
  /**
   * The share of each year's net savings that reaches INVESTMENT accounts. The remainder joins
   * the non-investable assets, which grow with inflation.
   */
  savingsToInvestmentsPct: number;
}

export interface ProjectionIncomeSource {
  /** The `IncomeSource` row's id — what a folded raise names. */
  id?: string;
  label: string;
  type: string;
  annualAmount: number;
  growthRate: number;
  annualBonus: number;
  startYear: number | null;
  endYear: number | null;
  amountByYear: Record<string, number>;
  stopsAtRetirement: boolean;
  /**
   * The month the amount is as of — `EarnedIncomeSource`'s field, declared here so every
   * producer of this type states it. `null` = unknown.
   */
  amountAsOfMonthIndex?: number | null;
  /**
   * Whether these dollars are GROSS wages or W-2 Box 1 wages. Absent = GROSS: a pre-tax
   * deferral comes off them. See `elective-deferrals.ts`.
   */
  wageBasis?: WageBasis;
}

export interface ProjectionMember {
  memberId: string;
  name: string;
  currentAge: number | null;
  /** The calendar year of birth (the date of birth's year), `null` without one. */
  birthYear?: number | null;
  retirementAge: number;

  // Legacy single-source fields (used when incomeSources is empty)
  currentAnnualSalary: number;
  salaryGrowthRate: number;
  annualBonusEstimate: number;
  ssBenefitMonthly: number;
  ssClaimingAge: number;
  salaryByYear: Record<string, number>;
  // Multi-source: when non-empty, replaces the legacy fields above
  incomeSources: ProjectionIncomeSource[];
}

export interface ProjectionMilestone {
  name: string;
  type: string;
  /**
   * A baby's due month — a CHILD_BIRTH row's `paramsJson.when`, read by
   * `plannedChildDueMonth`. The run counts the row as a child for the year's tax
   * (`withPlannedChildren` over this run's own milestones), so the credit comes from the same
   * rows as the costs. OMITTED on every other row and on an undated Baby, so no other plan's
   * input or Monte Carlo key moves.
   */
  dueMonth?: string;

  milestoneId?: string;
  triggerYear: number | null;
  triggerAge: number | null;
  /** What the row's YEAR follows — `YEAR` · `AGE` · `AT_RETIREMENT`. */
  anchor: MilestoneAnchor;
  /**
   * Whose row it is. `null` = the household's.
   *
   * Load-bearing for `INCOME_SHARE`.
   */
  memberId?: string | null;

  costLines: readonly CostLine[];

  /**
   * Where a relocation moves to. A two-letter state code, read on a `RELOCATION` row only:
   * from the row's month (its earliest line, `stateMovesOf`) the household is taxed as a
   * resident of this state.
   */
  toStateCode?: string;

  /** A contract's stated selling price, by lot. */
  installmentStatedPriceByLot?: Readonly<Record<string, number>>;
}

/**
 * An installment debt the projection amortises year by year.
 *
 * REVOLVING debt (credit cards, lines of credit) is deliberately NOT modelled here.
 */
export interface ProjectionDebt {
  /**
   * The loan's identity in the ledger — `account:<id>` for a loan the household holds,
   * `line:<costLineId>` for one a plan row takes on. Never the label: a label is display, and
   * two loans a household can legitimately create may share one (an account added after the
   * plan named its mortgage; a second car). Optional for callers that hand the engine a bare
   * fixture — the engine falls back to the ledger position.
   */
  id?: string;
  label: string;
  /** Outstanding balance today, POSITIVE. */
  balance: number;
  /** Annual rate as a RATIO (0.065 = 6.5%). The authority hands both forms. */
  annualRateRatio: number;
  /** The scheduled monthly payment — stated, or amortised by the authority. */
  monthlyPayment: number;
  /**
   * A loan the plan takes on later. The month it starts, as a month index (`year × 12 + month
   * − 1`). `null` / absent = a loan the household holds today, amortising from the plan's
   * first month exactly as before. When set, `balance` is the PRINCIPAL at that month: the
   * ledger holds 0 before it, takes the principal on in that month, and services it in every
   * month from then on.
   */
  startsAtMonthIndex?: number | null;
  /**
   * Provenance, not an input — The ledger never reads it, exactly like
   * `ProjectionMilestone.milestoneId` which it is copied from. Set only by `milestoneLoansOf`
   * (`milestone-loans.ts`), for a loan a plan row takes on, so a later consumer can attribute
   * the loan's principal back to the goal that took it on without replaying the trigger rule.
   * `undefined` for a loan the household holds today (`ProjectionDebt.startsAtMonthIndex`
   * absent) and for a loan built from a hand-assembled milestone with no row to name.
   */
  milestoneId?: string;
}

/**
 * One amortising loan's year-end balance. See `ProjectionYear.debtByLoan` for the contract
 * this array holds — the positional join and the identity.
 */
export interface DebtByLoan {
  /** The loan's ledger identity — `ProjectionDebt.id`, or `ledger:<i>`. */
  readonly id: string;
  /**
   * The loan's own name, from the pool authority — DISAMBIGUATED for display when two loans
   * share one. Never an identity; join on `id` or the position.
   */
  readonly label: string;

  readonly balance: number;
}

/**
 * One milestone's whole effect on the balance sheet, for one YEAR — the per-goal breakdown
 * behind `ProjectionYear.goalEffects`, EXPOSED rather than recomputed.
 */
export interface GoalYearEffect {
  readonly milestoneId: string | null;
  /** This year's `ongoingExpense + oneTimeCost` for this milestone's lines. */
  readonly cost: number;

  readonly assetChange: number;
  /**
   * This milestone's contribution to `ProjectionYear.liabilitiesTaken` — a later loan's
   * principal (in the year the ledger activates it) plus this milestone's share of the year's
   * applied static-liability change.
   */
  readonly liabilityTaken: number;

  readonly splitOut?: number;

  readonly saleProceeds?: number;
  readonly paidFromSale?: number;

  readonly payoffAtClosing?: number;
  readonly taxFromSale?: number;

  readonly saleTaxNotComputed?: true;
  readonly fromSale?: number;

  readonly oneOffCost?: number;
}

/**
 * The empty YEAR, shared — every year with no live goal effect publishes this SAME frozen
 * array rather than a fresh `[]`. A fresh array per year is one more allocation in the Monte
 * Carlo path's inner loop for every path × every year a plan has nothing live; this constant
 * keeps that allocation flat.
 */
const EMPTY_GOAL_EFFECTS: readonly GoalYearEffect[] = Object.freeze([]);

type MutableGoalEffect = {
  milestoneId: string | null;
  cost: number;
  assetChange: number;
  liabilityTaken: number;
  splitOut?: number;
  saleProceeds?: number;
  paidFromSale?: number;
  payoffAtClosing?: number;
  taxFromSale?: number;
  saleTaxNotComputed?: true;
  fromSale?: number;
  oneOffCost?: number;
};

/**
 * The sale-limit clamp, carried to the per-goal breakdown. Called only in a year the clamp
 * fired (`applied ≠ stated`, which needs a net sale), so `sold < 0` and `bought + sold <
 * applied ≤ 0`. Every sale entry is scaled by ONE factor `f = (applied − bought) / sold ∈ [0,
 * 1)`, so the entries sum to `applied` again and no goal's share of the cut depends on the
 * order the milestones were read in. Purchases are left as stated — the clamp never limits
 * one. Mutates in place, allocates nothing (perf gate D2b).
 */
function scaleGoalSalesToApplied(effects: MutableGoalEffect[], applied: number): void {
  let bought = 0;
  let sold = 0;
  for (const e of effects) {
    if (e.assetChange > 0) bought += e.assetChange;
    else sold += e.assetChange;
  }
  if (!(sold < 0)) return;
  const f = (applied - bought) / sold;
  for (const e of effects) {
    // `|| 0` — a sale scaled to nothing publishes 0, never −0.
    if (e.assetChange < 0) e.assetChange = e.assetChange * f || 0;
  }
}

/**
 * Accumulates one patch into `effects`'s entry for `milestoneId`, creating the entry — and
 * MUTATING it on every later bump — rather than replacing it.
 */
function bumpGoalEffect(
  effects: MutableGoalEffect[],
  milestoneId: string | null,
  patch: Partial<{
    cost: number;
    assetChange: number;
    liabilityTaken: number;
    splitOut: number;
    saleProceeds: number;
    paidFromSale: number;
    payoffAtClosing: number;
    taxFromSale: number;
    saleTaxNotComputed: true;
    fromSale: number;
    oneOffCost: number;
  }>,
): void {
  let entry: MutableGoalEffect | undefined;
  for (const e of effects) {
    if (e.milestoneId === milestoneId) {
      entry = e;
      break;
    }
  }
  if (entry == null) {
    entry = { milestoneId, cost: 0, assetChange: 0, liabilityTaken: 0 };
    effects.push(entry);
  }
  if (patch.cost !== undefined) entry.cost += patch.cost;
  if (patch.assetChange !== undefined) entry.assetChange += patch.assetChange;
  if (patch.liabilityTaken !== undefined) entry.liabilityTaken += patch.liabilityTaken;
  if (patch.splitOut !== undefined) entry.splitOut = (entry.splitOut ?? 0) + patch.splitOut;
  if (patch.saleProceeds !== undefined) entry.saleProceeds = (entry.saleProceeds ?? 0) + patch.saleProceeds;
  if (patch.paidFromSale !== undefined) entry.paidFromSale = (entry.paidFromSale ?? 0) + patch.paidFromSale;
  if (patch.payoffAtClosing !== undefined) entry.payoffAtClosing = (entry.payoffAtClosing ?? 0) + patch.payoffAtClosing;
  if (patch.taxFromSale !== undefined) entry.taxFromSale = (entry.taxFromSale ?? 0) + patch.taxFromSale;
  if (patch.saleTaxNotComputed === true) entry.saleTaxNotComputed = true;
  if (patch.fromSale !== undefined) entry.fromSale = (entry.fromSale ?? 0) + patch.fromSale;
  if (patch.oneOffCost !== undefined) entry.oneOffCost = (entry.oneOffCost ?? 0) + patch.oneOffCost;
}

/**
 * One sale row in one YEAR — what its sale inflows brought in this year, and what its proceeds
 * paid at closing this year (the loan its OWN payoff retired, capped at the row's proceeds
 * received this year or earlier and not yet used).
 */
interface SaleRowOfYear {
  readonly milestoneId: string | null;
  proceeds: number;
  /** What its proceeds paid at closing: `payoff + tax`. */
  paid: number;

  payoff: number;

  tax: number;
}

/** The year's entry for a sale row, made on first touch. MODULE SCOPE, like `bumpGoalEffect`. */
function saleRowOf(rows: SaleRowOfYear[], milestoneId: string | null): SaleRowOfYear {
  for (const r of rows) if (r.milestoneId === milestoneId) return r;
  const r: SaleRowOfYear = { milestoneId, proceeds: 0, paid: 0, payoff: 0, tax: 0 };
  rows.push(r);
  return r;
}

/**
 * What a payoff takes from its row's sale. The debt ledger's payoff, credited to the row whose
 * payoff retired it, in the year it is PAID: up to that row's sale proceeds not yet used
 * (`unused`, run-level, keyed `milestoneId ?? null`). A payoff on a row with no sale, or
 * beyond its proceeds, stays ordinary spending. `unused` is `null` until a sale lands — a
 * sale-free run allocates nothing here.
 */
function creditSalePayoff(
  rows: SaleRowOfYear[],
  unused: Map<string | null, number> | null,
  milestoneId: string | null,
  amount: number,

  kind: "payoff" | "tax" = "payoff",
): void {
  if (unused == null || !(amount > 0)) return;
  const available = unused.get(milestoneId) ?? 0;
  const paid = Math.min(amount, available);
  if (!(paid > 0)) return;
  unused.set(milestoneId, available - paid);
  const row = saleRowOf(rows, milestoneId);
  row.paid += paid;
  row[kind] += paid;
}

export interface ProjectionSnapshot {
  totalAssets: number;
  totalLiabilities: number;
  investmentAssets: number;
  /**
   * CHECKING + SAVINGS + CASH (`CASH_TYPES`) — the money the household can spend today without
   * selling anything. Produced by `splitInvestablePools`; part of `totalAssets`, disjoint from
   * `investmentAssets`.
   *
   * Required, not optional. A producer that cannot say how much cash a household holds is a
   * producer that must be fixed, not a producer the engine should guess for.
   */
  cashAssets: number;

  currentAnnualSpending: number;

  currentAnnualIncome: number;
  /**
   * What the household is invested in.
   *
   * The shape is imported, not redeclared.
   */
  assetAllocation: AssetAllocation;
  /**
   * Where `assetAllocation` came from — a fact derived from the household's holdings, or a
   * stand-in.
   *
   * The YEAR loop never reads this, and must not — exactly like `assumedTaxPoolAccountCount`,
   * and for the same reason. It is provenance, not an input: the allocation above is the
   * engine's whole answer, and a number that changed the maths would make "we are assuming"
   * and "here is the result" the same lever.
   */
  assetAllocationBasis?: AssetAllocationBasis;

  /** Investment assets split by tax treatment. If not provided, all go to taxable. */
  taxableAssets?: number;
  taxDeferredAssets?: number;
  taxExemptAssets?: number;
  /**
   * WHO OWNS `taxDeferredAssets`, And in what kind of account. Produced by
   * `splitInvestablePools`. The year loop reads it to attribute a saving year's deferred share
   * to the members who can actually defer it, at the cap their account type allows.
   *
   * Absent (a hand-assembled snapshot) = the pool is treated as one JOINT employer plan, split
   * across the year's W-2 earners by wages — never as "nobody can defer".
   */
  taxDeferredHoldings?: readonly TaxDeferredHolding[];

  taxExemptHoldings?: readonly TaxExemptHolding[];
  /** The OPENING cost basis of `taxableAssets`, as a share of it. */
  taxableBasisRatio?: number;
  /**
   * Where `taxableBasisRatio` came from.
   *
   * The YEAR loop never reads this, and must not — exactly like `assetAllocationBasis` and
   * `assumedTaxPoolAccountCount`, and for the same reason. It is provenance, not an input.
   */
  taxableBasisSource?: TaxableBasisSource;

  assumedTaxPoolAccountCount?: number;
  /**
   * Installment debts to amortise. Omitted or empty → the pre-2026-08 behaviour where
   * `totalLiabilities` never moves (see the engine's servicing block for why that was wrong).
   */
  debts?: ProjectionDebt[];
  /**
   * The riding half of `totalLiabilities`, By ledger id — the revolving and unknown-terms
   * balances the ledger deliberately does not amortise (`investable-pools.ts` `ridingDebts`),
   * keyed `account:<id>`.
   *
   * Read by one thing: a `LIABILITY_PAYOFF` that names a riding liability (a HELOC, a mortgage
   * whose terms are not on file). It is already INSIDE `totalLiabilities` — this is that sum
   * taken apart, never added to it. A sale retires the named balance out of the static half;
   * without this map the engine could not know how much of the sum is that one loan. Absent →
   * a payoff of a riding liability retires nothing (an earlier version).
   */
  ridingDebtBalances?: Readonly<Record<string, number>>;
  // `debtServiceInSpending` Used to be an input here — debt service already inside
  // `currentAnnualSpending`, credited against the ledger's payments.
  /** What the household pays on its debt each month ABOVE the scheduled payments. */
  debtExtraMonthly?: number;
  /**
   * WHICH LOAN `debtExtraMonthly` REACHES FIRST.
   *
   * `AVALANCHE` — the highest monthly RATE first, which is what this ledger has always done
   * and what an absent value means. `SNOWBALL` — the smallest BALANCE first, ordered ONCE at
   * the plan's opening balances.
   *
   * The snowball order is fixed at YEAR one, not re-sorted every month. Re-sorting would make
   * the extra chase whichever loan happened to be smallest that month, hopping between two
   * loans and retiring neither — which is not the strategy a household means by "smallest
   * first". Avalanche is fixed for the same reason and always has been (rates do not move in
   * this model, so it never mattered until a second order existed).
   */
  debtOrder?: DebtOrderKey;

  /** Extra aimed at one named loan, keyed by the debt's `ProjectionDebt.label`. */
  debtExtraByLoan?: Readonly<Record<string, number>>;
}

/**
 * The tax basis the engine computes on — the resolver's whole answer, not a status and a state
 * lifted off it.
 */
export type ProjectionTaxConfig = TaxBasis;

export interface ProjectionInput {
  assumptions: ProjectionAssumptions;
  members: ProjectionMember[];
  milestones: ProjectionMilestone[];
  snapshot: ProjectionSnapshot;
  projectionYears: number; // how many years to project
  /** Tax configuration. If omitted, taxes are not computed (backward-compatible). */
  taxConfig?: ProjectionTaxConfig;
  /**
   * How this household holds its money over its life — the strategy, and the named mix it
   * points at.
   *
   * ABSENT ⇒ KEEP, and KEEP is the default.
   */
  allocationPlan?: AllocationPlan;
  /**
   * The household's dependents, as the filing step reads them. Only their date of birth: after
   * a divorce the household files head of household in a year a dependent on file is under 19
   * on 31 December (`filingStatusAfterDivorce`, through the tax engine's dependent-age rule).
   * Undated — does not qualify (over-claiming understates tax). Absent = none on file; with no
   * divorce row it is never read.
   */
  dependents?: readonly ProjectionDependent[];
  /**
   * THE PRE-65 Health line's shares. Today's observed health premium per adult, monthly. In a
   * step-down year each stopped adult under 65 has their share carried at 100% instead of at
   * the stepped-down factor. OMITTED when the household's spending shows no premium — the
   * untouched path, and no stored plan's input or Monte Carlo key moves.
   */
  preMedicareHealth?: { readonly shares: readonly PremiumShare[] };

  prerequisites?: ProjectionPrerequisites;
  /** The household's equity lots, by id. */
  equityLots?: Readonly<Record<string, EngineEquityLot>>;
}

/** One dependent on file, as the engine's filing step and the year's tax read one. */
export interface ProjectionDependent {
  /** UTC midnight of the date of birth; `null` = on file, undated (does not qualify). */
  readonly dateOfBirth: Date | null;
  /** The relationship on file. */
  readonly relationship: string | null;
}

// ── Output types ──

/** What kind of money an `IncomeBySourceEntry` IS. */
export type IncomeSourceKind = "earned" | "benefit" | "rmd" | "effect" | "windfall" | "sale" | "withholding_credit";

/** The `MilestoneType` whose row is never a gift (Part 12.1 (iii)). */
const HOME_SALE_MILESTONE_TYPE = "HOME_SALE";

/**
 * What a sale turns into cash: something on the balance sheet (`"asset"` — a home, a car) or
 * shares the household holds.
 */
export type SaleOf = "asset" | "shares";

export function isOwnedSale(saleOf: SaleOf, lotKind: string | null = null): boolean {
  if (saleOf === "asset") return true;
  return lotKind === "BOUGHT" || lotKind === "FOUNDER_STOCK";
}

/**
 * A row that sells a home or a car: it carries a NEGATIVE `ASSET_CHANGE` line in ANY year, or
 * it is a `HOME_SALE`. Every `ONE_OFF_INFLOW` on such a row is the sale's.
 */
export function isHomeOrCarSaleRow(ms: { readonly type: string; readonly costLines: readonly CostLine[] }): boolean {
  return ms.type === HOME_SALE_MILESTONE_TYPE || ms.costLines.some((l) => l.kind === "ASSET_CHANGE" && (l.amount ?? 0) < 0);
}

/**
 * The two sides of `saved`, From one place. Every reader that draws or sums the year's money
 * in and money out takes them here and subtracts nothing itself.
 *
 *   inflow  = Σ incomeBySource(kind ∉ {rmd, sale})
 *   outflow = Σ expensesByKind − paidFromSale
 *   saved   = inflow − outflow                       (to float rounding)
 *
 * A sale is not income, and what a sale paid at closing (the loan it retired) is not the
 * household's spending — so the two sides agree with `saved` in a sale year as in any other.
 * `expensesByKind` and `debtService` stay whole (the pools and the liabilities need them).
 */
export function savedSidesOf(y: {
  readonly incomeBySource: readonly { readonly kind: IncomeSourceKind; readonly amount: number }[];
  readonly expensesByKind: ExpensesByKind;
  readonly paidFromSale: number;
}): { readonly inflow: number; readonly outflow: number } {
  let inflow = 0;
  for (const e of y.incomeBySource) if (e.kind !== "rmd" && e.kind !== "sale") inflow += e.amount;
  const k = y.expensesByKind;
  return { inflow, outflow: k.living + k.goals + k.debtPayments + k.taxes - y.paidFromSale };
}

export interface IncomeBySourceEntry {
  label: string;
  memberId: string | null;
  amount: number;
  /** Set on a work change's folded raise: the row it came from. */
  milestoneId?: string;
  /** What kind of money this is — see `IncomeSourceKind`. Filter on this; never on `label`. */
  kind: IncomeSourceKind;

  monthIndex?: number;

  saleOf?: "shares";

  lotKind?: string | null;
}

/**
 * The year's outflow, in four disjoint slices — see `ProjectionYear.expensesByKind` for the
 * identity that binds them.
 */
export interface ExpensesByKind {
  readonly living: number;
  /** Goal/milestone ongoing expense effects plus the year's one-off costs. */
  readonly goals: number;
  /**
   * `ProjectionYear.debtService` in full — every scheduled and extra payment, and a sale's
   * payoff in its year.
   */
  readonly debtPayments: number;
  /** `ProjectionYear.totalTax`. */
  readonly taxes: number;
}

/**
 * The four pools, on one side of the zero rule — see `ProjectionYear.savedByDestination` and
 * `ProjectionYear.drawnByPool`.
 *
 * Every member is `≥ 0`: one pool is on exactly one side in a given year, and which side it is
 * on is the whole point of the lens.
 */
export interface SavedByPool {
  readonly cash: number;
  readonly taxable: number;
  readonly taxDeferred: number;
  readonly taxExempt: number;
}

export interface WithdrawalByPool {
  /**
   * Drawn FIRST. Already-taxed money: realises no gain, creates no income, needs no gross-up.
   * Part of `total`.
   */
  cash: number;
  taxable: number;
  taxDeferred: number;
  taxExempt: number;
  total: number;
}

export interface ProjectionIsoAmtYear {
  /** `TaxableIncome.isoBargainElement` admitted this year (`iso-exercise.ts`). */
  readonly bargainElement: number;
  /** The minimum tax credit that came into the year. */
  readonly creditAvailable: number;
  readonly creditUsed: number;
  readonly creditGenerated: number;
  /** Carried to the next year: available − used + generated. */
  readonly creditCarried: number;
}

export interface ProjectionCapitalLossYear {
  /** The carryforward that came into the year (§1212(b)), by character. */
  readonly carriedIn: CapitalLossCarry;
  /** The year's realised losses, §1244 included, by character. */
  readonly realisedShortTerm: number;
  readonly realisedLongTerm: number;
  /** The §1244 losses taken as ordinary this year (§1244(b)). */
  readonly section1244Ordinary: number;
  /** What offset ordinary income this year (§1211(b): at most $3,000, $1,500 separate). */
  readonly allowedAgainstOrdinary: number;
  /** Carried to the next year, by character. */
  readonly carriedOut: CapitalLossCarry;
  /**
   * The placeholder keys the year says (`LOSS_SAID`): the year's tax's own; `carriedForward`
   * when something carries out; `ordinaryLossBeyondIncomeNotComputed` when a §1244 ordinary
   * loss leaves AGI below 0.
   */
  readonly said: readonly LossSaid[];
}

export interface FederalReturnTax {
  /** Form 1040 line 24 — `TaxResult.federalTotalTax`. */
  readonly totalTax: number;
  /**
   * The Additional Medicare tax on WAGES (§3101(b)(2); Form 8959 Part I) inside it — the part
   * the employer withholds (ΔW). Part II, on SE income, stays in `totalTax` only: it is never
   * withheld.
   */
  readonly additionalMedicareTax: number;
  /**
   * What employers withhold this year on the household's pay lines (pay at the deal): the 22%
   * / 37% and the payroll withholding, computed ONCE in the year loop
   * (`payWithholdingOfYear`). Every pay line, whatever the answer — the moment applies the
   * answer; the engine's cash credit reads the same lines.
   */
  readonly withheldOnPay: PayWithholdingTotals;
}

const NO_FEDERAL_RETURN: FederalReturnTax = { totalTax: 0, additionalMedicareTax: 0, withheldOnPay: NO_PAY_WITHHOLDING };

export interface ProjectionYear {
  year: number;
  age: number | null; // age of primary member

  grossIncome: number;
  totalExpenses: number;
  netSavings: number;
  /** The year's whole outflow, taken apart. */
  expensesByKind: ExpensesByKind;
  /**
   * The milestone money this year costs ONCE — `Σ ms.oneTimeCost` for the milestones
   * triggering in this year, positive.
   *
   * PUBLISHED BECAUSE `expensesByKind`'S identity is written in it.
   */
  oneTimeCost: number;
  /**
   * What the household kept (+) Or un-saved (−) THIS YEAR.
   *
   * ``` saved = Σ incomeBySource(kind ≠ "rmd") − Σ expensesByKind ```
   */
  saved: number;
  /**
   * What the year's sales brought in, `≥ 0` — Σ of the year's `kind: "sale"` entries in
   * `incomeBySource`: every inflow on a row that sells a home or a car (`isHomeOrCarSaleRow`).
   * `0` in every year with no sale.
   */
  saleProceeds: number;
  /**
   * What a sale paid at closing, `≥ 0` — Σ over sale rows of the loan that row's OWN
   * `LIABILITY_PAYOFF` retired this year (in `debtService`), capped at the row's proceeds
   * received this year or earlier and not yet used. It is the sale's money, not the
   * household's spending: `savedSidesOf`'s outflow takes it off.
   *
   * PLUS the tax the sale itself causes — the year's tax less the same year's tax without the
   * gains on OWNED shares sold (bought / founder lots; the engine taxes no home or car sale,
   * so a home's is 0), split over the selling rows by their gains — under the same cap. A
   * planner reports a sale at its net proceeds: price − loan paid − the sale's tax.
   */
  paidFromSale: number;
  /**
   * What a sale turned into cash this YEAR — NOT SAVING: `fromSale = saleProceeds −
   * paidFromSale`. NEGATIVE in a year where only a row's payoff falls, its proceeds having
   * landed earlier. A payoff beyond the proceeds, the row's selling costs (`ONE_OFF_COST`) and
   * anything else stay SPENDING. `0` with no sale.
   *
   * The cash is not touched: the proceeds still land in cash and the pools through
   * `netSavings` and the allocator, and the house leaves through `assetChange` — net worth,
   * the pools and Monte Carlo are bit-identical. So the stock identities carry it: `Σ
   * savedByDestination − Σ drawnByPool − unfundedShortfall = saved + fromSale`; `saved =
   * netSavings − rmdAmount − fromSale`; I-1's `saved` term is `saved + fromSale`. Per row:
   * `GoalYearEffect.fromSale`.
   */
  fromSale: number;
  /**
   * Where the positive half of `saved` LANDED — the four pools, each `≥ 0`.
   *
   * The allocator's own split, exposed — plus one netting, for the RMD. In an ordinary saving
   * year these four numbers are literally what the contribution allocator did: `netSavings ×
   * (1 − investedShare)` into cash, and `netSavings × investedShare` across the three tax
   * pools in the proportions the household ALREADY holds them in. Nothing is scaled and
   * nothing is apportioned.
   *
   * A transfer between the household's own pools never adds above the line And never draws
   * below it. An un-spent RMD is such a transfer: it leaves tax-deferred and re-lands in cash
   * and taxable through `netSavings`. So the two sides are computed as the NET flow per pool.
   *
   * ```
   * net(p) = landed(p) − withdrawalByPool(p) − (p === "taxDeferred" ? rmdAmount : 0)
   * savedByDestination(p) = max(0, net(p));  drawnByPool(p) = max(0, −net(p))
   * ```
   *
   * — so a fully re-saved distribution cancels to zero across the two fields instead of
   * appearing as both a deposit and a withdrawal. Money is fungible: which dollar re-landed
   * cannot be known, but which POOL it left is a fact, and that is where the transfer is
   * charged. A landing and a withdrawal never co-occur in the same year (the allocator runs
   * only when `netSavings > 0`; the draw runs only when it is negative), so netting can never
   * hide a real gross flow behind another one.
   *
   * Not scaled to `saved`. The alternative — multiplying the allocator's four numbers by
   * `saved / netSavings` — sums to the same total and is a number the engine never computed,
   * and it would hide the one thing the RMD year has to show: that the tax-deferred pool went
   * DOWN in a year the household saved.
   */
  savedByDestination: SavedByPool;
  /**
   * What left savings to fund the YEAR — the four pools, each `≥ 0`, and the mirror of
   * `savedByDestination`. See that field for the netting rule and the identities.
   *
   * It is not `withdrawalByPool`. That field is the DEFICIT DRAW — what the withdrawal
   * sequence sold to cover a shortfall — and it is the right number for the Withdrawals
   * metric. This one also carries the part of the required minimum the household consumed
   * rather than re-saved, because a household that lives on its RMD has drawn down its
   * tax-deferred pool by exactly that much whether or not the draw ran through the deficit
   * block. `drawnByPool.taxDeferred ≥ withdrawalByPool.taxDeferred` always, and the gap is
   * never more than `rmdAmount`.
   */
  drawnByPool: SavedByPool;

  totalAssets: number;
  totalLiabilities: number;
  netWorth: number;
  investmentAssets: number;
  /**
   * End-of-year cash pool. Part of `totalAssets`, disjoint from `investmentAssets`; what
   * remains — `totalAssets − investmentAssets − cashAssets` — is the never-drawn
   * non-investable half (the house, the cars).
   */
  cashAssets: number;

  investmentGrowth: number;
  /**
   * The rate this year's growth actually used — the deterministic blend for this year's
   * allocation, or this Monte Carlo path's sampled return when one was supplied.
   */
  appliedReturn: number;
  /**
   * Debt service actually paid this year (interest + principal) — including, in a sale's year,
   * the balance that sale pays off: the loan is paid at closing, out of the row's own
   * proceeds.
   */
  debtService: number;
  /** Interest portion of `debtService` — the part that buys nothing. */
  debtInterest: number;
  /**
   * What is left on each amortising loan at the end of this YEAR.
   *
   * Exposed, not recomputed.
   */
  debtByLoan: DebtByLoan[];

  cumulativeInflation: number;
  // Granular breakdowns (25D.6.5a/b)
  incomeBySource: IncomeBySourceEntry[];
  withdrawalByPool: WithdrawalByPool;
  /**
   * The part of this year's cash need that NOTHING could fund — income was short and every
   * drawable pool was empty.
   */
  unfundedShortfall: number;
  // Tax-aware fields (populated when taxConfig is provided)
  afterTaxIncome: number;
  federalTax: number;
  stateTax: number;
  ficaTax: number;
  totalTax: number;
  /**
   * The year's federal return — FORM 1040 LINE 24. `federalTax` above is the income tax after
   * credits, before AMT; `ficaTax` folds Additional Medicare and NIIT into payroll.
   */
  federalReturn: FederalReturnTax;
  effectiveTotalRate: number;
  taxableAccountBalance: number;
  /**
   * The cost basis inside `taxableAccountBalance` at the end of the year.
   *
   * Reported separately from the pool on purpose.
   */
  taxableCostBasis: number;
  /**
   * Long-term capital gain RECOGNISED this year on the taxable draw — `draw × (1 −
   * basisRatio)`, pro-rata, never below zero.
   *
   * No loss is ever recognised, and that is a stated modelling position rather than an
   * oversight. A negative figure here would flow into `TaxableIncome.longTermCapitalGains`,
   * where `ordinaryTaxable = max(0, taxableIncome − ltcg)` would silently INCREASE ordinary
   * tax, and real loss relief is bounded (§1211(b): $3,000 a year against ordinary income, the
   * rest carried forward) in a way this engine does not model. Declining the deduction
   * over-taxes, which is the conservative direction this engine takes everywhere.
   */
  taxableCapitalGains: number;
  taxDeferredAccountBalance: number;
  taxExemptAccountBalance: number;
  rmdAmount: number;
  /**
   * The year's pre-tax retirement deduction — what came off income-tax wages because savings
   * landed in the tax-deferred pool (`TaxableIncome.electiveDeferrals`). `0` in every year
   * with no taxConfig, no surplus, no deferred pool or no W-2 wages. FICA is never reduced by
   * it.
   */
  electiveDeferral: number;
  /**
   * The NET-worth flow, exposed — six locals the year loop already computed and discarded,
   * published so a horizon summation can be a Sum of named engine quantities rather than a
   * remainder.
   */
  cashGrowth: number;
  /**
   * E-cash-tax — The cash pool's own interest's tax, paid by the cash pool. The year's tax
   * less the same income without `cashGrowth`, in a SAVING year: the savings split reads the
   * income before it, and the cash pool's landing carries it (so `drawnByPool.cash` may exceed
   * `withdrawalByPool.cash` by up to this — the pool paying its tax, not a draw). `0` in a
   * deficit year (cash is drawn first, so it pays there as part of the draw), without a tax
   * config, or without cash interest. Included in `totalTax`; the year loop never reads this
   * field.
   */
  cashInterestTax: number;
  /**
   * The non-investable half's inflation growth (the local of the same name, applied before
   * `assetChange`).
   */
  nonInvestableGrowth: number;
  /**
   * The year's `ASSET_CHANGE` lines, SIGNED, as APPLIED — a sale removes at most what the
   * non-investable half holds, so this can read smaller in magnitude than what the milestones
   * stated; `Σ goalEffects.assetChange` equals it in every year. `0` in a year with no landing
   * line.
   */
  assetChange: number;
  /**
   * What the ledger took on this YEAR (≥ 0 in practice) — Σ principal of any loan the ledger
   * ACTIVATES this year (its first serviced month — its `ProjectionDebt.startsAtMonthIndex`,
   * or the plan's first month for a loan dated before the plan starts), plus this year's
   * applied static-liability change (after the floor that keeps `ProjectionDebt`'s riding half
   * from going negative). Paired with `principalRepaid`: `totalLiabilities(y) −
   * totalLiabilities(y−1) = liabilitiesTaken − principalRepaid`, exact.
   */
  liabilitiesTaken: number;
  /**
   * `debtService − debtInterest` for the year — published so no consumer has to subtract the
   * two itself. See `liabilitiesTaken` for the identity it pairs with.
   */
  principalRepaid: number;
  /**
   * What a divorce moved out of the household this YEAR — the assets side: the `ASSET_SPLIT`
   * share of every pool (cash, taxable, tax-deferred, Roth, the non-investable half), as the
   * year opened. `0` in every year with no split. The asset identity carries it:
   * `totalAssets(y) − totalAssets(y−1) = saved + fromSale + unfundedShortfall +
   * investmentGrowth + nonInvestableGrowth + cashGrowth + assetChange − assetsSplitOut`.
   *
   * The pools are annual; The debts are monthly. A pro-rata share commutes with growth, so the
   * remaining household's balances are the same whether the share leaves in January or in June
   * — what differs is only the year's own flow (savings, draws, one-offs), which this engine
   * credits after the split. The debts are split in their month, exactly
   * (`liabilitiesSplitOut`).
   */
  assetsSplitOut: number;
  /**
   * The liabilities side of `assetsSplitOut`: the share of every debt's balance at the split
   * month (a ledger loan in its month, before that month's interest; the riding half as the
   * year opened). `0` with no split. The liabilities identity carries it: `totalLiabilities(y)
   * − totalLiabilities(y−1) = liabilitiesTaken − principalRepaid − liabilitiesSplitOut`.
   */
  liabilitiesSplitOut: number;

  netWorthSplitOut: number;
  /**
   * The AGI this year's tax was computed on. The tax engine's own `agi` from the year's final
   * tax call — read, never recomputed. `null` when the plan computes no tax.
   */
  adjustedGrossIncome: number | null;
  /**
   * The filing status this year's tax was computed on — the household's own, or, from a
   * divorce year, the year-keyed step (`filingStatusForYear`). `null` when the plan computes
   * no tax.
   */
  filingStatus: TaxBasisFilingStatus | null;

  isoAmt?: ProjectionIsoAmtYear;

  capitalLoss?: ProjectionCapitalLossYear;

  residency?: ResidencyOutcome;

  equitySourcing?: SourcedPayOutcome;

  buyerStock?: { readonly value: number; readonly basis: number };
  /**
   * The year's goal effects, one entry per milestone live this year — see `GoalYearEffect`.
   * Every empty year shares the same frozen array.
   */
  goalEffects: readonly GoalYearEffect[];
}

export interface ProjectionResult {
  /**
   * The year rows. Empty when `completeness.basis === "CANNOT_PROJECT"` —
   * there is no arithmetic to publish for a household whose income and spending
   * we do not know.
   */
  years: ProjectionYear[];
  summary: {
    retirementYear: number | null;
    retirementAge: number | null;
    netWorthAtRetirement: number | null;

    runwayYears: number | null;
    /** The first year the household could not fund itself, or `null`. */
    firstUnfundedYear: number | null;
    /** `null` when the projection could not be run — never a fabricated 0. */
    peakNetWorth: number | null;
    peakNetWorthYear: number | null;
    endingNetWorth: number | null;
  };
  /** What this household's own mix is EXPECTED to return, under each POSTURE. */
  returns: {
    /**
     * Today's mix priced under each posture, before inflation.
     *
     * `null` Means we could not assemble this household's mix at all — IT Is never a
     * fabricated set of zeros. Same doctrine as `summary.peakNetWorth` below, and for the same
     * reason: "your money grows at 0% under every posture" is a claim, and a household with no
     * projectable member has not made it.
     */
    byPosture: Record<ReturnPostureKey, number> | null;
    /**
     * Whose return table, and when — `SOURCED_RETURN_VINTAGE`, read from `return-posture.ts`
     * and never typed here.
     */
    vintage: string;
  };
  /** On what basis this result stands, and what the household has not told us. */
  completeness: ProjectionCompleteness;
}

/** Optional knobs that let ONE year loop serve both callers. */
export interface ProjectionRunOptions {
  /**
   * A per-year investment return sequence, one entry per projected year. When omitted the
   * engine uses the deterministic blend from the assumptions and the allocation, which is what
   * the single projected line has always been.
   *
   * At zero volatility a sampled sequence IS the blend, so a zero-volatility Monte Carlo must
   * reproduce the deterministic run field for field.
   */
  readonly annualReturns?: readonly number[];
  /** Year index 0. Defaults to the current calendar year. */
  readonly currentYear?: number;
}

// ── Engine ──

/**
 * How many passes the withdrawal gross-up may take before it gives up and lets the shortfall
 * be REPORTED.
 */
const GROSS_UP_MAX_PASSES = 12;

/** Stop when a further pass would move the draw by less than a cent. */
const GROSS_UP_TOLERANCE = 0.01;

/**
 * How many passes a saving year's pre-tax deferral fixed point may take, stopping at
 * `GROSS_UP_TOLERANCE` like the gross-up beside it. The map's slope is marginal rate ×
 * investedShare × deferred share, so each pass shrinks the error about sixfold: a $30K
 * deferral settles to the cent in about six passes, and the cap is twice that. Stopping early
 * under-deducts (it converges from below), which over-taxes by less than a cent — the
 * conservative direction.
 *
 * The solve starts from pass 1's Tax, and must.
 */
const DEFERRAL_MAX_PASSES = 12;

/**
 * Below this, a year's residual is iteration dust rather than a household shortfall, and is
 * reported as zero. See the withdrawal block for why it exists — `runwayYears` is a headline
 * claim and must not turn on a fraction of a cent. Fifty times `GROSS_UP_TOLERANCE`, and five
 * orders of magnitude below any gap a household would recognise.
 */
const UNFUNDED_DUST_FLOOR = 1;

/** What one year's deferral reads — built where it is asked. */
interface DeferralYear {
  readonly grossIncome: number;
  readonly cashNeed: number;
  readonly investedShare: number;
  readonly deferredShare: number;
  readonly holdings: readonly TaxDeferredHolding[] | undefined;
  readonly earners: readonly DeferralEarner[];
  readonly year: number;
  readonly inflationRate: number;
}

/** The earners a year's deferral may be attributed to, from the year's income. */
function deferralEarnersFor(
  members: readonly ProjectionMember[],
  i: number,
  earnerByMember: ReadonlyMap<string, EarnerIncome>,
  grossW2ByMember: ReadonlyMap<string, number>,
): DeferralEarner[] {
  const out: DeferralEarner[] = [];
  for (const m of members) {
    out.push({
      memberId: m.memberId,
      age: m.currentAge != null ? m.currentAge + i : null,
      w2Wages: Math.max(0, earnerByMember.get(m.memberId)?.w2Wages ?? 0),
      grossW2Wages: Math.max(0, grossW2ByMember.get(m.memberId) ?? 0),
    });
  }
  return out;
}

/** The deduction the savings left by a year's tax `t` would make. */
function deductionAt(d: DeferralYear, t: number): number {
  return allocateElectiveDeferral(
    Math.max(0, d.grossIncome - t - d.cashNeed) * d.investedShare * d.deferredShare,
    d.holdings,
    d.earners,
    d.year,
    d.inflationRate,
  ).deductible;
}

/**
 * A milestone the engine cannot see. The engine reads a milestone only through its cost lines
 * — the year effects, the loans, the folded raises all come off `costLines`, and a
 * `SOCIAL_SECURITY` row is dropped whole. A row with no line (a cash reserve, a payoff target)
 * or of that type leaves every projected figure — deterministic and on every Monte Carlo path
 * — exactly as it is, so a leave-one-out of it IS the plan as it stands and need not be run.
 */
export function milestoneCarriesNoMoney(ms: Pick<ProjectionMilestone, "type" | "costLines">): boolean {
  return ms.type === SOCIAL_SECURITY_MILESTONE_TYPE || ms.costLines.length === 0;
}

export function isFoldedWorkPayLine(ms: ProjectionMilestone, l: CostLine): boolean {
  return WORK_TYPES.has(ms.type) && l.kind === "MONTHLY_INCOME";
}

/**
 * A typed income line — a non-work `MONTHLY_INCOME` that states its `incomeType` (a pension, a
 * rent, a partner's pay). It is income of that type in the year's ONE tax pass, never the
 * untaxed `effect` path; see `typedIncomeOfRow`. A work row's pay line is never typed — it
 * folds into its source, which carries the type.
 */
export function isTypedIncomeLine(ms: Pick<ProjectionMilestone, "type">, l: CostLine): boolean {
  if (WORK_TYPES.has(ms.type)) return false;

  if (isOneOffPayLine(l)) return true;

  return l.kind === "MONTHLY_INCOME" && l.incomeType != null && !isOrphanedLotLine(l);
}

/** One typed income line's money in one year. */
export interface TypedIncomeAmount {
  readonly incomeType: string;
  /** The income — what the tax basis admits. */
  readonly amount: number;

  readonly cash: number;

  readonly earnerKey?: string;

  readonly pay?: TypedPayFacts;

  readonly equityLotId?: string;

  readonly sourcedAs?: { readonly equityLotId: string; readonly kind: SourcedPayKind };

  readonly tenderLineIndex?: number;
}

/** A one-off pay line, as the year's withholding credit reads it. */
export interface TypedPayFacts {
  readonly monthIndex: number;
  readonly cash: PayLineCash;
  /** Per employer per calendar year: the lot's issuer; else a key of the line's own. */
  readonly employerKey: string;
  readonly answer: FlatRateAnswer;
}

export function payEmployerKeyOf(
  line: CostLine,
  lot: EngineEquityLot | undefined,
  fallback: string,
): string {
  const issuer = issuerKeyOf(lot?.issuerName);
  if (issuer != null) return issuer;
  return line.equityLotId != null ? `lot:${line.equityLotId}` : `line:${fallback}`;
}

export function payWithholdingOfYear(
  rows: readonly (readonly TypedIncomeAmount[])[],
  year: number,
  wagesBeforeOf: (earnerKey: string) => number,
): { readonly delivered: readonly DeliveredPayCredit[]; readonly totals: PayWithholdingTotals } {
  const entries = rows.flat().filter((t) => t.pay != null && t.pay.cash !== "NONE");
  if (entries.length === 0) return { delivered: [], totals: NO_PAY_WITHHOLDING };
  const byLine = withholdingOnPayLines(
    entries.map((t, i) => ({
      id: String(i),
      employerKey: t.pay!.employerKey,
      earnerKey: t.earnerKey!,
      monthIndex: t.pay!.monthIndex,
      amount: t.amount,
    })),
    year,
    wagesBeforeOf,
  );
  const delivered: DeliveredPayCredit[] = [];
  for (const [i, t] of entries.entries()) {
    if (t.pay!.cash !== "DELIVERED") continue;
    const w = byLine.get(String(i))!;
    const all = creditedWithholding(w, t.pay!.answer);
    const payroll = w.payroll.socialSecurity + w.payroll.medicare + w.payroll.additionalMedicare;
    delivered.push({ entry: t, incomeTax: all - payroll, payroll, answer: t.pay!.answer });
  }
  return { delivered, totals: sumPayWithholding(byLine.values()) };
}

/** One delivered pay entry's withholding, before the unanswered cap. */
export interface DeliveredPayCredit {
  readonly entry: TypedIncomeAmount;
  /** The income tax its shares paid, by the answer. */
  readonly incomeTax: number;
  /** Employee FICA + the employer's 0.9% — taken whatever the answer. */
  readonly payroll: number;
  readonly answer: FlatRateAnswer;
}

/**
 * The credit, with the unanswered cap. Unanswered, the flat rate is ASSUMED — the cautious
 * reading above the band, where it shows the larger gap. Below the band it would take more
 * than the tax, and crediting that excess would move plan cash favourably on a guessed fact.
 * So the income tax credited for the unanswered delivered entries, together, is at most
 * `unansweredIncomeTax` — their Δ income tax, measured by the engine's own probe — shared pro
 * rata. *Yes* is the person's fact and is credited whole; payroll always is. Returns the
 * credit per entry (the object `typedIncomeOfRow` returned).
 */
export function deliveredPayCreditOf(
  delivered: readonly DeliveredPayCredit[],
  unansweredIncomeTax: number,
): Map<TypedIncomeAmount, number> {
  const asked = delivered.filter((d) => d.answer === "UNANSWERED").reduce((s, d) => s + d.incomeTax, 0);
  const share = asked > 0 ? Math.min(1, Math.max(0, unansweredIncomeTax) / asked) : 1;
  const out = new Map<TypedIncomeAmount, number>();
  for (const d of delivered) {
    out.set(d.entry, d.payroll + (d.answer === "UNANSWERED" ? d.incomeTax * share : d.incomeTax));
  }
  return out;
}

/**
 * What a row's typed income lines pay in `year`.
 *
 * The DOLLARS are the line's own, by the cost-line rule — months apportioned, priced from the
 * row's price year or at face value when `nominal` — and never multiplied by an INCOME_SHARE.
 * Each line is measured by `applyCostLinesForYear` itself with every OTHER line excluded, so
 * the row's base year and price year are the ones the rest of the row is read at: no second
 * statement of a window or of pricing.
 *
 * It stops at the EARLIEST of:
 *   · its own window (`runsForMonths`, by month);
 *   · for a type that stops at retirement, the first year its member is retired — the whole year
 *     pays nothing, as for a source (`earned-income.ts`, `stopsAtRetirement &&
 *     isRetired`) and a fold. A row with no member has no retirement: such a
 *     W-2 line must state a window;
 *   · its member's departure: it pays only the months the member is
 *     present, whatever its type.
 * Otherwise it runs to the horizon — a pension, a rent.
 *
 * `departsAt` is the member's departure month index (`memberDeparturesOf`), absent when they
 * never leave or the row names no member.
 */
export function typedIncomeOfRow(
  ms: ProjectionMilestone,
  anchorYear: number | null,
  year: number,
  pricing: LinePricing,
  splitsThisYear: Parameters<typeof applyCostLinesForYear>[6],
  memberRetired: boolean,
  departsAt: number | undefined,

  equityLots?: ProjectionInput["equityLots"],

  lotIndex?: LotStandingIndex,
): TypedIncomeAmount[] {
  const out: TypedIncomeAmount[] = [];
  if (anchorYear == null) return out;
  const baseYear = milestoneBaseYear(milestoneLineOrigin(ms), ms.costLines);
  for (const [lineIndex, line] of ms.costLines.entries()) {
    if (isTenderLine(line)) {
      if (baseYear == null) continue;
      const t = tenderOfLine(ms, line, anchorYear, baseYear, year, pricing, splitsThisYear, equityLots, lotIndex);
      if (t == null || !(t.split.payPart > 0)) continue;
      const key = `${ms.milestoneId ?? ms.name}#${line.id ?? lineIndex}`;
      out.push({
        incomeType: "W2_SALARY",
        amount: t.split.payPart,
        cash: 0,
        tenderLineIndex: lineIndex,
        earnerKey: t.found?.memberId ?? ms.memberId ?? `line:${key}`,
        pay: {
          monthIndex: t.monthIndex,
          cash: "PAID",
          employerKey: payEmployerKeyOf(line, t.found, key),
          answer: flatRateAnswerOf(line.withheldAtFlatRate),
        },

        ...(t.found != null && line.equityLotId != null
          ? { sourcedAs: { equityLotId: line.equityLotId, kind: "OTHER_PAY" as const } }
          : {}),
      });
      continue;
    }
    if (!isTypedIncomeLine(ms, line)) continue;

    if (electedLotOfPayLine(line, lotIndex) != null) continue;
    const incomeType = line.incomeType as string;

    if (isOneOffPayLine(line)) {
      if (baseYear == null) continue;
      const start = lineStartMonthIndex(line, baseYear, anchorYear);
      if (Math.floor(start / 12) !== year) continue;
      if (departsAt != null && start >= departsAt) continue;
      // NOMINAL: the pay is the dollars stated for its date, never inflated by the plan — its
      // basis is those dollars too. A 2028 vest of $400,000 is $400,000 of wages.
      const bare: CostLine = { ...line, equityLotId: null, namesLot: false, exitPayment: null, nominal: true };
      const lines = ms.costLines.map((l) => (l === line ? bare : l));
      const amount = applyCostLinesForYear(
        lines,
        milestoneLineOrigin(ms),
        anchorYear,
        year,
        (l) => l !== bare,
        pricing,
        splitsThisYear,
      ).oneTimeWindfall;
      if (amount === 0) continue;
      const cash = payLineCashOf(line)!;
      const lot = line.equityLotId != null ? equityLots?.[line.equityLotId] : undefined;
      out.push({
        incomeType,
        amount,
        cash: cash === "PAID" ? amount : 0,
        earnerKey: lot?.memberId ?? ms.memberId ?? `line:${ms.milestoneId ?? ms.name}#${line.id ?? lineIndex}`,
        pay: {
          monthIndex: start,
          cash,
          employerKey: payEmployerKeyOf(line, lot, `${ms.milestoneId ?? ms.name}#${line.id ?? lineIndex}`),
          answer: flatRateAnswerOf(line.withheldAtFlatRate),
        },

        ...(lot != null ? { equityLotId: line.equityLotId! } : {}),
      });
      continue;
    }
    if (ms.memberId != null && stopsAtRetirementFor(incomeType) && memberRetired) continue;

    let measured: CostLine = line;
    if (departsAt != null && baseYear != null) {
      const start = lineStartMonthIndex(line, baseYear, anchorYear);
      const end = line.runsForMonths == null ? departsAt : Math.min(departsAt, start + line.runsForMonths);
      measured = { ...line, runsForMonths: Math.max(0, end - start) };
    }
    const lines = measured === line ? ms.costLines : ms.costLines.map((l) => (l === line ? measured : l));
    const amount = applyCostLinesForYear(
      lines,
      milestoneLineOrigin(ms),
      anchorYear,
      year,
      (l) => l !== measured,
      pricing,
      splitsThisYear,
    ).ongoingIncome;
    if (amount !== 0) out.push({ incomeType, amount, cash: amount });
  }

  if (lotIndex != null && baseYear != null) {
    for (const [lineIndex, line] of ms.costLines.entries()) {
      if (line.equityLotId == null || !isExerciseCostLine(line)) continue;
      const lot = equityLots?.[line.equityLotId];
      const standing = lotIndex.standingOf.get(line.equityLotId);
      if (lot == null || lot.kind !== "NSO" || standing == null || standing.arm !== "WITH") continue;
      if (standing.early.status === "NOT_EARLY" || !standing.early.transfer.inPlanExercise) continue;
      const start = lineStartMonthIndex(line, baseYear, anchorYear);
      if (start !== standing.early.transfer.monthIndex || Math.floor(start / 12) !== year) continue;
      if (departsAt != null && start >= departsAt) continue;
      const spread = transferSpreadOf(lot) ?? 0;
      if (!(spread > 0)) continue;
      const key = `${ms.milestoneId ?? ms.name}#${line.id ?? lineIndex}`;
      out.push({
        incomeType: "W2_SALARY",
        amount: spread,
        cash: 0,
        earnerKey: lot.memberId ?? ms.memberId ?? `line:${key}`,
        pay: {
          monthIndex: start,
          cash: "DELIVERED",
          employerKey: payEmployerKeyOf(line, lot, key),
          answer: flatRateAnswerOf(line.withheldAtFlatRate),
        },
      });
    }
  }
  return out;
}

/** `exercisesOfRow`'s answer: the row's exercises and lot sales landing in the year. */
export interface RowLotEvents {
  readonly exercises: readonly IsoExerciseEvent[];
  readonly sales: readonly LotSaleEvent[];
}

const NO_LOT_EVENTS: RowLotEvents = { exercises: [], sales: [] };

/** What a row exercises — AND SELLS — IN `year`. */
export function exercisesOfRow(
  ms: Pick<ProjectionMilestone, "type" | "triggerYear" | "costLines">,
  anchorYear: number | null,
  year: number,
): RowLotEvents {
  if (anchorYear == null) return NO_LOT_EVENTS;
  let exercises: IsoExerciseEvent[] | null = null;
  let sales: LotSaleEvent[] | null = null;
  let baseYear: number | null | undefined;
  for (const line of ms.costLines) {
    if (line.equityLotId == null || !isLottedLine(line)) continue;
    const exercise = isExerciseCostLine(line);

    const part = exercise ? null : exchangePartOf(line, ms.costLines);
    const role = lotLineRole(line);
    if (part != null ? !part.first || part.column === "TAX_FREE" : !exercise && role !== "SALE" && role !== "TENDER") continue;
    baseYear ??= milestoneBaseYear(milestoneLineOrigin(ms), ms.costLines);
    if (baseYear == null) return NO_LOT_EVENTS;
    const monthIndex = lineStartMonthIndex(line, baseYear, anchorYear);
    if (Math.floor(monthIndex / 12) !== year) continue;
    if (exercise) (exercises ??= []).push({ lotId: line.equityLotId, monthIndex });
    else (sales ??= []).push({ lotId: line.equityLotId, monthIndex, sharesSold: part != null ? part.sharesSold : (line.sharesSold ?? null) });
  }
  return exercises == null && sales == null
    ? NO_LOT_EVENTS
    : { exercises: exercises ?? [], sales: sales ?? [] };
}

/** One lot's in-plan events, as `lotEventIndexOf` orders them. */
export interface LotEvents {
  /**
   * The lot's FIRST in-plan `EXERCISE_COST` line (by month, then row, then line); `null` =
   * none.
   */
  readonly exercise: IsoExerciseEvent | null;
  /**
   * Every in-plan line that sells the lot's shares (`SALE` today), by month, then row, then
   * line.
   */
  readonly sales: readonly LotSaleEvent[];

  readonly selling: readonly LotSellingEvent[];

  readonly payLines: readonly LotPayLine[];
}

export interface LotSellingEvent {
  readonly role: "SALE" | "INSTALLMENT" | "BUYER_STOCK" | "EXCHANGE_PART" | "TENDER";
  readonly line: CostLine;
  readonly monthIndex: number;
  /**
   * The line's `sharesSold`; `null` = the whole lot (a SALE) — an INSTALLMENT line sells none
   * of its own.
   */
  readonly sharesSold: number | null;

  readonly opensContract?: true;

  readonly notADisposition?: true;
}

/** `lotEventIndexOf`'s answer, keyed by lot id. */
export type LotEventIndex = ReadonlyMap<string, LotEvents>;

/** The index of a plan with no lotted line. */
export const NO_LOT_EVENT_INDEX: LotEventIndex = new Map();

export function lotEventIndexOf(
  milestones: readonly ProjectionMilestone[],
  members: Parameters<typeof anchorYearOf>[1],
  currentYear: number,
): LotEventIndex {
  const events: {
    lotId: string;
    monthIndex: number;
    row: number;
    line: number;
    exercise: boolean;
    sharesSold: number | null;
    kind: "EXERCISE" | "SALE" | "INSTALLMENT" | "PAY" | "EXCHANGE" | "EXCHANGE_PART" | "TENDER";
    cost: CostLine;

    taxFree?: boolean;
  }[] = [];
  milestones.forEach((ms, row) => {
    const anchorYear = anchorYearOf(ms, members, currentYear);
    if (anchorYear == null) return;
    let baseYear: number | null | undefined;
    ms.costLines.forEach((line, i) => {
      if (line.equityLotId == null || !isLottedLine(line)) return;
      const exercise = isExerciseCostLine(line);

      const role = lotLineRole(line);

      const part = exercise ? null : exchangePartOf(line, ms.costLines);
      const kind = exercise
        ? "EXERCISE"
        : part != null
          ? part.first
            ? "EXCHANGE"
            : "EXCHANGE_PART"
          : role === "SALE"
            ? "SALE"
            :
              role === "TENDER"
              ? "TENDER"
            : role === "INSTALLMENT"
              ? "INSTALLMENT"
              : role === "PAY_DELIVERED" && isOneOffPayLine(line)
                ? "PAY"
                : null;
      if (kind == null) return;
      baseYear ??= milestoneBaseYear(milestoneLineOrigin(ms), ms.costLines);
      if (baseYear == null) return;
      const monthIndex = lineStartMonthIndex(line, baseYear, anchorYear);
      events.push({
        lotId: line.equityLotId,
        monthIndex,
        row,
        line: i,
        exercise,
        sharesSold: part != null ? part.sharesSold : (line.sharesSold ?? null),
        kind,
        cost: line,
        ...(part != null && part.column === "TAX_FREE" ? { taxFree: true } : {}),
      });
    });
  });
  if (events.length === 0) return NO_LOT_EVENT_INDEX;
  events.sort((a, b) => a.monthIndex - b.monthIndex || a.row - b.row || a.line - b.line);

  const sellsInRow = new Set(events.filter((e) => e.kind === "SALE" || e.kind === "EXCHANGE" || e.kind === "EXCHANGE_PART").map((e) => `${e.row}:${e.lotId}`));
  const opened = new Set<string>();
  const out = new Map<string, { exercise: IsoExerciseEvent | null; sales: LotSaleEvent[]; selling: LotSellingEvent[]; payLines: LotPayLine[] }>();
  for (const e of events) {
    const entry = out.get(e.lotId) ?? { exercise: null, sales: [], selling: [], payLines: [] };
    if (e.exercise) entry.exercise ??= { lotId: e.lotId, monthIndex: e.monthIndex };
    else if (e.kind === "SALE") {
      entry.sales.push({ lotId: e.lotId, monthIndex: e.monthIndex, sharesSold: e.sharesSold });
      entry.selling.push({ role: "SALE", line: e.cost, monthIndex: e.monthIndex, sharesSold: e.sharesSold });
    } else if (e.kind === "INSTALLMENT") {
      const contract = `${e.row}:${e.lotId}`;
      const opens = !sellsInRow.has(contract) && !opened.has(contract);
      if (opens) opened.add(contract);
      entry.selling.push({ role: "INSTALLMENT", line: e.cost, monthIndex: e.monthIndex, sharesSold: null, ...(opens ? { opensContract: true as const } : {}) });
    } else if (e.kind === "EXCHANGE") {
      if (e.taxFree !== true) entry.sales.push({ lotId: e.lotId, monthIndex: e.monthIndex, sharesSold: e.sharesSold });
      entry.selling.push({
        role: "BUYER_STOCK",
        line: e.cost,
        monthIndex: e.monthIndex,
        sharesSold: e.sharesSold,
        ...(e.taxFree === true ? { notADisposition: true as const } : {}),
      });
    } else if (e.kind === "EXCHANGE_PART") {
      entry.selling.push({ role: "EXCHANGE_PART", line: e.cost, monthIndex: e.monthIndex, sharesSold: null });
    } else if (e.kind === "TENDER") {
      entry.sales.push({ lotId: e.lotId, monthIndex: e.monthIndex, sharesSold: e.sharesSold });
      entry.selling.push({ role: "TENDER", line: e.cost, monthIndex: e.monthIndex, sharesSold: e.sharesSold });
    } else entry.payLines.push({ monthIndex: e.monthIndex, amount: e.cost.amount ?? 0 });
    out.set(e.lotId, entry);
  }
  return out;
}

export interface LotStandingIndex {
  readonly soldBefore: ReadonlyMap<CostLine, number>;

  readonly laterSaleOf: ReadonlyMap<CostLine, number>;
  readonly salesOf: ReadonlyMap<string, readonly LotSaleOrdered[]>;
  readonly payLinesOf: ReadonlyMap<string, readonly LotPayLine[]>;
  readonly standingOf: ReadonlyMap<string, { readonly early: EarlyTransfer; readonly arm: ElectionArm }>;
  readonly isoVestPlans: ReadonlyMap<string, IsoVestPlan>;
}

export const NO_LOT_STANDING: LotStandingIndex = {
  soldBefore: new Map(),
  laterSaleOf: new Map(),
  salesOf: new Map(),
  payLinesOf: new Map(),
  standingOf: new Map(),
  isoVestPlans: new Map(),
};

export function lotStandingIndexOf(
  index: LotEventIndex,
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,
): LotStandingIndex {
  if (lots == null) return NO_LOT_STANDING;
  const soldBefore = new Map<CostLine, number>();
  const laterSaleOf = new Map<CostLine, number>();
  const salesOf = new Map<string, LotSaleOrdered[]>();
  const payLinesOf = new Map<string, LotPayLine[]>();
  const standingOf = new Map<string, { early: EarlyTransfer; arm: ElectionArm }>();
  const isoVestPlans = new Map<string, IsoVestPlan>();
  for (const [id, lot] of Object.entries(lots)) {
    const events = index.get(id);
    let sold = 0;
    const moving = (events?.selling ?? []).filter(
      (s) => s.role === "SALE" || s.role === "BUYER_STOCK" || s.role === "TENDER" || s.opensContract === true,
    );
    moving.forEach((s, k) => {
      if (k + 1 < moving.length) laterSaleOf.set(s.line, moving[k + 1]!.monthIndex);
    });
    for (const s of events?.selling ?? []) {
      soldBefore.set(s.line, sold);

      if (s.role === "INSTALLMENT" && s.opensContract === true) {
        const rest = Math.max(0, (lot.shares ?? 0) - sold);
        sold += rest;
        const list = salesOf.get(id) ?? [];
        list.push({ monthIndex: s.monthIndex, shares: rest });
        salesOf.set(id, list);
        continue;
      }

      if (s.role !== "SALE" && s.role !== "BUYER_STOCK" && s.role !== "TENDER") continue;
      const shares = Math.max(0, s.sharesSold ?? lot.shares ?? 0);
      sold += shares;
      if (s.notADisposition === true) continue;
      const list = salesOf.get(id) ?? [];
      list.push({ monthIndex: s.monthIndex, shares });
      salesOf.set(id, list);
    }
    if (events != null && events.payLines.length > 0) payLinesOf.set(id, [...events.payLines]);
    const early = earlyTransferOf(lot, events?.exercise?.monthIndex ?? null);

    const { arm } = electionArmOf(lot, projectedAnswer("ELECTION_83B", lot.election83b, answerPickOf(lot, "ELECTION_83B")) === "YES");
    standingOf.set(id, { early, arm });
    const plan = isoVestPlanOf(id, lot, early, arm);
    if (plan != null) isoVestPlans.set(id, plan);
  }
  return { soldBefore, laterSaleOf, salesOf, payLinesOf, standingOf, isoVestPlans };
}

function electedLotOfPayLine(line: CostLine, lotIndex: LotStandingIndex | undefined): string | null {
  if (lotIndex == null || line.equityLotId == null || !isOneOffPayLine(line) || lotLineRole(line) !== "PAY_DELIVERED") return null;
  const standing = lotIndex.standingOf.get(line.equityLotId);
  if (standing == null || standing.arm !== "WITH" || standing.early.status === "NOT_EARLY") return null;
  return line.equityLotId;
}

/** The month index (`year × 12 + month − 1`) of a `"Yyyy-mm-dd"` day. */
const monthIndexOfDay = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

/**
 * An ISO lot's sales, re-characterised by §421(b) / §422 — read by the year loop BEFORE the
 * year's characters are summed (so §1202 and the residences read the split gain), and by the
 * moment's sale facts, so the facts shown are the gains taxed. A sale of any other kind is
 * returned as it is (the same object; its disposition `null`).
 */
export function withIsoDispositions(
  gains: readonly SaleGain[],
  index: LotEventIndex,
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,
): { readonly gains: SaleGain[]; readonly dispositions: (IsoDisposition | null)[] } {
  const out: SaleGain[] = [];
  const dispositions: (IsoDisposition | null)[] = [];
  for (const g of gains) {
    const lot = g.lotId != null ? lots?.[g.lotId] : undefined;
    if (lot == null || lot.kind !== "ISO") {
      out.push(g);
      dispositions.push(null);
      continue;
    }
    const events = index.get(lot.id);
    const ex = events?.exercise != null && events.exercise.monthIndex <= monthIndexOfDay(g.soldOn) ? events.exercise : null;
    let figure: IsoExerciseFigure | null = null;
    if (ex != null) {
      const exYear = Math.floor(ex.monthIndex / 12);
      const salesThatYear = events!.sales.filter((s) => Math.floor(s.monthIndex / 12) === exYear);
      figure = isoBargainElementForYear([ex], salesThatYear, lots, exYear).exercises[0] ?? null;
    }

    const onFile = isoExerciseOnFile(lot, ex == null ? null : { monthIndex: ex.monthIndex, figure });

    const sale = { soldOn: g.soldOn, proceeds: g.tender?.amountRealised ?? g.proceeds, sharesSold: g.sharesSold ?? null };
    const d =
      g.vestedOn != null
        ? isoDispositionOfVestSlice(lot, onFile, sale, {
            vestedOn: g.vestedOn,
            amtAtVest: g.vestAmtTaken === true,
            ...(g.vestAmtFromExercise === true ? { amtAtExercise: true } : {}),
          })
        : isoDisposition(lot, onFile, sale);
    out.push({ ...g, basis: d.basis, gain: d.gain, acquiredOn: d.heldFrom !== undefined ? d.heldFrom : d.exercise.exercisedOn, longTerm: d.longTerm, longTermFrom: d.longTermFrom });
    dispositions.push(d);
  }
  return { gains: out, dispositions };
}

export interface SaleGain {
  readonly role: "SALE" | "TENDER" | "INSTALLMENT" | "BUYER_STOCK";

  readonly lineIndex: number;

  readonly tender?: TenderGainFacts;
  readonly lotId: string | null;
  readonly lotFound: boolean;
  readonly proceeds: number;
  readonly basis: number;
  readonly basisMissing: readonly LotBasisGap[];
  /** Proceeds − basis, floored at 0. */
  readonly gain: number;

  readonly notComputed?: "KEPT_VEST_BASIS";
  readonly soldOn: string;
  /**
   * The day the holding period runs from (a month-only answer on its LAST day); `null` =
   * unknown.
   */
  readonly acquiredOn: string | null;
  readonly longTerm: boolean;
  /** The first long-term day — `null` with no acquisition date. */
  readonly longTermFrom: string | null;
  /** The plan projects the §1202 exclusion (the person's own YES). */
  readonly projectsQualified: boolean;
  /** Where the sale stands on the §1202 tiers. */
  readonly standing: Section1202Standing;

  readonly election83bSaid?: readonly string[];

  readonly vestedOn?: string;

  readonly unvestedAtSale?: true;

  readonly laterSaleMonthIndex?: number;

  readonly vestAmtTaken?: boolean;

  readonly vestAmtFromExercise?: true;

  readonly section1202ProngBasis?: number;

  readonly installment?: InstallmentPaymentFacts;

  readonly residenceMonth?: number;

  readonly sharesSold?: number | null;

  readonly exchangeLoss?: number;
}

export interface InstallmentPaymentFacts {
  readonly kind: ContractPaymentKind;
  /** The first day of the month the payment is received. */
  readonly receivedOn: string;
  readonly saleMonthIndex: number;
  readonly receivedMonthIndex: number;
  /** The contract's selling price (an earn-out at its stated maximum). */
  readonly sellingPrice: number;
  /** The basis of every share the contract sells. */
  readonly contractBasis: number;
  readonly grossProfitRatio: number;
  /** The last stated payment year — where a reduction and its loss fall. */
  readonly resolutionYear: number;
  /** The basis this payment leaves unrecovered at resolution — the loss, ≥ 0. */
  readonly lossAtResolution: number;

  readonly contractShare?: number;
}

/** A lot with no facts — what a line naming a lot the input lacks is read as. */
const NO_FACTS_LOT = {
  id: "",
  kind: "UNKNOWN",
  shares: null,
  pricePaidPerShare: null,
  valueAtAcquisitionPerShare: null,
  costBasisTotal: null,
  acquiredOn: null,
  acquiredMonthOnly: false,
  qsbsAnswer: null,

  vestingStartsOn: null,
  vestingStartsMonthOnly: false,
  vestingMonths: null,
  cliffMonths: null,
  vestingEveryMonths: null,
} as const;

/** Whether a line is a SALE the engine reads. */
export function isSaleLine(l: CostLine): boolean {
  return !isOrphanedLotLine(l) && lotLineRole(l) === "SALE";
}

/** Whether a line is a TENDER the engine reads. */
export function isTenderLine(l: CostLine): boolean {
  return !isOrphanedLotLine(l) && lotLineRole(l) === "TENDER";
}

/** A TENDER's split, as `SaleGain.tender` carries it. */
export interface TenderGainFacts {
  readonly column: "YES" | "NO";
  /** The person's own answer, as stated on the line. */
  readonly stated: "YES" | "NO" | "NOT_SURE" | null;

  readonly usable409a: boolean;
  readonly payPart: number;
  readonly amountRealised: number;
}

export interface TenderOfLine {
  readonly proceeds: number;
  readonly monthIndex: number;
  /** The lot on file — `undefined` when the input lacks it (read as a lot with no facts). */
  readonly found: EngineEquityLot | undefined;
  /** The shares tendered, read through the ONE reader `lotSlicesSold`: Σ slice bases. */
  readonly basis: { readonly basis: number; readonly missing: readonly LotBasisGap[] };

  readonly slices: readonly LotSlice[];
  readonly facts: TenderGainFacts;
  readonly split: TenderSplit;
}

/** One tender line's split in `year` — `null` when the line pays nothing in the year. */
export function tenderOfLine(
  ms: Pick<ProjectionMilestone, "type" | "costLines" | "triggerYear">,
  line: CostLine,
  anchorYear: number,
  baseYear: number,
  year: number,
  pricing: LinePricing,
  splitsThisYear: Parameters<typeof applyCostLinesForYear>[6],
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,

  lotIndex?: LotStandingIndex,
): TenderOfLine | null {
  const proceeds = applyCostLinesForYear(
    ms.costLines,
    milestoneLineOrigin(ms),
    anchorYear,
    year,
    (l) => l !== line,
    pricing,
    splitsThisYear,
  ).oneTimeWindfall;
  if (!(proceeds > 0)) return null;
  const monthIndex = lineStartMonthIndex(line, baseYear, anchorYear);
  const found = line.equityLotId != null ? lots?.[line.equityLotId] : undefined;

  const standing = found != null ? lotIndex?.standingOf.get(found.id) : undefined;
  const slices = lotSlicesSold(found ?? NO_FACTS_LOT, {
    early: standing?.early ?? { status: "NOT_EARLY" },
    arm: standing?.arm ?? "WITHOUT",
    sharesSold: line.sharesSold ?? null,
    soldBefore: lotIndex?.soldBefore.get(line) ?? 0,
    soldOn: firstDayOf(monthIndex),
    payLines: (found != null ? lotIndex?.payLinesOf.get(found.id) : undefined) ?? [],
  });
  const basis = {
    basis: slices.reduce((sum, x) => sum + x.basis, 0),
    missing: [...new Set(slices.flatMap((x) => x.basisMissing))],
  };
  const at = {
    shares: line.sharesSold ?? found?.shares ?? null,
    fmv409aPerShare: found?.fmv409aPerShare ?? null,
    fmv409aOn: found?.fmv409aOn ?? null,
    monthIndex,
  };
  const usable409a = tender409aUsable(at);
  const stated = line.payPartAnswer ?? null;
  const column = projectedAnswer("PAY_PART", payPartStatedForProjection(stated, usable409a), answerPickOf(line, "PAY_PART"));
  const split = tenderSplit({ ...at, proceeds, basis: basis.basis, column });
  return {
    proceeds,
    monthIndex,
    found,
    basis,
    slices,
    facts: { column, stated, usable409a, payPart: split.payPart, amountRealised: split.amountRealised },
    split,
  };
}

/** A line that names a lot — every lot-line role's shape. */
function isLiveLottedLine(l: CostLine): boolean {
  return l.equityLotId != null && !isOrphanedLotLine(l);
}

/**
 * Every lotted line is nominal: a sale's amount is the deal's own price in the year it closes,
 * a pay line's the value at its vest, a strike the strike — never today's money grown by the
 * plan's inflation (the lot's basis does not grow either).
 */
export function withNominalLottedLines(milestones: readonly ProjectionMilestone[]): ProjectionMilestone[] {
  return milestones.map((ms) =>
    ms.costLines.some((l) => isLiveLottedLine(l) && l.nominal !== true)
      ? { ...ms, costLines: ms.costLines.map((l) => (isLiveLottedLine(l) && l.nominal !== true ? { ...l, nominal: true } : l)) }
      : ms,
  );
}

export function saleGainsOfRow(
  ms: Pick<ProjectionMilestone, "type" | "costLines" | "triggerYear" | "installmentStatedPriceByLot">,
  anchorYear: number | null,
  year: number,
  pricing: LinePricing,
  splitsThisYear: Parameters<typeof applyCostLinesForYear>[6],
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,
  filingStatus: TaxBasisFilingStatus | null,

  lotIndex?: LotStandingIndex,
): SaleGain[] {
  const out: SaleGain[] = [];
  if (anchorYear == null) return out;
  const baseYear = milestoneBaseYear(milestoneLineOrigin(ms), ms.costLines);
  if (baseYear == null) return out;

  const exchangedLots = new Set(exchangesOfLines(ms.costLines).map((g) => g.lotId));
  const contracts = installmentContractsOfRow(ms, baseYear, anchorYear).filter((c) => !exchangedLots.has(c.lotId));
  const inContract = new Set(contracts.flatMap((c) => c.lines.map((l) => l.index)));
  for (const [lineIndex, line] of ms.costLines.entries()) {
    const tender = isTenderLine(line);
    if ((!isSaleLine(line) && !tender) || inContract.has(lineIndex)) continue;

    if (isExchangeCashLine(line, ms.costLines)) continue;
    const proceeds = applyCostLinesForYear(
      ms.costLines,
      milestoneLineOrigin(ms),
      anchorYear,
      year,
      (l) => l !== line,
      pricing,
      splitsThisYear,
    ).oneTimeWindfall;

    const worthless = !(proceeds > 0) && isWorthlessSaleLine(line, baseYear, anchorYear, year);
    if (!(proceeds > 0) && !worthless) continue;
    const start = lineStartMonthIndex(line, baseYear, anchorYear);

    const soldOn = worthless ? worthlessOn(year) : `${String(Math.floor(start / 12)).padStart(4, "0")}-${String((start % 12) + 1).padStart(2, "0")}-01`;
    const found = line.equityLotId != null ? lots?.[line.equityLotId] : undefined;
    const lot = found ?? NO_FACTS_LOT;

    const t = tender ? tenderOfLine(ms, line, anchorYear, baseYear, year, pricing, splitsThisYear, lots, lotIndex) : null;
    const standing = found != null ? lotIndex?.standingOf.get(found.id) : undefined;
    const slices =
      t?.slices ??
      lotSlicesSold(lot, {
        early: standing?.early ?? { status: "NOT_EARLY" },
        arm: standing?.arm ?? "WITHOUT",
        sharesSold: line.sharesSold ?? null,
        soldBefore: lotIndex?.soldBefore.get(line) ?? 0,
        soldOn,
        payLines: (found != null ? lotIndex?.payLinesOf.get(found.id) : undefined) ?? [],
      });
    const soldShares = slices.reduce((s, x) => s + (x.shares ?? 0), 0);

    const slicedByVest = standing?.early.status === "EARLY" && (standing.arm === "WITHOUT" || lot.kind === "ISO");
    const laterSale = !tender && slicedByVest ? lotIndex?.laterSaleOf.get(line) : undefined;
    const shareOf = (amount: number, slice: { readonly shares: number | null }): number =>
      slices.length === 1 ? amount : soldShares > 0 ? (amount * (slice.shares ?? 0)) / soldShares : 0;
    for (const slice of slices) {
      const share = shareOf(proceeds, slice);

      const tenderSlice =
        t != null
          ? {
              ...t.facts,
              payPart: shareOf(t.facts.payPart, slice),
              amountRealised:
                !t.facts.usable409a && t.facts.column === "YES" && slices.length > 1 && t.basis.basis > 0
                  ? (t.facts.amountRealised * slice.basis) / t.basis.basis
                  : shareOf(t.facts.amountRealised, slice),
            }
          : null;
      const acquiredOn = slice.acquiredOn;
      out.push({
        role: tender ? "TENDER" : "SALE",
        lineIndex,
        ...(tenderSlice != null ? { tender: tenderSlice } : {}),
        lotId: line.equityLotId ?? null,
        lotFound: found != null,
        proceeds: share,
        basis: slice.basis,
        basisMissing: slice.basisMissing,

        gain: keptVestBasisUnknown(found, slice.basisMissing) ? 0 : Math.max(0, (tenderSlice?.amountRealised ?? share) - slice.basis),
        ...(keptVestBasisUnknown(found, slice.basisMissing) ? { notComputed: "KEPT_VEST_BASIS" as const } : {}),
        soldOn,
        acquiredOn,
        longTerm: isLongTerm(acquiredOn, soldOn),
        longTermFrom: acquiredOn == null ? null : longTermFrom(acquiredOn),
        projectsQualified: projectedAnswer("QSBS", lot.qsbsAnswer) === "YES",
        standing: section1202Standing(slice.standingFrom.acquiredOn, slice.standingFrom.monthOnly, soldOn, filingStatus),
        ...(slice.said.length > 0 ? { election83bSaid: slice.said } : {}),

        sharesSold: slice.shares,

        ...(slice.vestedOn != null
          ? {
              vestedOn: slice.vestedOn,
              ...(lotIndex?.isoVestPlans.has(lot.id) === true ? { vestAmtTaken: true } : {}),
              ...(lot.kind === "ISO" && standing?.arm === "WITH" ? { vestAmtFromExercise: true as const } : {}),
            }
          : {}),
        ...(slice.unvestedAtSale === true ? { unvestedAtSale: true as const } : {}),
        ...(laterSale != null ? { laterSaleMonthIndex: laterSale } : {}),
      });
    }
  }

  for (const c of contracts) {
    out.push(...installmentGainsOfContract(ms, c, anchorYear, year, pricing, splitsThisYear, lots, filingStatus, lotIndex));
  }
  return out;
}

const firstDayOf = (monthIndex: number): string =>
  `${String(Math.floor(monthIndex / 12)).padStart(4, "0")}-${String((monthIndex % 12) + 1).padStart(2, "0")}-01`;

function installmentGainsOfContract(
  ms: Pick<ProjectionMilestone, "type" | "costLines" | "triggerYear">,
  c: InstallmentContract,
  anchorYear: number,
  year: number,
  pricing: LinePricing,
  splitsThisYear: Parameters<typeof applyCostLinesForYear>[6],
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,
  filingStatus: TaxBasisFilingStatus | null,

  lotIndex?: LotStandingIndex,
): SaleGain[] {
  if (!c.lines.some((l) => Math.floor(l.monthIndex / 12) === year)) return [];
  const found = lots?.[c.lotId];
  const lot = found ?? NO_FACTS_LOT;
  const soldOn = firstDayOf(c.saleMonthIndex);

  const standing = found != null ? lotIndex?.standingOf.get(found.id) : undefined;

  const closing = c.lines.filter((l) => l.kind === "CLOSING");
  const opening = closing.length > 0 ? closing : [...c.lines].sort((a, b) => a.monthIndex - b.monthIndex).slice(0, 1);
  const starts = opening.map((l) => lotIndex?.soldBefore.get(ms.costLines[l.index]!)).filter((v): v is number => v != null);
  const soldBefore = starts.length > 0 ? Math.min(...starts) : 0;
  const sharesSold =
    closing.length === 0 && c.sharesSold == null && soldBefore > 0 && found?.shares != null
      ? Math.max(0, found.shares - soldBefore)
      : c.sharesSold;
  const facts = contractLotFacts(
    lot,
    sharesSold,
    standing == null
      ? undefined
      : {
          early: standing.early,
          arm: standing.arm,
          soldBefore,
          soldOn,
          payLines: (found != null ? lotIndex?.payLinesOf.get(found.id) : undefined) ?? [],
        },
  );
  const sched = installmentSchedule({
    basis: facts.basis,
    saleMonthIndex: c.saleMonthIndex,
    payments: c.lines.map((l) => ({ monthIndex: l.monthIndex, amount: l.amount })),
    ...(c.statedSellingPrice != null ? { sellingPrice: c.statedSellingPrice } : {}),
  });
  const longTerm = isLongTerm(facts.acquiredOn, soldOn);
  const contractStanding = section1202Standing(facts.slices[0]?.standingFrom.acquiredOn ?? null, facts.slices[0]?.standingFrom.monthOnly ?? false, soldOn, filingStatus);
  const projectsQualified = projectedAnswer("QSBS", lot.qsbsAnswer) === "YES";

  const pieces = facts.slices.length > 1 ? facts.slices : null;
  const pieceShares = pieces?.reduce((sum, x) => sum + (x.shares ?? 0), 0) ?? 0;
  const out: SaleGain[] = [];
  c.lines.forEach((l, k) => {
    if (Math.floor(l.monthIndex / 12) !== year) return;
    const line = ms.costLines[l.index]!;
    const pay = sched.payments[k]!;
    const proceeds = applyCostLinesForYear(
      ms.costLines,
      milestoneLineOrigin(ms),
      anchorYear,
      year,
      (x) => x !== line,
      pricing,
      splitsThisYear,
    ).oneTimeWindfall;
    const loss = Math.max(0, -pay.gain);
    if (!(proceeds > 0) && loss === 0) return;
    // The cash as measured against the line as stated (1 for a nominal line with no split).
    const scale = l.amount > 0 ? proceeds / l.amount : 1;
    const installment: InstallmentPaymentFacts = {
      kind: l.kind,
      receivedOn: firstDayOf(l.monthIndex),
      saleMonthIndex: c.saleMonthIndex,
      receivedMonthIndex: l.monthIndex,
      sellingPrice: sched.sellingPrice,
      contractBasis: sched.basis,
      grossProfitRatio: sched.ratio,
      resolutionYear: sched.resolutionYear!,
      lossAtResolution: loss,
    };
    if (pieces == null) {
      out.push({
        role: "INSTALLMENT",
        lineIndex: l.index,
        lotId: c.lotId,
        lotFound: found != null,
        proceeds,
        basis: Math.max(0, pay.basisRecovered * scale),
        basisMissing: facts.basisMissing,
        gain: Math.max(0, pay.gain * scale),
        soldOn,
        acquiredOn: facts.acquiredOn,
        longTerm,
        longTermFrom: facts.acquiredOn == null ? null : longTermFrom(facts.acquiredOn),
        projectsQualified,
        standing: contractStanding,
        section1202ProngBasis: pay.prongBasis * scale,
        installment,
      });
      return;
    }

    for (const sl of pieces) {
      const w = pieceShares > 0 ? (sl.shares ?? 0) / pieceShares : 0;
      const bw = facts.basis > 0 ? sl.basis / facts.basis : w;
      const pieceProceeds = proceeds * w;
      const pieceBasis = pay.basisRecovered * scale * bw;
      out.push({
        role: "INSTALLMENT",
        lineIndex: l.index,
        lotId: c.lotId,
        lotFound: found != null,
        proceeds: pieceProceeds,
        basis: Math.max(0, pieceBasis),
        basisMissing: sl.basisMissing,
        gain: keptVestBasisUnknown(found, sl.basisMissing) ? 0 : Math.max(0, pieceProceeds - pieceBasis),
        ...(keptVestBasisUnknown(found, sl.basisMissing) ? { notComputed: "KEPT_VEST_BASIS" as const } : {}),
        soldOn,
        acquiredOn: sl.acquiredOn,
        longTerm: isLongTerm(sl.acquiredOn, soldOn),
        longTermFrom: sl.acquiredOn == null ? null : longTermFrom(sl.acquiredOn),
        projectsQualified,
        standing: section1202Standing(sl.standingFrom.acquiredOn, sl.standingFrom.monthOnly, soldOn, filingStatus),
        section1202ProngBasis: pay.prongBasis * scale * bw,
        ...(sl.said.length > 0 ? { election83bSaid: sl.said } : {}),

        installment: { ...installment, lossAtResolution: loss * bw, contractShare: bw },
      });
    }
  });
  return out;
}

/** A year's sale gains, by tax character (`TaxableIncome`'s fields). */
export interface SaleGainCharacters {
  readonly shortTermCapitalGains: number;
  readonly longTermCapitalGains: number;
  readonly section1202Gain: number;
  readonly section1202ExcludedGain: number;
  /** The eligible gain taken into account THIS year (the carry's increment). */
  readonly section1202Taken: number;
  /**
   * Each sale's federally taxable gain (after its own §1202 exclusion) and that exclusion,
   * aligned with the gains.
   */
  readonly taxableBySale: readonly { readonly longTerm: number; readonly shortTerm: number; readonly excluded: number }[];
}

/**
 * The year's sales, by character — short term →
 * ordinary; long term → 0/15/20%; a projected-qualified long-term sale → the
 * year's ONE cap against the eligible gain the plan
 * already took into account in earlier years (`priorTaken`, decision 7's carry).
 */
export function saleGainCharacters(gains: readonly SaleGain[], priorTaken: number): SaleGainCharacters {
  let shortTerm = 0;
  let longTerm = 0;
  /** Each sale's FEDERALLY TAXABLE gain, by character — after its own §1202 exclusion. */
  const taxableBySale = gains.map((g) => ({ longTerm: g.longTerm ? g.gain : 0, shortTerm: g.longTerm ? 0 : g.gain, excluded: 0 }));
  const qualifiedIdx = gains
    .map((g, i) => (g.longTerm && g.projectsQualified && g.standing.computed && g.standing.pct > 0 ? i : -1))
    .filter((i) => i >= 0);
  gains.forEach((g, i) => {
    if (qualifiedIdx.includes(i)) return;
    if (g.longTerm) longTerm += g.gain;
    else shortTerm += g.gain;
  });
  let rate28 = 0;
  let excluded = 0;
  let taken = 0;
  splitSection1202(
    qualifiedIdx.map((i) => {
      const g = gains[i]!;

      return { gain: g.gain, basis: g.section1202ProngBasis ?? g.basis, pct: g.standing.pct, dollarCap: g.standing.dollarCap };
    }),
    priorTaken,
  ).forEach((sp, k) => {
    excluded += sp.excluded;
    rate28 += sp.section1202Gain;
    longTerm += sp.longTerm;
    taken += sp.takenIntoAccount;
    taxableBySale[qualifiedIdx[k]!] = { longTerm: sp.section1202Gain + sp.longTerm, shortTerm: 0, excluded: sp.excluded };
  });
  return {
    shortTermCapitalGains: shortTerm,
    longTermCapitalGains: longTerm,
    section1202Gain: rate28,
    section1202ExcludedGain: excluded,
    section1202Taken: taken,
    taxableBySale,
  };
}

/**
 * A worthless lot (§165(g)): a `SALE` line stated at $0 whose month lands in `year` — the deal
 * pays the shares nothing. What common holders receive under the preference stack is not ours:
 * the line states it, and the moment says so.
 */
export function isWorthlessSaleLine(line: CostLine, baseYear: number, anchorYear: number, year: number): boolean {
  return isSaleLine(line) && line.amount === 0 && Math.floor(lineStartMonthIndex(line, baseYear, anchorYear) / 12) === year;
}

/** §165(g)(1) — a worthless security is treated as sold on the LAST day of the year. */
export const worthlessOn = (year: number): string => `${String(year).padStart(4, "0")}-12-31`;

/** The year's realised losses by character, split by the plan's §1244 reading. Each ≥ 0. */
export interface YearSaleLosses {
  readonly shortTerm: number;
  readonly longTerm: number;
  /** On lots the plan reads as §1244 stock (the person's own YES; decision 5). */
  readonly section1244ShortTerm: number;
  readonly section1244LongTerm: number;
}

/** A year with no loss. */
export const NO_YEAR_SALE_LOSSES: YearSaleLosses = Object.freeze({
  shortTerm: 0,
  longTerm: 0,
  section1244ShortTerm: 0,
  section1244LongTerm: 0,
});

export function saleLossOf(g: SaleGain): number {
  const inst = g.installment;
  if (inst != null) {
    return Math.max(0, inst.lossAtResolution - Math.max(0, inst.contractBasis - inst.sellingPrice) * (inst.contractShare ?? 1));
  }
  if (g.role === "BUYER_STOCK") return g.exchangeLoss ?? 0;
  return Math.max(0, g.basis - (g.tender?.amountRealised ?? g.proceeds));
}

/**
 * The loss the plan does not count — said `sale.said.loss_not_counted`. Only an installment
 * contract priced below its basis, on its closing payment (the sale month).
 */
export function saleLossNotCountedOf(g: SaleGain): number {
  const inst = g.installment;
  if (inst == null || inst.receivedMonthIndex !== inst.saleMonthIndex) return 0;
  return Math.max(0, inst.contractBasis - inst.sellingPrice) * (inst.contractShare ?? 1);
}

/**
 * The year's sales' losses, by character and by §1244 — each gain's `saleLossOf`, short or
 * long term as the gain is; a lot the plan reads as §1244 stock
 * (`projectedAnswer("SECTION_1244", …)`: the person's own YES) puts its loss in the §1244
 * pool, which Step 2 splits (`capital-loss.ts`).
 */
export function saleLossesOf(
  gains: readonly SaleGain[],
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,
): YearSaleLosses {
  let shortTerm = 0;
  let longTerm = 0;
  let section1244ShortTerm = 0;
  let section1244LongTerm = 0;
  for (const g of gains) {
    const loss = saleLossOf(g);
    if (!(loss > 0)) continue;
    const lot = g.lotId != null ? lots?.[g.lotId] : undefined;
    const section1244 = lot != null && projectedAnswer("SECTION_1244", lot.section1244Answer) === "YES";
    if (section1244) {
      if (g.longTerm) section1244LongTerm += loss;
      else section1244ShortTerm += loss;
    } else if (g.longTerm) longTerm += loss;
    else shortTerm += loss;
  }
  return shortTerm === 0 && longTerm === 0 && section1244ShortTerm === 0 && section1244LongTerm === 0
    ? NO_YEAR_SALE_LOSSES
    : { shortTerm, longTerm, section1244ShortTerm, section1244LongTerm };
}

/** Adds the year's losses to `taxIncome` — each field only when nonzero. */
function admitSaleLosses(taxIncome: TaxableIncome, l: YearSaleLosses): void {
  if (l.shortTerm > 0) taxIncome.shortTermCapitalLoss = (taxIncome.shortTermCapitalLoss ?? 0) + l.shortTerm;
  if (l.longTerm > 0) taxIncome.longTermCapitalLoss = (taxIncome.longTermCapitalLoss ?? 0) + l.longTerm;
  if (l.section1244ShortTerm > 0 || l.section1244LongTerm > 0) {
    const prior = taxIncome.section1244Loss;
    taxIncome.section1244Loss = {
      shortTerm: (prior?.shortTerm ?? 0) + l.section1244ShortTerm,
      longTerm: (prior?.longTerm ?? 0) + l.section1244LongTerm,
    };
  }
}

/**
 * The year's sales, dated for its residences — each sale at its sale month and its own
 * FEDERALLY TAXABLE gain, after its §1202 exclusion. A state that adds the exclusion back
 * takes it through Step 7's add-back, never through the dated amount: dating a sale's whole
 * gain let an excluded sale out-weigh a taxable one (Illinois 31,680 against 56,430). The
 * exclusion rides beside it (`section1202Excluded`) only so Step 7 dates its add-back to the
 * sale's month — the residence that month — and a March sale's add-back stays California's.
 */
export function datedSaleGains(
  gains: readonly SaleGain[],
  taxableBySale: SaleGainCharacters["taxableBySale"],
): DatedGain[] {
  return gains.map((g, i) => ({
    month: g.residenceMonth ?? Number(g.soldOn.slice(5, 7)),
    longTerm: taxableBySale[i]!.longTerm,
    shortTerm: taxableBySale[i]!.shortTerm,
    ...(taxableBySale[i]!.excluded > 0 ? { section1202Excluded: taxableBySale[i]!.excluded } : {}),
  }));
}

/** One exchange landing in a year: its boot's gain, its outcome, the shares that land. */
export interface ExchangeOfYear {
  readonly gain: SaleGain;

  readonly slices: readonly { readonly gain: SaleGain; readonly outcome: ExchangeOutcome; readonly stockValue: number }[];
  readonly outcome: ExchangeOutcome;
  /** The person's answer on the stock line(s) — `null` when none or when they disagree. */
  readonly stated: "YES" | "NO" | "NOT_SURE" | null;
  readonly cash: number;
  /** The buyer's shares at the deal's value — into the TAXABLE pool at `outcome.newBasis`. */
  readonly stockValue: number;
  /** The shares exchanged. */
  readonly sharesExchanged: number | null;
}

export function exchangeGainsOfRow(
  ms: Pick<ProjectionMilestone, "type" | "costLines" | "triggerYear">,
  anchorYear: number | null,
  year: number,
  pricing: LinePricing,
  splitsThisYear: Parameters<typeof applyCostLinesForYear>[6],
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,
  filingStatus: TaxBasisFilingStatus | null,

  lotIndex?: LotStandingIndex,
): ExchangeOfYear[] {
  if (anchorYear == null) return [];
  const groups = exchangesOfLines(ms.costLines);
  if (groups.length === 0) return [];
  const baseYear = milestoneBaseYear(milestoneLineOrigin(ms), ms.costLines);
  if (baseYear == null) return [];
  const out: ExchangeOfYear[] = [];
  for (const g of groups) {
    const start = lineStartMonthIndex(g.stockLines[0]!, baseYear, anchorYear);
    if (Math.floor(start / 12) !== year) continue;
    const cash = applyCostLinesForYear(
      ms.costLines,
      milestoneLineOrigin(ms),
      anchorYear,
      year,
      (l) => !g.cashLines.includes(l),
      pricing,
      splitsThisYear,
    ).oneTimeWindfall;
    // The stock lines read as cash ONLY to be measured — never landed as cash.
    const asCash = new Map<CostLine, CostLine>(g.stockLines.map((l) => [l, { ...l, exitPayment: "CLOSING_CASH" }]));
    const measured = ms.costLines.map((l) => asCash.get(l) ?? l);
    const measuredStock = new Set<CostLine>(asCash.values());
    const stockValue = applyCostLinesForYear(
      measured,
      milestoneLineOrigin(ms),
      anchorYear,
      year,
      (l) => !measuredStock.has(l),
      pricing,
      splitsThisYear,
    ).oneTimeWindfall;
    if (!(cash > 0) && !(stockValue > 0)) continue;

    const soldOn = `${String(Math.floor(start / 12)).padStart(4, "0")}-${String((start % 12) + 1).padStart(2, "0")}-01`;
    const found = lots?.[g.lotId];
    const lot = found ?? NO_FACTS_LOT;
    const shares = exchangeSharesOf(g);
    const answers = g.stockLines.map((l) => l.reorgAnswer ?? null);
    const column = projectedReorgColumn(answers);

    const standing = found != null ? lotIndex?.standingOf.get(found.id) : undefined;
    const slices = lotSlicesSold(lot, {
      early: standing?.early ?? { status: "NOT_EARLY" },
      arm: standing?.arm ?? "WITHOUT",
      sharesSold: shares,
      soldBefore: lotIndex?.soldBefore.get(g.stockLines[0]!) ?? 0,
      soldOn,
      payLines: (found != null ? lotIndex?.payLinesOf.get(found.id) : undefined) ?? [],
    });
    const slicedShares = slices.reduce((s, x) => s + (x.shares ?? 0), 0);
    const parts = slices.map((slice) => {
      const f = slices.length === 1 ? 1 : slicedShares > 0 ? (slice.shares ?? 0) / slicedShares : 0;
      const sliceCash = cash * f;
      const outcome = exchangeOutcome({ basis: slice.basis, cash: sliceCash, stockValue: stockValue * f }, column);
      const gain: SaleGain = {
        role: "BUYER_STOCK",
        lineIndex: ms.costLines.indexOf(g.stockLines[0]!),
        lotId: g.lotId,
        lotFound: found != null,
        proceeds: sliceCash,
        basis: slice.basis,
        basisMissing: slice.basisMissing,
        gain: keptVestBasisUnknown(found, slice.basisMissing) ? 0 : outcome.recognised,
        ...(keptVestBasisUnknown(found, slice.basisMissing) ? { notComputed: "KEPT_VEST_BASIS" as const } : {}),
        soldOn,
        acquiredOn: slice.acquiredOn,
        longTerm: isLongTerm(slice.acquiredOn, soldOn),
        longTermFrom: slice.acquiredOn == null ? null : longTermFrom(slice.acquiredOn),
        projectsQualified: projectedAnswer("QSBS", lot.qsbsAnswer) === "YES",
        standing: section1202Standing(slice.standingFrom.acquiredOn, slice.standingFrom.monthOnly, soldOn, filingStatus),
        ...(slice.said.length > 0 ? { election83bSaid: slice.said } : {}),
        sharesSold: slice.shares,
        ...(slice.vestedOn != null
          ? {
              vestedOn: slice.vestedOn,
              ...(lotIndex?.isoVestPlans.has(lot.id) === true ? { vestAmtTaken: true } : {}),
              ...(lot.kind === "ISO" && standing?.arm === "WITH" ? { vestAmtFromExercise: true as const } : {}),
            }
          : {}),

        ...(outcome.lossNotCounted > 0 ? { exchangeLoss: outcome.lossNotCounted } : {}),
      };
      return { gain, outcome, stockValue: stockValue * f };
    });
    const outcome = parts.length === 1 ? parts[0]!.outcome : sumExchangeOutcomes(column, parts.map((p) => p.outcome));
    out.push({
      gain: parts.length === 1 ? parts[0]!.gain : exchangeSummaryGain(parts.map((p) => p.gain), outcome.recognised),
      slices: parts.map((p) => ({ gain: p.gain, outcome: p.outcome, stockValue: p.stockValue })),
      outcome,
      stated: statedReorgAnswer(answers),
      cash,
      stockValue,
      sharesExchanged: shares,
    });
  }
  return out;
}

function sumExchangeOutcomes(column: ExchangeOutcome["column"], outcomes: readonly ExchangeOutcome[]): ExchangeOutcome {
  const sum = (k: "realised" | "recognised" | "deferred" | "newBasis" | "lossNotCounted") => outcomes.reduce((s, o) => s + o[k], 0);
  return {
    column,
    realised: sum("realised"),
    recognised: sum("recognised"),
    deferred: sum("deferred"),
    newBasis: sum("newBasis"),
    lossNotCounted: sum("lossNotCounted"),
  };
}

function exchangeSummaryGain(gains: readonly SaleGain[], recognised: number): SaleGain {
  const first = gains[0]!;
  const allLong = gains.every((g) => g.longTerm);
  const froms = gains.map((g) => g.longTermFrom);
  return {
    ...first,
    proceeds: gains.reduce((s, g) => s + g.proceeds, 0),
    basis: gains.reduce((s, g) => s + g.basis, 0),
    basisMissing: [...new Set(gains.flatMap((g) => g.basisMissing))],
    gain: recognised,
    longTerm: allLong,
    longTermFrom: froms.some((d) => d == null) ? null : froms.reduce((a, b) => (a! > b! ? a : b)),
    sharesSold: gains.reduce<number | null>((s, g) => (s == null || g.sharesSold == null ? null : s + g.sharesSold), 0),
    ...(gains.some((g) => g.election83bSaid != null)
      ? { election83bSaid: [...new Set(gains.flatMap((g) => g.election83bSaid ?? []))] }
      : {}),
  };
}

export interface ExchangeTaxed {
  /** The slices' gains admitted to the year's ONE pass. */
  readonly gains: readonly SaleGain[];

  readonly dispositions: readonly (IsoDisposition | null)[];
  /**
   * `TaxableIncome.amtDispositionAdjustment` from the TAX-FREE boot on an ISO lot's AMT basis,
   * ≤ 0.
   */
  readonly amtDispositionAdjustment: number;
  /**
   * A tax-free ISO slice whose AMT basis the plan cannot read (a vest slice whose AMT the plan
   * took at the vest).
   */
  readonly amtBasisNotComputed: boolean;
}

export function exchangeTaxedGains(
  exchanges: readonly ExchangeOfYear[],
  index: LotEventIndex,
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,
): ExchangeTaxed[] {
  return exchanges.map((e) => {
    const lot = e.gain.lotId != null ? lots?.[e.gain.lotId] : undefined;
    const plain: ExchangeTaxed = {
      gains: e.slices.map((s) => s.gain),
      dispositions: e.slices.map(() => null),
      amtDispositionAdjustment: 0,
      amtBasisNotComputed: false,
    };
    if (lot == null || lot.kind !== "ISO") return plain;
    // The slice as a sale of its shares for its cash AND its buyer's shares.
    const asSales = e.slices.map((s) => ({ ...s.gain, proceeds: s.gain.proceeds + s.stockValue }));
    if (e.outcome.column === "TAXABLE") {
      const split = withIsoDispositions(asSales, index, lots);
      return { ...plain, gains: split.gains, dispositions: split.dispositions };
    }
    let adjustment = 0;
    let notComputed = false;
    const strike = lot.pricePaidPerShare != null && Number.isFinite(lot.pricePaidPerShare) ? Math.max(0, lot.pricePaidPerShare) : 0;
    for (const [k, s] of e.slices.entries()) {
      if (s.gain.vestedOn != null && s.gain.vestAmtFromExercise !== true) {
        if (s.gain.vestAmtTaken === true) notComputed = true;
        continue;
      }
      const ex = withIsoDispositions([asSales[k]!], index, lots).dispositions[0]?.exercise;
      const value = ex?.valuePerShare;
      const shares = s.gain.sharesSold ?? lot.shares;
      const exerciseYear = ex?.exercisedOn == null ? null : Number(ex.exercisedOn.slice(0, 4));
      if (value == null || !Number.isFinite(value) || shares == null || exerciseYear == null) continue;
      if (exerciseYear > Number(s.gain.soldOn.slice(0, 4))) continue;
      const amtBasis = s.gain.basis + Math.max(0, value - strike) * Math.max(0, shares);
      const cash = s.gain.proceeds;
      const amtRecognised = Math.max(0, Math.min(cash, cash + s.stockValue - amtBasis));
      adjustment += amtRecognised - s.outcome.recognised;
    }
    return { ...plain, amtDispositionAdjustment: adjustment || 0, amtBasisNotComputed: notComputed };
  });
}

/**
 * The raises each member's sources carry — built from the milestones' own lines, per owner.
 * Exported so a caller that asks `earnedIncomeForYear` the engine's question hands it the
 * engine's own folds rather than rebuilding them.
 */
export function foldedRaisesByMember(
  milestones: readonly ProjectionMilestone[],
  members: Parameters<typeof anchorYearOf>[1],
  currentYear: number,
): Map<string, FoldedRaise[]> {
  const foldsByMember = new Map<string, FoldedRaise[]>();
  for (const ms of milestones) {
    const owner = ms.memberId ?? null;
    if (owner == null || !WORK_TYPES.has(ms.type)) continue;
    const anchorYear = anchorYearOf(ms, members, currentYear);
    const baseYear = milestoneBaseYear(milestoneLineOrigin(ms), ms.costLines);
    if (anchorYear == null || baseYear == null) continue;
    for (const l of ms.costLines) {
      if (!isFoldedWorkPayLine(ms, l) || l.incomeSourceId == null || l.amount == null) continue;
      const list = foldsByMember.get(owner) ?? [];
      list.push({
        incomeSourceId: l.incomeSourceId,
        label: ms.name,
        ...(ms.milestoneId != null ? { milestoneId: ms.milestoneId } : {}),
        monthlyAmount: l.amount,
        startMonthIndex: lineStartMonthIndex(l, baseYear, anchorYear),
        runsForMonths: l.runsForMonths,
      });
      foldsByMember.set(owner, list);
    }
  }
  return foldsByMember;
}

/** The filing statuses that mean a marriage on the record (20 CFR 404.330 needs one). */
const MARRIED_FILING_STATUSES: ReadonlySet<string> = new Set(["MARRIED_FILING_JOINTLY", "MARRIED_FILING_SEPARATELY"]);

/**
 * Whose record a spousal excess is paid on, this YEAR — or `null`. Exactly two adults, the
 * household filing as married THIS year, and the other adult with an age on file. The member's
 * own record is not checked here: the producer refuses an excess on a blank statement or a
 * claim already running at the plan's start (`spousalStartAge`).
 *
 * The divorce gate is the YEAR-keyed filing step, and only it. A departure comes only from a
 * DIVORCE row, and `filingStatusForYear` files the household single from that row's YEAR — so
 * `married` is already false in every year the other adult is absent or leaving.
 */
function spousalSpouseFor(
  member: ProjectionMember,
  members: readonly ProjectionMember[],
  married: boolean,
): SocialSecurityRecord | null {
  if (!married || members.length !== 2) return null;
  const other = members.find((m) => m.memberId !== member.memberId);
  if (other == null || other.currentAge == null) return null;
  return { statementMonthly: other.ssBenefitMonthly, claimingAge: other.ssClaimingAge, ageNow: other.currentAge };
}

/**
 * The plan's moves between states — every counted `RELOCATION` row that names a `toStateCode`,
 * placed at its EARLIEST line's month (the `memberDeparturesOf` precedent: the moving moment
 * writes every line at the move's month). A row of any other type is never read; a lineless
 * row places no move.
 */
export function stateMovesOf(
  milestones: readonly ProjectionMilestone[],
  members: Parameters<typeof anchorYearOf>[1],
  currentYear: number,
): StateMove[] {
  const out: StateMove[] = [];
  for (const ms of milestones) {
    if (ms.type !== MOVE_MILESTONE_TYPE || ms.toStateCode == null || ms.costLines.length === 0) continue;
    const anchorYear = anchorYearOf(ms, members, currentYear);
    const baseYear = milestoneBaseYear(milestoneLineOrigin(ms), ms.costLines);
    if (anchorYear == null || baseYear == null) continue;
    const monthIndex = Math.min(...ms.costLines.map((l) => lineStartMonthIndex(l, baseYear, anchorYear)));
    out.push({ monthIndex, toStateCode: ms.toStateCode });
  }
  return out;
}

const STAGE_FACTOR_MEMO = new WeakMap<readonly CostLine[], Map<number, Map<number, number>>>();

/** A run's stage factors — the readout's memo, fetched ONCE per run (not per year). */
interface StageFactors {
  readonly sliderPct: number;
  readonly stages: { readonly lines: readonly CostLine[]; readonly anchorYear: number | null } | null;
  /**
   * The readout's answers by year key; `null` with no stage row (the resolver is then a few
   * comparisons).
   */
  readonly byKey: Map<number, number> | null;
}

function stageFactorsOf(
  sliderPct: number,
  stages: { readonly lines: readonly CostLine[]; readonly anchorYear: number | null } | null,
): StageFactors {
  if (stages == null) return { sliderPct, stages, byKey: null };
  let bySlider = STAGE_FACTOR_MEMO.get(stages.lines);
  if (bySlider == null) {
    bySlider = new Map();
    STAGE_FACTOR_MEMO.set(stages.lines, bySlider);
  }
  let byKey = bySlider.get(sliderPct);
  if (byKey == null) {
    byKey = new Map();
    bySlider.set(sliderPct, byKey);
  }
  return { sliderPct, stages, byKey };
}

function stageFactorOfYear(f: StageFactors, year: number, allRetired: boolean, allRetiredAtStart: boolean): number {
  const { sliderPct, stages, byKey } = f;
  if (byKey == null) return retiredSpendingFactor({ year, sliderPct, allRetired, allRetiredAtStart, stages }).factor;
  // Numeric key (this is the year loop): anchor year · year · the two predicates.
  const key =
    ((stages!.anchorYear ?? -1) * 10_000 + year) * 4 + (allRetired ? 1 : 0) + (allRetiredAtStart ? 2 : 0);
  let factor = byKey.get(key);
  if (factor === undefined) {
    factor = retiredSpendingFactor({ year, sliderPct, allRetired, allRetiredAtStart, stages }).factor;
    byKey.set(key, factor);
  }
  return factor;
}

/** Each year's qualifying children, for the year's tax. */
export function taxChildrenByYear(
  dependents: readonly ProjectionDependent[] | undefined,
  firstYear: number,
  years: number,
): readonly (TaxDependents | undefined)[] {
  const out: (TaxDependents | undefined)[] = new Array<TaxDependents | undefined>(Math.max(0, years)).fill(undefined);
  if (dependents == null || dependents.length === 0) return out;
  for (let i = 0; i < out.length; i++) {
    const q = qualifyingChildrenOfYear(dependents, firstYear + i, firstYear);
    if (q.childrenUnder17 + q.childrenAge17Plus > 0) out[i] = { ...q };
  }
  return out;
}

export function runProjection(
  input: ProjectionInput,
  options?: ProjectionRunOptions,
): ProjectionResult {
  tallyEngineWork("projectionRuns");
  const { assumptions, members, snapshot, projectionYears, taxConfig } = input;
  // A `SOCIAL_SECURITY` Row carries no money.
  const milestones = withNominalLottedLines(
    input.milestones.filter((ms) => ms.type !== SOCIAL_SECURITY_MILESTONE_TYPE),
  );
  const currentYear = options?.currentYear ?? new Date().getFullYear();

  // ── Can this household be projected at all? ────────────────────────────────
  //
  // An engine with no way to say "I cannot answer this" Will always answer. A household with
  // no transactions on file annualised to income $0 and expenses $0 — reported as FACTS for 35
  // years — and came back with $978,091 of net worth, `isOnTrack: true` and 100% confidence.
  const completeness = resolveProjectionCompleteness(input);

  // ── This household's mix, priced under every posture ───────
  //
  // Computed before the `CANNOT_PROJECT` Return, on purpose.
  const postureAllocation = resolveAllocationPath(input)[0]!;
  const returns = {
    byPosture: Object.fromEntries(
      RETURN_POSTURES.map((p) => [
        p,
        computeBlendedReturn(applyReturnPosture(assumptions, p), postureAllocation),
      ]),
    ) as Record<ReturnPostureKey, number>,
    vintage: SOURCED_RETURN_VINTAGE,
  };

  if (completeness.basis === "CANNOT_PROJECT") {
    const primaryM = members[0] ?? null;
    const primaryA = primaryM?.currentAge ?? null;
    const retAge = primaryM?.retirementAge ?? 65;
    return {
      years: [],
      summary: {
        retirementYear: primaryA != null ? currentYear + (retAge - primaryA) : null,
        retirementAge: retAge,
        netWorthAtRetirement: null,
        runwayYears: null,
        firstUnfundedYear: null,
        peakNetWorth: null,
        peakNetWorthYear: null,
        endingNetWorth: null,
      },
      returns,
      completeness,
    };
  }

  // Primary member (first non-dependent, or first member)
  const primary = members[0] ?? null;
  const primaryAge = primary?.currentAge ?? null;
  const retirementAge = primary?.retirementAge ?? 65;

  // ── The allocation, per year ─────────────────────────────────────────────
  const allocationPath = resolveAllocationPath(input);
  const blendedReturnByYear = allocationPath.map((a) => computeBlendedReturn(assumptions, a));
  const dividendYieldByYear = allocationPath.map((a) => computeDividendYield(assumptions, a));
  // The qualified-dividend share is the equity sleeve — see the realised-income block. It
  // rides the same path so the tax treatment and the growth rate can never describe two
  // different portfolios in the same year.
  const qualifiedShareByYear = allocationPath.map((a) => Math.min(1, Math.max(0, a.equities)));
  const sampledReturns = options?.annualReturns;

  if (!Number.isFinite(assumptions.savingsToInvestmentsPct)) {
    throw new Error(
      "projection-engine: assumptions.savingsToInvestmentsPct is not a finite " +
        `number (got ${String(assumptions.savingsToInvestmentsPct)}). This is a ` +
        "PRODUCER defect — every ProjectionAssumptions field is required. NaN " +
        "here silently becomes a curve of JSON nulls with a plausible year-one peak.",
    );
  }
  const investedShare = Math.min(
    1,
    Math.max(0, assumptions.savingsToInvestmentsPct),
  );

  const years: ProjectionYear[] = [];

  let currentAssets = snapshot.totalAssets;
  let currentLiabilities = snapshot.totalLiabilities;
  const baseAnnualSpending = snapshot.currentAnnualSpending;

  // ── The amortising debt ledger ──────────────────────────────────────────────
  const ledgerDebts: readonly ProjectionDebt[] = [
    ...(snapshot.debts ?? []),

    ...milestoneLoansOf(milestones, members, currentYear, assumptions.inflationRate),
  ];
  // Identity by id, labels disambiguated — The engine never throws on user DATA. This threw on
  // two loans sharing a label, and a household can create exactly that: an edit preview beside
  // its stored row, a mortgage account added after the plan named it, a second car.
  const payoffMonthByDebtId = new Map<string, number>();

  const payoffMilestoneByDebtId = new Map<string, string | null>();
  for (const p of milestonePayoffsOf(milestones, members, currentYear)) {
    const prior = payoffMonthByDebtId.get(p.debtId);
    if (prior == null || p.monthIndex < prior) {
      payoffMonthByDebtId.set(p.debtId, p.monthIndex);
      payoffMilestoneByDebtId.set(p.debtId, p.milestoneId ?? null);
    }
  }
  const labelCount = new Map<string, number>();
  const amortising = ledgerDebts.map((d, i) => {
    const n = (labelCount.get(d.label) ?? 0) + 1;
    labelCount.set(d.label, n);
    return { d, i, displayLabel: n === 1 ? d.label : `${d.label} (${n})` };
  }).map(({ d, i, displayLabel }) => ({
    id: d.id ?? `ledger:${i}`,
    /** The loan's own label, as its producer named it — what an aimed key names. */
    ownLabel: d.label,
    label: displayLabel,
    balance: d.startsAtMonthIndex == null ? Math.max(0, d.balance) : 0,
    /** The principal a later loan takes on in its month. */
    principal: Math.max(0, d.balance),
    startsAtMonthIndex: d.startsAtMonthIndex ?? null,
    active: d.startsAtMonthIndex == null,
    monthlyRate: d.annualRateRatio / 12,
    monthlyPayment: d.monthlyPayment,
    /**
     * Provenance — `ProjectionDebt.milestoneId`, carried for `liabilitiesTaken`'s per-goal
     * attribution.
     */
    milestoneId: d.milestoneId ?? null,

    activatedAtMonthIndex: null as number | null,

    payoffMonthIndex: payoffMonthByDebtId.get(d.id ?? `ledger:${i}`) ?? null,

    payoffMilestoneId: payoffMilestoneByDebtId.get(d.id ?? `ledger:${i}`) ?? null,
  }));
  /**
   * The payoff, in its month. Pays loan `d`'s whole projected balance in month index `mi` if
   * that is its payoff month, and returns what was paid (`0` otherwise). Called by BOTH ledger
   * paths before the month's interest, so *"its payments stop from that month"* holds by
   * construction: a zero balance takes no payment and no aimed or avalanche extra. The cash
   * leaves through `debtService` — so the row's own `ONE_OFF_INFLOW` funds it in the same
   * year's `cashNeed`, `principalRepaid` counts it, and `Δ totalLiabilities = liabilitiesTaken
   * − principalRepaid` holds exactly.
   */
  const retireAtPayoff = (d: (typeof amortising)[number], mi: number): number => {
    if (d.payoffMonthIndex == null || mi !== d.payoffMonthIndex || d.balance <= 0) return 0;
    const paid = d.balance;
    d.balance = 0;
    return paid;
  };

  const splits = assetSplitsOf(milestones, members, currentYear);
  const keptByMonth = keptFactorByMonth(splits);
  /** The same factors, one per calendar year — what the annual pools keep. */
  const keptByYear = new Map<number, number>();
  /** Each year's splits by month — what a pre-split one-off in that year keeps. */
  const splitsByYear = new Map<number, { monthIndex: number; kept: number }[]>();
  for (const [mi, f] of keptByMonth) {
    const y = Math.floor(mi / 12);
    keptByYear.set(y, (keptByYear.get(y) ?? 1) * f);
    const list = splitsByYear.get(y) ?? [];
    list.push({ monthIndex: mi, kept: f });
    splitsByYear.set(y, list);
  }
  /** What a payoff in month `mi` keeps: Π kept of the splits later in its year. */
  const keptAfterMonth = (mi: number): number =>
    (splitsByYear.get(Math.floor(mi / 12)) ?? []).reduce((k, sp) => (sp.monthIndex > mi ? k * sp.kept : k), 1);
  /**
   * Splits loan `d` in month `mi` if a split lands then (a loan taken on that same month
   * excepted): its balance AND its scheduled payment keep `f`. Returns the balance that left.
   * A later loan not yet in service is the remaining household's and is never reached here
   * (`inService` gates the call).
   */
  const splitLoanAt = (d: (typeof amortising)[number], mi: number): number => {
    const f = keptByMonth.get(mi);
    // A loan the plan takes on IN the split month is the remaining household's, whole — the
    // same rule as that month's one-offs (`applyCostLinesForYear`: a line in the split's own
    // month is after it). Never 90% of a loan beside 100% of the home it bought.
    if (f == null || d.balance <= 0 || d.activatedAtMonthIndex === mi) return 0;
    const out = d.balance * (1 - f);
    d.balance *= f;
    d.monthlyPayment *= f;
    return out;
  };
  /**
   * Whether loan `d` is serviced in month index `mi`, taking a later loan's principal on in
   * its first month. A loan held today is always active, so the untouched path's arithmetic is
   * byte-for-byte what it was.
   */
  const inService = (d: (typeof amortising)[number], mi: number): boolean => {
    if (d.active) return true;
    if (d.startsAtMonthIndex == null || mi < d.startsAtMonthIndex) return false;
    d.active = true;
    d.balance = d.principal;
    d.activatedAtMonthIndex = mi;
    return true;
  };
  // ── What I pay on my debt, above the schedule ─────────────
  //
  // Floored at zero and REFUSED if non-finite, for the same reason `savingsToInvestmentsPct`
  // is: a NaN here would propagate through every subsequent year and `JSON.stringify` would
  // turn the curve into nulls behind a plausible year-one figure. A negative "extra" is not a
  // conservative reading of a bad row — it is the household paying LESS than the contract,
  // which this ledger has no model for.
  const debtExtraMonthly = Math.max(0, snapshot.debtExtraMonthly ?? 0);

  const debtExtraByLoan: ReadonlyMap<string, number> = new Map(
    Object.entries(snapshot.debtExtraByLoan ?? {})
      .map(([label, v]) => [amortising.find((d) => d.ownLabel === label)?.id ?? null, Number(v)] as const)
      .filter((e): e is readonly [string, number] => e[0] != null && Number.isFinite(e[1]) && e[1] > 0),
  );
  if (!Number.isFinite(debtExtraMonthly)) {
    throw new Error(
      "projection-engine: snapshot.debtExtraMonthly is not a finite number " +
        `(got ${String(snapshot.debtExtraMonthly)}). This is a PRODUCER defect.`,
    );
  }

  const debtOrder: DebtOrderKey = snapshot.debtOrder ?? DEFAULT_DEBT_ORDER;
  // Over EVERY registered loan: AVALANCHE by rate, and SNOWBALL orders a later loan by its
  // amount at start — the balance it will open with.
  const openingOf = (d: (typeof amortising)[number]): number =>
    d.startsAtMonthIndex == null ? d.balance : d.principal;
  const payoffOrder = amortising
    .map((d, i) => ({ d, i }))
    .sort((a, b) =>
      debtOrder === "SNOWBALL"
        ? openingOf(a.d) - openingOf(b.d) || a.i - b.i
        : b.d.monthlyRate - a.d.monthlyRate || a.i - b.i,
    )
    .map((x) => x.d);
  // Installment balances are tracked here, so they must not ALSO sit in the static remainder.
  // What is left is revolving debt, which keeps riding.
  const amortisingStartTotal = amortising.reduce((s2, d) => s2 + d.balance, 0);
  let staticLiabilities = currentLiabilities - amortisingStartTotal;
  if (staticLiabilities < 0) staticLiabilities = 0;

  const amortisingIds = new Set(amortising.map((d) => d.id));
  const ridingPayoffs = [...payoffMonthByDebtId]
    .filter(([id]) => !amortisingIds.has(id) && (snapshot.ridingDebtBalances?.[id] ?? 0) > 0)
    .map(([id, monthIndex]) => ({
      balance: snapshot.ridingDebtBalances?.[id] ?? 0,
      monthIndex,
      milestoneId: payoffMilestoneByDebtId.get(id) ?? null,
    }));

  // ── Three-pool investment tracking (tax-aware) ── When tax treatment data is available,
  // track pools separately. Otherwise fall back to single-pool behavior.
  let taxablePool = snapshot.taxableAssets ?? snapshot.investmentAssets;
  let taxDeferredPool = snapshot.taxDeferredAssets ?? 0;
  let taxExemptPool = snapshot.taxExemptAssets ?? 0;
  // If no split was provided, the total investment pool lives entirely in taxablePool
  const hasTaxPools = snapshot.taxableAssets != null;

  // ── The cost basis inside the taxable pool ─────────────────────────────────
  const openingBasisRatio = Math.max(0, snapshot.taxableBasisRatio ?? 1);
  let taxableBasis = taxablePool * openingBasisRatio;

  let minimumTaxCredit = Math.max(0, taxConfig?.openingMinimumTaxCredit ?? 0);

  // THE §1202 CAP'S CARRY — the eligible gain the plan has taken into account in EARLIER
  // years, which reduces the year's one cap (§1202(b)(1)(A)). Updated ONCE a year, where the
  // year's sale gains are admitted (below, before pass 1) — never inside `taxOf`, which the
  // gross-up probes call too.
  let section1202TakenSoFar = 0;

  let capitalLossCarry: CapitalLossCarry = NO_CAPITAL_LOSS_CARRY;

  const lotEventIndex: LotEventIndex =
    input.equityLots == null ? NO_LOT_EVENT_INDEX : lotEventIndexOf(milestones, members, currentYear);

  // Track total investment assets for backward-compatible output
  let currentInvestmentAssets = taxablePool + taxDeferredPool + taxExemptPool;

  // ── Non-investable assets: the house, the cars, the checking account ────────
  if (!Number.isFinite(snapshot.cashAssets)) {
    throw new Error(
      "projection-engine: snapshot.cashAssets is not a finite number " +
        `(got ${String(snapshot.cashAssets)}). This is a PRODUCER defect — ` +
        "ProjectionSnapshot.cashAssets is required; supply it from " +
        "splitInvestablePools (0 is a real answer for a household with no cash; it " +
        "does NOT reproduce the two-pool engine for a household that saves).",
    );
  }
  let cashPool = Math.max(0, snapshot.cashAssets);
  let nonInvestableAssets = Math.max(
    0,
    snapshot.totalAssets - currentInvestmentAssets - cashPool,
  );

  // ── Who leaves the household, and when ────────────────────
  //
  // A divorce row's member leaves in the row's month: their Social Security and their
  // retirement event stop counting from then (`household-separation.ts`). Their PAY leaves
  // through the row's own `INCOME_SHARE 0` line, never here. Empty on every plan without a
  // divorce row — the untouched path.
  const departures = memberDeparturesOf(milestones, members, currentYear);

  const stateMoves = taxConfig == null ? [] : stateMovesOf(milestones, members, currentYear);
  /** Gone for the whole of calendar `y` — left in or before its January. */
  const departedBefore = (memberId: string, y: number): boolean => {
    const at = departures.get(memberId);
    return at != null && at <= y * 12;
  };

  const dependents = withPlannedChildren(input.dependents ?? [], milestones);
  const dependentBirthDates = dependents.map((d) => d.dateOfBirth);
  // Each year's qualifying children, counted ONCE per run, outside the year loop
  // (`taxChildrenByYear`).
  const childrenByYear = taxChildrenByYear(taxConfig ? dependents : undefined, currentYear, projectionYears);

  // ── A household already retired is living the answer ──
  //
  // `retirementSpendingPct` is a step-down at the TRANSITION into full retirement.
  const retirementStageRow = retirementStageRowOf(milestones);

  const retirementStages =
    retirementStageRow == null
      ? null
      : { lines: retirementStageRow.costLines, anchorYear: anchorYearOf(retirementStageRow, members, currentYear) };
  const allRetiredAtStart = members.every(
    (m) => departedBefore(m.memberId, currentYear) || memberRetiredInYear(m, 0),
  );

  const stageFactors = stageFactorsOf(assumptions.retirementSpendingPct, retirementStages);

  // ── A raise is paid through its source ─────────────────────
  const isWorkPayLine = isFoldedWorkPayLine;
  const foldsByMember = foldedRaisesByMember(milestones, members, currentYear);

  const lotIndex: LotStandingIndex =
    input.equityLots == null ? NO_LOT_STANDING : lotStandingIndexOf(lotEventIndex, input.equityLots);

  const sellingRows: ReadonlySet<ProjectionMilestone> = new Set(milestones.filter(isHomeOrCarSaleRow));

  const rowsThatCanSell: ReadonlySet<ProjectionMilestone> = new Set(
    milestones.filter((ms) => sellingRows.has(ms) || ms.costLines.some(isShareSaleLine)),
  );
  let unusedSaleProceeds: Map<string | null, number> | null = null;

  for (let i = 0; i < projectionYears; i++) {
    tallyEngineWork("projectionYears");
    const year = currentYear + i;
    const age = primaryAge != null ? primaryAge + i : null;

    // ── A divorce splits what is held ──────────────────────
    //
    // `share` of every pool leaves, pro rata — the only split that needs no per-pool answer
    // and leaves the household's tax mix unchanged. Untaxed and never drawn through the
    // deficit path: a transfer incident to divorce recognises no gain (§1041), and a QDRO /
    // IRA / HSA transfer is not a distribution. The taxable basis moves WITH its pool
    // (§1041(b), addition 2): left whole, the remaining pool's gain ratio would fall and later
    // capital-gains tax would be understated. Applied as the year opens — the share commutes
    // with growth (see `ProjectionYear.assetsSplitOut`). The ledger's loans are split in their
    // month, below; the riding half here.
    let assetsSplitOut = 0;
    let liabilitiesSplitOut = 0;
    const yearKept = keptByYear.get(year);
    if (yearKept != null) {
      const assetsBefore = currentAssets;
      cashPool *= yearKept;
      taxablePool *= yearKept;
      taxableBasis *= yearKept;
      taxDeferredPool *= yearKept;
      taxExemptPool *= yearKept;
      nonInvestableAssets *= yearKept;
      currentInvestmentAssets *= yearKept;
      currentAssets *= yearKept;
      assetsSplitOut = assetsBefore - currentAssets;
      const staticBefore = staticLiabilities;
      staticLiabilities *= yearKept;
      liabilitiesSplitOut += staticBefore - staticLiabilities;
      // A riding loan a later sale retires is retired at what is left of it.
      for (const p of ridingPayoffs) {
        if (Math.floor(p.monthIndex / 12) >= year) p.balance *= yearKept;
      }
    }
    const cumulativeInflation = Math.pow(1 + assumptions.inflationRate, i);

    // ── Who has stopped working this YEAR — One map, every reader ─────────
    const retiredByMember = new Map<string, boolean>();
    for (const m of members) retiredByMember.set(m.memberId, memberRetiredInYear(m, i));

    // ── The year's share factors, resolved before any money is counted ──
    //
    // A milestone's INCOME_SHARE / SPENDING_SHARE lines multiply the BASE, and the base is
    // what the household earns and spends before THIS year's dollar deltas. So the factors are
    // gathered up front, applied at the two bases below, and the dollar lines are added after.
    // Overlapping shares multiply (inside `applyCostLinesForYear`, per month, then averaged
    // over the year).
    const milestoneYearEffects = milestones.map((ms) => {
      const anchorYear = anchorYearOf(ms, members, currentYear);
      return {
        ms,
        anchorYear,
        // A work change's pay lines are paid through their source (the fold above), never as
        // an `effect`.
        effect: applyCostLinesForYear(
          ms.costLines,
          milestoneLineOrigin(ms),
          anchorYear,
          year,

          (l) => isWorkPayLine(ms, l) || isTypedIncomeLine(ms, l) || isRetirementStageLine(retirementStageRow, ms, l),
          linePricingFor(ms.type, assumptions.inflationRate, currentYear),

          splitsByYear.get(year),
        ),

        typedIncome: typedIncomeOfRow(
          ms,
          anchorYear,
          year,
          linePricingFor(ms.type, assumptions.inflationRate, currentYear),
          splitsByYear.get(year),
          ms.memberId != null && retiredByMember.get(ms.memberId) === true,
          ms.memberId != null ? departures.get(ms.memberId) : undefined,

          input.equityLots,

          lotIndex,
        ),

        lotEvents: input.equityLots == null ? NO_LOT_EVENTS : exercisesOfRow(ms, anchorYear, year),
      };
    });
    // A household-wide share (`memberId == null`) multiplies every member's
    // own income SOURCES; a member's share multiplies only that member's.
    // Overlapping shares multiply, which falls out of the products below.
    //
    // A share is a share of what you earn — Never of social security. *Sam goes part time,
    // income × 0.5* is a statement about Sam's paycheque. Applied to every income entry it
    // would also halve Sam's Social Security, and *I stop working at 62, income × 0, for good*
    // would zero the benefit at 67 — exactly the defect the retired `PlanningPhase` had,
    // re-expressible as a row the household wrote. So the factor is applied per SOURCE below,
    // before the entry is pushed and before it is classified into a tax bucket — exact for the
    // buckets, and the `benefit` entry is never touched.
    let householdIncomeFactor = 1;
    const incomeFactorByMember = new Map<string, number>();
    let spendingShareFactor = 1;
    for (const e of milestoneYearEffects) {
      spendingShareFactor *= e.effect.spendingFactor;
      if (e.effect.incomeFactor === 1) continue;
      const who = e.ms.memberId ?? null;
      if (who == null) householdIncomeFactor *= e.effect.incomeFactor;
      else incomeFactorByMember.set(who, (incomeFactorByMember.get(who) ?? 1) * e.effect.incomeFactor);
    }

    // ── Income calculation (with tax-type classification) ──
    let grossIncome = 0;
    const taxIncome: TaxableIncome = emptyTaxableIncome();
    // The household's children reach the year's tax. Every probe below spreads
    // `taxIncome`, so the year's tax and both gross-ups carry the same count. ALWAYS ASSIGNED
    // (`undefined` when none counts): one object shape for every year and every household —
    // see `taxChildrenByYear`.
    taxIncome.dependents = childrenByYear[i];
    /**
     * Each member's W-2 and self-employment dollars this year — the per-earner split the
     * Social Security wage base is capped on. Filled beside `taxIncome` below, never instead.
     */
    const earnerByMember = new Map<string, EarnerIncome>();
    /**
     * The part of each member's W-2 wages stated GROSS this year — what a pre-tax deferral may
     * come off. Box 1 wages are not in it.
     */
    const grossW2ByMember = new Map<string, number>();
    taxIncome.earners = [];
    /**
     * The one admission of a dollar of income into the year's tax basis. Classifies `amount`
     * into its bucket (`classifyIncome`; a `null` type is the legacy arm's W-2), attributes
     * the W-2 / SE part to the earner `earnerKey`, and counts GROSS W-2 wages toward that
     * earner's elective deferral. `earnerKey` is a member id, or — for a typed line on a row
     * that names no member — the row's own key: a person not on file earns under their own
     * wage base, never under a member's.
     */
    const admitToTax = (
      earnerKey: string,
      sourceType: string | null,
      amount: number,
      wageBasis: WageBasis | undefined,
    ): void => {
      if (!taxConfig) return;
      const w2Before = taxIncome.w2Wages;
      const seBefore = taxIncome.selfEmploymentIncome;
      if (sourceType == null) taxIncome.w2Wages += amount;
      else classifyIncome(sourceType, amount, taxIncome);
      // Attribute the W-2 / SE part of this dollar to its earner.
      const w2Delta = taxIncome.w2Wages - w2Before;
      const seDelta = taxIncome.selfEmploymentIncome - seBefore;
      if (w2Delta !== 0 || seDelta !== 0) {
        let earner = earnerByMember.get(earnerKey);
        if (!earner) {
          earner = { memberId: earnerKey, w2Wages: 0, selfEmploymentIncome: 0 };
          earnerByMember.set(earnerKey, earner);
          (taxIncome.earners as EarnerIncome[]).push(earner);
        }
        earner.w2Wages += w2Delta;
        earner.selfEmploymentIncome += seDelta;
        if (w2Delta !== 0 && wageBasis !== "BOX1") {
          grossW2ByMember.set(earnerKey, (grossW2ByMember.get(earnerKey) ?? 0) + w2Delta);
        }
      }
    };
    const incomeBySource: IncomeBySourceEntry[] = [];

    // Married THIS year — the same year-keyed filing step the tax call reads
    // (`filingStatusForYear`), so a divorce row ends the spousal excess in the year it ends
    // the joint return. No tax config → no stated status → no excess.
    const yearMarried =
      taxConfig != null &&
      MARRIED_FILING_STATUSES.has(filingStatusForYear(taxConfig.filingStatus, year, departures, dependentBirthDates));

    for (const member of members) {
      const memberAge = member.currentAge != null ? member.currentAge + i : null;
      // The one map, built above — the same answer the step-down and a work change's dollars
      // read for this member this year.
      const isRetired = retiredByMember.get(member.memberId) === true;
      /** The INCOME_SHARE product for this member's own sources (see above). */
      const shareOfEarned =
        householdIncomeFactor * (incomeFactorByMember.get(member.memberId) ?? 1);

      for (const earned of earnedIncomeForYear(member, {
        year,
        yearIndex: i,
        isRetired,
        shareOfEarned,
        folds: foldsByMember.get(member.memberId),
      })) {
        grossIncome += earned.amount;
        const entry: IncomeBySourceEntry = {
          label: earned.label,
          memberId: member.memberId,
          amount: earned.amount,
          // A member's own income source, whatever its tax type — the Income lens's floor
          // bands. See `IncomeSourceKind`. A folded raise is earned too, under its row's name,
          // carrying the row's id.
          kind: "earned",
          ...(earned.milestoneId != null ? { milestoneId: earned.milestoneId } : {}),
        };
        incomeBySource.push(entry);

        // Classify into tax buckets based on source type.
        admitToTax(member.memberId, earned.sourceType, earned.amount, earned.wageBasis);
      }

      // Social Security ONE PRODUCER: the statement is today's dollars, wage-indexed to 60,
      // flat to 62, indexed by the plan's ONE inflation from 62, with the claim-age factor —
      // or, already claiming, today's check indexed from now. See
      // `social-security-benefit.ts`.
      const presentMonths = monthsPresentInYear(departures.get(member.memberId), year);
      if (
        presentMonths > 0 &&
        member.currentAge != null &&
        memberAge != null &&
        memberAge >= member.ssClaimingAge
      ) {
        // The spousal excess: paid on the other adult's record only in a year the household
        // files as married and both are present. `spousalSpouseFor` returns null otherwise,
        // and the benefit is the own benefit exactly as before. The construction is the
        // producer's, not here.
        const spouse = spousalSpouseFor(member, members, yearMarried);
        const fullYearBenefit = memberBenefitInYear({
          member: {
            statementMonthly: member.ssBenefitMonthly,
            claimingAge: member.ssClaimingAge,
            ageNow: member.currentAge,
          },
          spouse,
          yearIndex: i,
          inflationRate: assumptions.inflationRate,
          benefitReduction: assumptions.ssBenefitReduction,
        });
        // 12 of 12 months on every plan without a departure: the benefit as it was.
        const ssBenefit = presentMonths === 12 ? fullYearBenefit : (fullYearBenefit * presentMonths) / 12;
        grossIncome += ssBenefit;
        incomeBySource.push({
          label: "Social Security",
          memberId: member.memberId,
          amount: ssBenefit,
          kind: "benefit",
        });
        if (taxConfig) {
          taxIncome.socialSecurityBenefits += ssBenefit;
        }
      }
    }

    // ── INCOME_SHARE has ALREADY been applied, per source, above. ───────── `incomeBySource`
    // holds the members' own sources (scaled) and their Social Security (never scaled);
    // `grossIncome` is their sum. The dollar MONTHLY_INCOME lines are added below, AFTER this:
    // the ordering rule in `cost-lines.ts`.

    // ── Expenses calculation ──
    const spendingGrowth = assumptions.spendingGrowthRate;

    const cumulativeSpendingGrowth = Math.pow(
      (1 + assumptions.inflationRate) * (1 + spendingGrowth),
      i,
    );
    // Spending reduction only kicks in when ALL earners are retired (not just primary).
    // Per-member isRetired already governs individual income cessation above — and it is the
    // SAME map this reads, not a second spelling.
    const allRetired = members.every(
      (m) => departedBefore(m.memberId, year) || retiredByMember.get(m.memberId) === true,
    );
    // The step-down is a transition, not a state. A household fully retired at `i = 0` is
    // living its retirement spend — the factor is 1 for the whole plan (see
    // `allRetiredAtStart`, above the loop). A household with an earner still working steps
    // down the year the last one stops, exactly as before.
    //
    // One store, not two multiplied. The slider is the first stage; a stored stage on the
    // RETIREMENT row is relative to TODAY and REPLACES it for its months.
    const stepDown = stageFactorOfYear(stageFactors, year, allRetired, allRetiredAtStart);

    const observedSpendOffset = milestoneYearEffects.reduce(
      (s, e) => s + e.effect.observedSpendOffset,
      0,
    );
    let totalExpenses =
      (baseAnnualSpending - observedSpendOffset) * stepDown * cumulativeSpendingGrowth;

    // ── SPENDING_SHARE: living spending, multiplied, BEFORE this year's
    //      dollar lines.
    //
    // Applied at exactly the point the retired phase multiplier was: after the retirement
    // step-down (`retirementSpendingPct`) and the inflation compounding, before any
    // milestone's own dollars.
    if (spendingShareFactor !== 1) {
      totalExpenses *= spendingShareFactor;
    }

    // ── THE PRE-65 HEALTH LINE ── ONE additive line after the step-down and the stages, which
    // it never edits: carving h out of the stepped base and carrying it at 100% is (base −
    // h)·f·g + h·g = base·f·g + h·g·(1 − f), f the year's effective retired factor (step-down
    // × stage share), g the year's spending growth. h is the stopped adults' shares while each
    // is under 65 on the engine's own age; a departed adult carries none. Only in a step-down
    // year: before it f's step-down half is 1 and the premium already rides at 100%.
    if (input.preMedicareHealth != null && stepDown !== 1) {
      const h = preMedicareAnnualInYear(
        input.preMedicareHealth.shares,
        members
          .filter((m) => !departedBefore(m.memberId, year))
          .map((m) => ({
            memberId: m.memberId,
            age: m.currentAge != null ? m.currentAge + i : null,
            retired: retiredByMember.get(m.memberId) === true,
          })),
      );
      if (h > 0) totalExpenses += h * cumulativeSpendingGrowth * (1 - stepDown * spendingShareFactor);
    }

    // ── Apply this year's cost lines ────────────────────────────────────
    //
    // The whole of a milestone's money, read from `MilestoneCostLine`. `applyCostLinesForYear`
    // has already resolved each row's anchor year and each line's window against it, above;
    // what is left is to put the four dollar kinds where they belong. The share kinds were
    // applied at their two bases, before this — the ordering rule.
    let oneTimeNet = 0;
    /**
     * The two halves of `oneTimeNet`, KEPT APART.
     *
     * The NET was all the engine ever published — and it published it NOWHERE: `oneTimeNet` is
     * a local, spent a hundred lines below inside `cashNeed`. A cost is an EXPENSE in its year
     * and a windfall is INCOME in its year, and the net cannot tell them apart, so every
     * consumer that needed either one had to replay this loop's own trigger rule over the
     * milestone list. The cost half becomes `ProjectionYear.oneTimeCost` (and rides inside
     * `expensesByKind.goals`); the windfall half becomes a NAMED `incomeBySource` entry,
     * pushed here.
     */
    let oneTimeCost = 0;
    /** The windfall half — see `oneTimeCost`. Pushed as a named source too. */
    let oneTimeWindfall = 0;
    /** The goal/milestone ONGOING expense effects live this year — see below. */
    let goalsOngoingExpense = 0;
    /** Σ ASSET_CHANGE landing this year, signed — applied after growth. */
    let yearAssetChange = 0;
    /**
     * `ASSET_CHANGE`, AS APPLIED — hoisted so `ProjectionYear.assetChange` can publish exactly
     * what the sale-limit clamp let through, below where `yearAssetChange` is applied. `0` in
     * a year with no landing line, same as the local it replaces nothing of — this is the SAME
     * `applied` the block already computed, now named at the top so the published field and
     * the local are never able to drift apart.
     */
    let appliedAssetChange = 0;
    /**
     * `staticLiabilities` at this year's open, so the applied (post-floor) static-liability
     * change this year is a before/after read rather than a second accumulator that could
     * disagree with the one the servicing block already keeps.
     */
    const staticLiabilitiesAtYearStart = staticLiabilities;
    /**
     * The per-goal breakdown, built where each half is applied — keyed by `milestoneId ??
     * null`, one entry per milestone that touches the balance sheet this year. Converted to
     * `ProjectionYear.goalEffects` below, after the debt ledger has had its turn to attribute
     * a later loan's principal.
     */
    const goalEffectsByMs: MutableGoalEffect[] = [];

    const saleRows: SaleRowOfYear[] = [];

    const payWithholding = taxConfig
      ? payWithholdingOfYear(
          milestoneYearEffects.map((e) => e.typedIncome),
          year,
          (key) => earnerByMember.get(key)?.w2Wages ?? 0,
        )
      : { delivered: [] as DeliveredPayCredit[], totals: NO_PAY_WITHHOLDING };

    let oneOffSplitOut = 0;
    for (const { ms, effect, typedIncome: typed } of milestoneYearEffects) {
      oneOffSplitOut += effect.oneOffSplitOut;
      if (effect.oneTimeCost !== 0) {
        oneTimeNet -= effect.oneTimeCost;
        oneTimeCost += effect.oneTimeCost;
        // `GoalYearEffect.cost`'s one-off half, at its application site.
        bumpGoalEffect(goalEffectsByMs, ms.milestoneId ?? null, {
          cost: effect.oneTimeCost,
          ...(rowsThatCanSell.has(ms) ? { oneOffCost: effect.oneTimeCost } : {}),
        });
      }
      for (const inflow of effect.inflowLabels) {
        oneTimeNet += inflow.amount;
        oneTimeWindfall += inflow.amount;
        // A windfall is a source, under the line's own name.
        const saleOf: SaleOf | null = sellingRows.has(ms) ? "asset" : inflow.shareSale != null ? "shares" : null;
        const lotId = inflow.shareSale?.equityLotId ?? null;
        const lotKind: string | null = saleOf !== "shares" || lotId == null ? null : (input.equityLots?.[lotId]?.kind ?? null);
        const shareTags = saleOf === "shares" ? { saleOf: "shares" as const, lotKind } : {};
        if (saleOf != null && isOwnedSale(saleOf, lotKind)) {
          const payPart =
            inflow.shareSale?.role === "TENDER"
              ? Math.min(
                  inflow.amount,
                  typed.reduce((s, t) => (t.tenderLineIndex === inflow.shareSale!.lineIndex ? s + Math.max(0, t.amount) : s), 0),
                )
              : 0;
          if (payPart > 0) {
            incomeBySource.push({
              label: ms.name,
              memberId: null,
              amount: payPart,
              kind: "windfall",
              monthIndex: inflow.monthIndex,
              ...shareTags,
            });
          }
          const saleAmount = inflow.amount - payPart;
          if (saleAmount > 0) {
            const milestoneId = ms.milestoneId ?? null;
            incomeBySource.push({
              label: ms.name,
              memberId: null,
              amount: saleAmount,
              kind: "sale",
              ...(ms.milestoneId != null ? { milestoneId: ms.milestoneId } : {}),
              monthIndex: inflow.monthIndex,
              ...shareTags,
            });
            saleRowOf(saleRows, milestoneId).proceeds += saleAmount;
            unusedSaleProceeds ??= new Map();
            unusedSaleProceeds.set(milestoneId, (unusedSaleProceeds.get(milestoneId) ?? 0) + saleAmount);
          }
          continue;
        }
        if (saleOf === "shares") {
          // Shares received as pay (or of a kind the engine cannot tell): IN, as pay — tagged.
          incomeBySource.push({
            label: ms.name,
            memberId: null,
            amount: inflow.amount,
            kind: "windfall",
            monthIndex: inflow.monthIndex,
            ...shareTags,
          });
          continue;
        }
        incomeBySource.push({
          label: ms.name,
          memberId: null,
          amount: inflow.amount,
          kind: "windfall",
        });
      }

      // ── Non-work income lines (a pension, a rental) ────────────────────────
      let rowOngoingIncome = effect.ongoingIncome;

      for (const t of typed) {
        rowOngoingIncome += t.cash;
        admitToTax(
          t.earnerKey ?? ms.memberId ?? `milestone:${ms.milestoneId ?? ms.name}`,
          t.incomeType,
          t.amount,
          undefined,
        );
      }
      if (rowOngoingIncome !== 0) {
        grossIncome += rowOngoingIncome;
        // See `incomeBySource` — the decomposition must follow the total.
        incomeBySource.push({
          label: ms.name,
          memberId: null,
          amount: rowOngoingIncome,
          kind: "effect",
        });
      }
      if (effect.ongoingExpense !== 0) {
        totalExpenses += effect.ongoingExpense;
        // The goals slice's ongoing half, accumulated where it is applied. Read at the site,
        // it is exact by construction.
        goalsOngoingExpense += effect.ongoingExpense;
        // `GoalYearEffect.cost`'s ongoing half, at its application site.
        bumpGoalEffect(goalEffectsByMs, ms.milestoneId ?? null, { cost: effect.ongoingExpense });
      }

      // ── The balance-sheet kinds ─────────────────────────
      //
      // A termless LIABILITY_CHANGE is a static liability in its MONTH's year. It applies to
      // `staticLiabilities` — the accumulator that survives the recomputation of
      // `currentLiabilities` below. Floored at zero. A LIABILITY_CHANGE WITH terms is a ledger
      // loan, pre-registered above.
      if (effect.staticLiabilityChange !== 0) {
        const staticLiabilitiesBeforeEffect = staticLiabilities;
        staticLiabilities = Math.max(0, staticLiabilities + effect.staticLiabilityChange);
        // `GoalYearEffect.liabilityTaken`'s static half, as APPLIED (the floored delta, not
        // the stated line) — at its application site.
        bumpGoalEffect(goalEffectsByMs, ms.milestoneId ?? null, {
          liabilityTaken: staticLiabilities - staticLiabilitiesBeforeEffect,
        });
      }
      // The ASSET_CHANGE half is applied after this year's growth (below).
      yearAssetChange += effect.assetChange;
      if (effect.assetChange !== 0) {
        // `GoalYearEffect.assetChange`, as STATED here — the sale-limit clamp applies at the
        // year level, below, and scales these entries to what it let through when it fires.
        bumpGoalEffect(goalEffectsByMs, ms.milestoneId ?? null, { assetChange: effect.assetChange });
      }
    }

    // ── RMDs (Required Minimum Distributions) ──
    //
    // Gated on pools, not on `taxConfig`.
    let rmdAmount = 0;

    const rmdHouseholdAge =
      primary == null || !departedBefore(primary.memberId, year)
        ? age
        : (() => {
            const m = members.find((x) => !departedBefore(x.memberId, year) && x.currentAge != null);
            return m?.currentAge != null ? m.currentAge + i : null;
          })();
    const rmdAge = rmdHouseholdAge == null ? null : rmdApplicableAge(year - rmdHouseholdAge);
    // NO `?? RMD_TABLE[120] ?? 6.4`. That chain named the AGE-100 divisor as its last resort.
    // A table that cannot answer means no distribution is asserted — it does not mean "use
    // whatever literal ends the chain".
    const rmdDivisorForAge = rmdHouseholdAge == null ? null : rmdDivisor(rmdHouseholdAge);
    if (
      hasTaxPools &&
      rmdHouseholdAge != null &&
      rmdAge != null &&
      rmdHouseholdAge >= rmdAge &&
      rmdDivisorForAge != null &&
      taxDeferredPool > 0
    ) {
      rmdAmount = taxDeferredPool / rmdDivisorForAge;
      // RMD is a forced distribution from tax-deferred, taxed as ordinary income
      taxDeferredPool -= rmdAmount;
      taxIncome.pensionIncome += rmdAmount;
      grossIncome += rmdAmount;

      incomeBySource.push({
        label: "RMD Distribution",
        memberId: null,
        amount: rmdAmount,
        kind: "rmd",
      });

      // An RMD is a transfer, not new money — and the engine was treating it as new money.
      // `currentAssets` and the three pools are SEPARATE accumulators: taking the distribution
      // reduced `taxDeferredPool` but nothing reduced `currentAssets`, while adding it to
      // `grossIncome` fed `netSavings`, which `currentAssets` then ADDED. So every RMD
      // inflated net worth by its own amount, compounding for the rest of the projection.
      //
      // Latent until now only because RMDs were gated on `taxConfig` and could never fire for
      // the default household; it was live for any household that HAD set a filing status.
      // Caught when the gate moved and the horizon peak rose by $1.5M for no defensible
      // reason.
      //
      // Subtracting it here closes the loop: the money leaves the portfolio and re-enters
      // through `netSavings`, so a fully re-saved distribution is net zero and a spent one
      // correctly reduces assets.
      currentAssets -= rmdAmount;
    }

    // ── Investment growth (applied per pool) ── The deterministic blend For this year's
    // allocation, or this path's sampled return. Constant allocation ⇒ `allocIdx` is 0 in
    // every year and this is the same single scalar it has always been.
    const allocIdx = pathIndexForYear(allocationPath.length, i);
    const yearReturn = sampledReturns?.[i] ?? blendedReturnByYear[allocIdx];
    const taxableGrowth = taxablePool * yearReturn;
    const taxDeferredGrowth = taxDeferredPool * yearReturn;
    const taxExemptGrowth = taxExemptPool * yearReturn;
    const investmentGrowth = taxableGrowth + taxDeferredGrowth + taxExemptGrowth;

    taxablePool += taxableGrowth;
    taxDeferredPool += taxDeferredGrowth;
    taxExemptPool += taxExemptGrowth;

    // Non-investable assets keep pace with inflation and no more — see the declaration above.
    // Tracked separately so `investmentGrowth` means what its name says, and so the two halves
    // can be plotted apart on the Net worth metric (the composition stack is what makes this
    // visible to a reader).
    const nonInvestableGrowth = nonInvestableAssets * assumptions.inflationRate;
    nonInvestableAssets += nonInvestableGrowth;

    // ASSET_CHANGE Writes the non-invested half and the total. A home bought is held from its
    // year end and grows at inflation from the next year, the rule that half already has; a
    // sale (negative) removes at most what the half holds — its PROCEEDS are the same row's
    // ONE_OFF_INFLOW, never invented here. A purchase whose down payment the pools cannot fund
    // still adds the house and the loan, and the gap is reported that year: the plan is short,
    // and says so — no gate.
    if (yearAssetChange !== 0) {
      appliedAssetChange =
        yearAssetChange > 0 ? yearAssetChange : -Math.min(-yearAssetChange, nonInvestableAssets);
      // The per-goal breakdown follows the clamp: a sale the engine could not make is not a
      // goal's sale.
      if (appliedAssetChange !== yearAssetChange) {
        scaleGoalSalesToApplied(goalEffectsByMs, appliedAssetChange);
      }
      nonInvestableAssets += appliedAssetChange;
      currentAssets += appliedAssetChange;
    }

    // ── Cash grows at the CASH return — nominal, not inflation, not the blend ─
    const cashGrowth = cashPool * assumptions.returnCash;
    cashPool += cashGrowth;
    // ── …and its interest is ORDINARY INCOME ──
    //
    // The yield is not principal. The cash DRAW below is correctly untaxed — it is
    // already-taxed money coming back out — but the interest the balance earns is new income,
    // and the identical asset inside the brokerage is already taxed as such
    // (`INCOME_SHARE_OF_RETURN.returnCash = 1.0` feeds `investmentIncome`). Without this line
    // a dollar of money-market interest was taxable in a brokerage and tax-free in a savings
    // account; a household with $500K in a high-yield account at 3.8% and a 35% marginal rate
    // was short ~$6.6K of tax a year, compounding. Gated exactly as the dividend block is: the
    // TREATMENT needs a filing status, the balance does not. It sits before pass-1 tax, so the
    // deficit it enlarges is the one the draw covers.
    if (taxConfig) taxIncome.investmentIncome += cashGrowth;

    let yearBargainElement = 0;
    if (taxConfig) {
      if (input.equityLots != null) {
        const exercises: IsoExerciseEvent[] = [];
        const sales: LotSaleEvent[] = [];
        for (const e of milestoneYearEffects) {
          exercises.push(...e.lotEvents.exercises);
          sales.push(...e.lotEvents.sales);
        }
        if (exercises.length > 0) {
          yearBargainElement = isoBargainElementForYear(exercises, sales, input.equityLots, year, lotIndex.isoVestPlans).total;
        }

        if (lotIndex.isoVestPlans.size > 0) {
          yearBargainElement += isoVestPreferenceForYear(
            lotIndex.isoVestPlans,
            input.equityLots,
            (lotId) => lotIndex.salesOf.get(lotId) ?? [],
            year,
          ).total;
        }
        if (yearBargainElement > 0) taxIncome.isoBargainElement = yearBargainElement;
      }
      if (minimumTaxCredit > 0) taxIncome.minimumTaxCreditAvailable = minimumTaxCredit;
    }

    let yearAmt: AMTResultWithCredit | null = null;

    let yearAgi = 0;

    let yearAgiByMember: ReadonlyMap<string, number> | null = null;

    const returnAgiByMember = new WeakMap<TaxResult, ReadonlyMap<string, number>>();

    // ── Compute taxes, PASS 1 ────────────────────────────────────────────────
    const yearBasis: HouseholdTaxBasis | null =
      taxConfig == null ? null : filingBasisForYear(taxConfig, year, departures, dependentBirthDates);
    const yearFilingStatus: TaxBasisFilingStatus | null = yearBasis?.filingStatus ?? null;

    let yearCapitalLoss: CapitalLossResult | null = null;
    if (taxConfig && hasCapitalLossCarry(capitalLossCarry)) taxIncome.capitalLossCarryforward = capitalLossCarry;

    /**
     * The year's SALE gains, dated for the year's residences at their federally taxable
     * amounts.
     */
    let yearSaleDated: readonly DatedGain[] = [];

    const yearExchanges = milestoneYearEffects.flatMap(({ ms, anchorYear }) =>
      exchangeGainsOfRow(
        ms,
        anchorYear,
        year,
        linePricingFor(ms.type, assumptions.inflationRate, currentYear),
        splitsByYear.get(year),
        input.equityLots,
        yearFilingStatus,

        lotIndex,
      ),
    );

    let yearExchangeAmtAdjustment = 0;

    let ownedSaleGainRow: Map<SaleGain, string | null> | null = null;
    let ownedSaleGainByRow: Map<string | null, number> | null = null;

    let keptVestSaleRows: Set<string | null> | null = null;
    let ownedSaleCharacters: {
      readonly shortTerm: number;
      readonly longTerm: number;
      readonly section1202Gain: number;
      readonly section1202ExcludedGain: number;
    } | null = null;

    let yearIsoDisposed: readonly IsoDisposition[] = [];
    if (taxConfig) {
      const isoSold = withIsoDispositions(milestoneYearEffects.flatMap(({ ms, anchorYear }) => {
        const gains = saleGainsOfRow(
          ms,
          anchorYear,
          year,
          linePricingFor(ms.type, assumptions.inflationRate, currentYear),
          splitsByYear.get(year),
          input.equityLots,
          yearFilingStatus!,

          lotIndex,
        );

        for (const g of gains) {
          if (g.notComputed === "KEPT_VEST_BASIS") (keptVestSaleRows ??= new Set()).add(ms.milestoneId ?? null);
          if (g.role === "BUYER_STOCK" || g.lotId == null) continue;
          if (isOwnedSale("shares", input.equityLots?.[g.lotId]?.kind ?? null)) {
            (ownedSaleGainRow ??= new Map()).set(g, ms.milestoneId ?? null);
          }
        }
        return gains;
      }), lotEventIndex, input.equityLots);

      const exchangeTaxed = exchangeTaxedGains(yearExchanges, lotEventIndex, input.equityLots);
      const saleGains = isoSold.gains.concat(exchangeTaxed.flatMap((e) => e.gains));
      yearIsoDisposed = [...isoSold.dispositions, ...exchangeTaxed.flatMap((e) => e.dispositions)].filter(
        (d): d is IsoDisposition => d != null,
      );
      yearExchangeAmtAdjustment = exchangeTaxed.reduce((s, e) => s + e.amtDispositionAdjustment, 0);
      if (saleGains.length > 0) {
        const sold = saleGainCharacters(saleGains, section1202TakenSoFar);

        const ownedRows = ownedSaleGainRow as Map<SaleGain, string | null> | null;
        if (ownedRows != null && saleGains.some((g) => ownedRows.has(g))) {
          const rest = saleGainCharacters(saleGains.filter((g) => !ownedRows.has(g)), section1202TakenSoFar);
          ownedSaleCharacters = {
            shortTerm: sold.shortTermCapitalGains - rest.shortTermCapitalGains,
            longTerm: sold.longTermCapitalGains - rest.longTermCapitalGains,
            section1202Gain: sold.section1202Gain - rest.section1202Gain,
            section1202ExcludedGain: sold.section1202ExcludedGain - rest.section1202ExcludedGain,
          };
          ownedSaleGainByRow = new Map();
          for (const g of saleGains) {
            const id = ownedRows.get(g);
            if (id === undefined) continue;
            ownedSaleGainByRow.set(id, (ownedSaleGainByRow.get(id) ?? 0) + Math.max(0, g.gain));
          }
        }

        const datable =
          stateMoves.length === 0
            ? saleGains
            : saleGains.map((g) =>
                g.installment == null
                  ? g
                  : {
                      ...g,
                      residenceMonth: installmentResidenceMonth(
                        taxConfig,
                        stateMoves,
                        g.installment.saleMonthIndex,
                        g.installment.receivedMonthIndex,
                      ).month,
                    },
              );
        yearSaleDated = datedSaleGains(datable, sold.taxableBySale);
        taxIncome.shortTermCapitalGains += sold.shortTermCapitalGains;
        taxIncome.longTermCapitalGains += sold.longTermCapitalGains;
        if (sold.section1202Gain > 0) taxIncome.section1202Gain = (taxIncome.section1202Gain ?? 0) + sold.section1202Gain;
        if (sold.section1202ExcludedGain > 0) {
          taxIncome.section1202ExcludedGain = (taxIncome.section1202ExcludedGain ?? 0) + sold.section1202ExcludedGain;
        }
        section1202TakenSoFar += sold.section1202Taken;

        admitSaleLosses(taxIncome, saleLossesOf(saleGains, input.equityLots));
      }
    }

    if (yearIsoDisposed.length > 0) {
      let pay = 0;
      let adjustment = 0;
      let reversal = 0;
      for (const d of yearIsoDisposed) {
        pay += d.pay;
        adjustment += d.amtDispositionAdjustment;
        reversal += d.isoDispositionAmtReversal;
      }
      if (pay > 0) taxIncome.nonFicaCompensation = (taxIncome.nonFicaCompensation ?? 0) + pay;
      if (adjustment !== 0) taxIncome.amtDispositionAdjustment = (taxIncome.amtDispositionAdjustment ?? 0) + adjustment;
      if (reversal !== 0) taxIncome.isoDispositionAmtReversal = (taxIncome.isoDispositionAmtReversal ?? 0) + reversal;
    }

    if (yearExchangeAmtAdjustment !== 0) {
      taxIncome.amtDispositionAdjustment = (taxIncome.amtDispositionAdjustment ?? 0) + yearExchangeAmtAdjustment;
    }

    if (taxConfig != null && input.equityLots != null) {
      const yearSourcedPay: SourcedPayLine[] = [];
      for (const e of milestoneYearEffects) {
        for (const t of e.typedIncome) {
          // Landing pass — a tender's pay part names its lot through `sourcedAs`.
          const lotId = t.equityLotId ?? t.sourcedAs?.equityLotId;
          const lot = lotId != null ? input.equityLots[lotId] : undefined;
          if (t.pay == null || lot == null || !(t.amount > 0)) continue;
          yearSourcedPay.push(
            sourcedPayLineOf(lot, {
              amount: t.amount,
              monthIndex: t.pay.monthIndex,
              cashedOut: t.pay.cash === "PAID",
              ...(t.sourcedAs != null ? { kind: t.sourcedAs.kind } : {}),
            }),
          );
        }
      }
      if (yearSourcedPay.length > 0) taxIncome.sourcedPay = yearSourcedPay;
    }

    // LANDING PASS — each SALE's gain is DATED by its sale month, so the residence that month
    // taxes it — at its own FEDERALLY TAXABLE gain, after its §1202 exclusion; a state that
    // adds the exclusion back takes it through Step 7's add-back, never through the dated
    // amount.
    const residencyOpened: YearResidency | null =
      taxConfig == null ? null : residencyForYear(taxConfig, stateMoves, year);
    const openResidency: YearResidency | null =
      residencyOpened == null || yearSaleDated.length === 0
        ? residencyOpened
        : {
            ...residencyOpened,
            datedGains: [
              ...(residencyOpened.datedGains ?? []),
              ...yearSaleDated,
            ],
          };
    const yearResidency: YearResidency | null =
      openResidency == null || !isMoveYear(openResidency)
        ? openResidency
        : {
            ...openResidency,
            moveMonth:
              computeHouseholdTax(
                { ...taxIncome, residency: openResidency },
                yearBasis!,
                taxConfig!.stateCode,
                year,
                undefined,
                taxConfig!.cityCode,
              ).residency?.moveMonth ?? "NEW",
          };

    if (yearResidency !== openResidency) tallyEngineWork("taxComputations");
    let yearResidencyOutcome: ResidencyOutcome | null = null;

    let yearEquitySourcing: SourcedPayOutcome | null = null;
    let totalTax = 0;
    let federalTax = 0;
    let stateTax = 0;
    let ficaTax = 0;

    let federalReturn: FederalReturnTax = NO_FEDERAL_RETURN;
    let effectiveTotalRate = 0;

    let adjustedGrossIncome: number | null = null;

    /** The one tax call. */
    const taxOf = (income: TaxableIncome) => {
      tallyEngineWork("taxComputations");
      if (yearBasis!.filingUnit != null) {
        const both = computeHouseholdTaxReturns(
          yearResidency == null ? income : { ...income, residency: yearResidency },
          yearBasis!,
          taxConfig!.stateCode,
          year,
          undefined,
          taxConfig!.cityCode,
        );
        const byMember = new Map<string, number>();
        for (const r of both.returns) for (const id of r.filers) byMember.set(id, r.result.agi);
        returnAgiByMember.set(both.result, byMember);
        return both.result;
      }
      return computeHouseholdTax(

        yearResidency == null ? income : { ...income, residency: yearResidency },

        yearBasis!,
        taxConfig!.stateCode,
        year,
        undefined,
        taxConfig!.cityCode,
      );
    };

    /** Publish one tax result as the year's reported tax figures. */
    const applyTaxResult = (r: ReturnType<typeof taxOf>): number => {
      yearAmt = r.amt;
      yearAgi = r.agi;
      yearAgiByMember = returnAgiByMember.get(r) ?? null;
      yearCapitalLoss = r.capitalLoss ?? null;
      totalTax = r.totalTax;
      federalTax = r.federalIncomeTax;
      stateTax = r.stateTax;
      // Form 8959 Part II is not in `r.ficaTax` (it is never withheld); it
      // joins the SE tax here so this bucket still folds ALL the Additional Medicare tax.
      ficaTax = r.ficaTax + r.additionalMedicareParts.selfEmployment + r.selfEmploymentTax + r.niit;

      federalReturn = { totalTax: r.federalTotalTax, additionalMedicareTax: r.additionalMedicareParts.wages, withheldOnPay: NO_PAY_WITHHOLDING };
      effectiveTotalRate = r.effectiveTotalRate;
      adjustedGrossIncome = r.agi;
      yearResidencyOutcome = r.residency ?? null;
      yearEquitySourcing = r.equitySourcing ?? null;
      return r.totalTax;
    };
    /** Recompute every reported tax figure from the current `taxIncome`. */
    const recomputeTax = (): number => (taxConfig ? applyTaxResult(taxOf(taxIncome)) : 0);

    /**
     * One gross-up, shared by both taxable draws — see `GROSS_UP_MAX_PASSES`.
     *
     * `net` is the after-tax dollars the year still needs. `incomeShare` is how much of each
     * drawn dollar is income: 1 for a tax-deferred distribution, 1 − basisRatio for a
     * brokerage sale. `probe` returns the household's TOTAL tax with `added` more dollars of
     * that particular income type, so the marginal rate is measured under this household's
     * real brackets, phase-ins, NIIT and state rules rather than looked up.
     */
    const grossUpDraw = (
      net: number,
      incomeShare: number,
      probe: (added: number) => number,
    ): number => {
      if (!taxConfig || incomeShare <= 0 || net <= 0) return net;
      let gross = net;
      for (let pass = 0; pass < GROSS_UP_MAX_PASSES; pass++) {
        const income = gross * incomeShare;
        if (income <= 0) break;

        const marginal = Math.min(
          0.9,
          Math.max(0, (probe(income) - totalTax) / income),
        );
        const next = net / (1 - incomeShare * marginal);
        if (!(next > gross + GROSS_UP_TOLERANCE)) return Math.max(gross, next);
        gross = next;
      }
      return gross;
    };

    // ── Realised investment income (dividends, coupons, interest) ───────────
    const estimatedDividends = taxablePool * dividendYieldByYear[allocIdx];

    // ── A reinvested dividend that was taxed is basis ─────────────────────
    //
    // The pool grows at a TOTAL return, which includes the distribution, and this block treats
    // that slice as income without removing it from the pool. That is only coherent as "the
    // dividend is reinvested" — and a reinvested dividend the household has already paid tax
    // on is basis, exactly like a contribution.
    taxableBasis += estimatedDividends;

    let buyerStock: { value: number; basis: number } | null = null;
    if (yearExchanges.length > 0) {
      const value = yearExchanges.reduce((s, e) => s + e.stockValue, 0);
      const basis = yearExchanges.reduce((s, e) => s + e.outcome.newBasis, 0);
      if (value > 0) {
        taxablePool += value;
        taxableBasis += basis;
        currentInvestmentAssets += value;
        currentAssets += value;
        buyerStock = { value, basis };
      }
    }

    if (taxConfig) {
      // ── The qualified share ────────────────────────────────────────────────
      const qualifiedShare = qualifiedShareByYear[allocIdx];
      taxIncome.qualifiedDividends =
        (taxIncome.qualifiedDividends ?? 0) + estimatedDividends * qualifiedShare;
      taxIncome.investmentIncome += estimatedDividends * (1 - qualifiedShare);

      recomputeTax();
    }

    if (payWithholding.delivered.length > 0) {
      const unanswered = payWithholding.delivered.filter((d) => d.answer === "UNANSWERED");
      let unansweredIncomeTax = 0;
      if (unanswered.length > 0) {
        const outByEarner = new Map<EarnerIncome, number>();
        let out = 0;
        for (const d of unanswered) {
          out += d.entry.amount;
          const earner = earnerByMember.get(d.entry.earnerKey!);
          if (earner != null) outByEarner.set(earner, (outByEarner.get(earner) ?? 0) + d.entry.amount);
        }
        const without = taxOf({
          ...taxIncome,
          w2Wages: taxIncome.w2Wages - out,
          earners: (taxIncome.earners ?? []).map((e) =>
            outByEarner.has(e) ? { ...e, w2Wages: e.w2Wages - outByEarner.get(e)! } : e,
          ),
        });
        unansweredIncomeTax =
          federalReturn.totalTax - federalReturn.additionalMedicareTax -
          (without.federalTotalTax - without.additionalMedicareParts.wages);
      }
      const credit = deliveredPayCreditOf(payWithholding.delivered, unansweredIncomeTax);
      for (const { ms, typedIncome: typed } of milestoneYearEffects) {
        let rowCredit = 0;
        for (const t of typed) rowCredit += credit.get(t) ?? 0;
        if (rowCredit === 0) continue;
        grossIncome += rowCredit;
        // Its own kind : tax paid in shares, never income on a lens.
        incomeBySource.push({ label: ms.name, memberId: null, amount: rowCredit, kind: "withholding_credit" });
      }
    }

    // ── Debt service ────────────────────────────────────────────────────────
    //
    // Stepped MONTHLY, because interest on a falling balance is not the same as interest on
    // the year-open balance.
    let debtService = 0;
    let debtInterest = 0;
    // The untouched path is gated on both kinds of extra.
    if (debtExtraMonthly <= 0 && debtExtraByLoan.size === 0) {
      // The untouched path, and the branch is load-bearing — the same contract
      // `isConstantPath` carries for the allocation.
      for (const d of amortising) {
        for (let m = 0; m < 12; m++) {
          if (!inService(d, year * 12 + m)) continue;

          liabilitiesSplitOut += splitLoanAt(d, year * 12 + m);

          const paidOff = retireAtPayoff(d, year * 12 + m);
          if (paidOff > 0) {
            const kept = keptAfterMonth(year * 12 + m);
            debtService += paidOff * kept;
            liabilitiesSplitOut += paidOff * (1 - kept);

            creditSalePayoff(saleRows, unusedSaleProceeds, d.payoffMilestoneId, paidOff * kept);
          }
          if (d.balance <= 0) break;
          const interest = d.balance * d.monthlyRate;
          const payment = Math.min(d.monthlyPayment, d.balance + interest);
          d.balance = d.balance + interest - payment;
          if (d.balance < 0.01) d.balance = 0; // retire it rather than trail cents
          debtService += payment;
          debtInterest += interest;
        }
      }
    } else {
      // ── The avalanche path ───────────────────────────────
      //
      // Month-outer, because an extra payment is a MONTHLY decision that has to
      // know which debts are still alive this month. Within each month:
      //   1. every debt accrues interest and takes its scheduled payment
      //   2. the extra goes to the highest-rate debt still standing
      //   3. what is left of the extra after retiring one cascades to the next
      //
      // The freed scheduled payment is not rolled into the extra.
      for (let m = 0; m < 12; m++) {
        for (const d of payoffOrder) {
          if (!inService(d, year * 12 + m)) continue;

          liabilitiesSplitOut += splitLoanAt(d, year * 12 + m);

          const paidOff = retireAtPayoff(d, year * 12 + m);
          if (paidOff > 0) {
            const kept = keptAfterMonth(year * 12 + m);
            debtService += paidOff * kept;
            liabilitiesSplitOut += paidOff * (1 - kept);

            creditSalePayoff(saleRows, unusedSaleProceeds, d.payoffMilestoneId, paidOff * kept);
          }
          if (d.balance <= 0) continue;
          const interest = d.balance * d.monthlyRate;
          const payment = Math.min(d.monthlyPayment, d.balance + interest);
          d.balance = d.balance + interest - payment;
          if (d.balance < 0.01) d.balance = 0;
          debtService += payment;
          debtInterest += interest;
        }
        // AIMED FIRST. Money a household pointed at a named loan goes to that loan and nowhere
        // else; what it cannot absorb this month is NOT redistributed, because the household
        // aimed it.
        if (debtExtraByLoan.size > 0) {
          for (const d of payoffOrder) {
            const aimed = debtExtraByLoan.get(d.id);
            if (aimed == null || d.balance <= 0) continue;
            const applied = Math.min(aimed, d.balance);
            d.balance -= applied;
            if (d.balance < 0.01) d.balance = 0;
            debtService += applied;
          }
        }
        let extra = debtExtraMonthly;
        for (const d of payoffOrder) {
          if (extra <= 0) break;
          if (d.balance <= 0) continue;
          // Principal only — the interest for this month has already accrued and been paid
          // above, so an extra dollar buys a dollar of balance.
          const applied = Math.min(extra, d.balance);
          d.balance -= applied;
          if (d.balance < 0.01) d.balance = 0;
          extra -= applied;
          debtService += applied;
        }
      }
    }

    let ridingPaidOff = 0;
    for (const p of ridingPayoffs) {
      if (Math.floor(p.monthIndex / 12) !== year) continue;
      const paid = Math.min(p.balance, staticLiabilities);
      if (!(paid > 0)) continue;
      staticLiabilities -= paid;
      ridingPaidOff += paid;
      debtService += paid;
      creditSalePayoff(saleRows, unusedSaleProceeds, p.milestoneId, paid);
    }
    currentLiabilities =
      staticLiabilities + amortising.reduce((s2, d) => s2 + d.balance, 0);

    // `liabilitiesTaken`'S loan half — A later loan's principal, in the YEAR the ledger
    // activates it. Read from `activatedAtMonthIndex`, which `inService` writes in the SAME
    // month it puts the principal on the books — so this half and the balance that
    // `totalLiabilities` carries cannot land in different years. Its start month is NOT the
    // same thing: a financed goal dated before the plan's first month (a home bought last
    // June, not yet marked done) is activated AT month 0, and keying on
    // `floor(startsAtMonthIndex / 12)` dropped that principal from every year while the
    // balance appeared in year one — I-2 off by the whole loan, the ledger permanently untied.
    // A loan the household holds today never activates — it opened the plan already on the
    // books, in `snapshot.totalLiabilities`.
    let liabilitiesTakenFromLoans = 0;
    for (const d of amortising) {
      if (d.activatedAtMonthIndex == null) continue;
      if (Math.floor(d.activatedAtMonthIndex / 12) !== year) continue;
      liabilitiesTakenFromLoans += d.principal;
      // Attributed to the goal that took the loan on — `GoalYearEffect`'s own `milestoneId ??
      // null`.
      bumpGoalEffect(goalEffectsByMs, d.milestoneId, { liabilityTaken: d.principal });
    }

    const liabilitiesTaken =
      liabilitiesTakenFromLoans + (staticLiabilities + ridingPaidOff - staticLiabilitiesAtYearStart);
    /** `debtService − debtInterest` — published so no consumer subtracts it itself. */
    const principalRepaid = debtService - debtInterest;
    // The year's goal effects, frozen — every empty year shares `EMPTY_GOAL_EFFECTS` rather
    // than allocating a fresh array, so the Monte Carlo path's per-year allocation stays flat.
    // `goalEffectsByMs` is already shaped as `GoalYearEffect[]` — no reshape.
    if (assetsSplitOut !== 0 || liabilitiesSplitOut !== 0) {
      const yearSplits = splits.filter((sp) => Math.floor(sp.monthIndex / 12) === year);
      const totalShare = yearSplits.reduce((acc, sp) => acc + sp.share, 0);
      const net = assetsSplitOut - liabilitiesSplitOut;
      for (const sp of yearSplits) {
        bumpGoalEffect(goalEffectsByMs, sp.milestoneId ?? null, { splitOut: (net * sp.share) / totalShare });
      }
    }

    // Every payment is charged here, and only here. The spending this engine is handed carries
    // no loan service: a payment booked as a transfer never reached it, and one booked as
    // spending is taken out by the producer before it arrives.

    // ── The year's cash need, before any portfolio draw ──────────────────────
    //
    // Everything that has to be paid out of the year, net of one-off windfalls and costs.
    // Income and tax are on the other side of the ledger.
    const cashNeed = totalExpenses + debtService - oneTimeNet;

    // ── Track per-pool withdrawals ──
    const withdrawalByPool: WithdrawalByPool = {
      cash: 0,
      taxable: 0,
      taxDeferred: 0,
      taxExempt: 0,
      total: 0,
    };
    /**
     * Where this year's saving landed, recorded at the landing sites. Not a second allocator
     * and not a re-derivation: every `+=` below sits on the line that moves the pool, so the
     * split cannot describe a different year than the balances do.
     */
    const landedByPool = { cash: 0, taxable: 0, taxDeferred: 0, taxExempt: 0 };
    /** The part of the deficit no pool could cover. See `ProjectionYear.unfundedShortfall`. */
    let unfundedShortfall = 0;
    /** Gain realised on this year's taxable draw. See `ProjectionYear.taxableCapitalGains`. */
    let taxableCapitalGains = 0;

    let afterTaxIncome = 0;
    let netSavings = 0;
    /**
     * E-cash-tax — this year's cash-interest tax charged to the cash pool (published as
     * `cashInterestTax`).
     */
    let yearCashInterestTax = 0;
    /** This year's pre-tax retirement deduction — `ProjectionYear.electiveDeferral`. */
    let electiveDeferral = 0;

    let yearDeferralEarners: DeferralEarner[] | null = null;

    // The pool path is gated on pools, not on `taxConfig`.
    if (hasTaxPools || taxConfig) {
      // The shortfall this year's income, net of pass-1 tax, cannot cover.
      const shortfall = cashNeed + totalTax - grossIncome;
      // E-cash-tax — The cash pool pays Its own interest's tax.
      const withoutCashInterest = (income: TaxableIncome): TaxableIncome => ({
        ...income,
        investmentIncome: income.investmentIncome - cashGrowth,
      });
      const cashInterestTaxed = taxConfig != null && cashGrowth > 0;

      const cashTaxPass1 =
        cashInterestTaxed && shortfall > 0 && shortfall <= cashGrowth ? totalTax - taxOf(withoutCashInterest(taxIncome)).totalTax : 0;
      const savingYear = shortfall <= 0 || shortfall - cashTaxPass1 <= 0;
      /**
       * The year's tax WITHOUT the cash interest's — the tax the savings and the deferral
       * read. Measured exactly before the deferral solve in every saving year with cash
       * interest (the solve's seed; FIX 2); in a deficit year unused.
       */
      let taxBeforeCashInterest = totalTax - cashTaxPass1;
      let taxBeforeCashInterestExact = cashTaxPass1 > 0 || !cashInterestTaxed;

      if (shortfall > 0 && !savingYear) {
        // ── Withdrawal sequencing: cash → taxable → tax-deferred → tax-exempt ─
        //
        // The order is a registered `stated` assumption (`withdrawal_sequence`) and needs no
        // filing status — it is the ordinary drawdown order.
        let remaining = shortfall;

        // 0 · Cash — FIRST, and NOT grossed up.
        //
        // A checking or savings balance is already-taxed money: drawing it realises no gain
        // and creates no income, so there is no tax to gross up for and nothing to add to
        // `taxIncome`. It is the money a household actually spends before it sells anything,
        // which is why it is drawn before the taxable pool rather than after it.
        //
        // No floor, no target. A household that wants an emergency fund left untouched is a
        // policy the engine does not assert — it is registered as `cash_floor` (`advanced`, no
        // write path, "deliberately not modelled"), an honest unknown rather than a guessed
        // number.
        if (remaining > 0 && cashPool > 0) {
          const draw = Math.min(remaining, cashPool);
          cashPool -= draw;
          remaining -= draw;
          withdrawalByPool.cash = draw;
        }

        // 1 · Taxable — GROSSED UP for the CAPITAL GAIN it realises.
        if (remaining > 0 && taxablePool > 0) {
          // Pro-rata, measured on the pool as it stands. Above 1 when the pool is under water;
          // the gain is floored at zero either way.
          const basisRatio = taxableBasis / taxablePool;
          const gainShare = Math.min(1, Math.max(0, 1 - basisRatio));

          const grossNeeded = grossUpDraw(remaining, gainShare, (added) =>
            taxOf({ ...taxIncome, longTermCapitalGains: taxIncome.longTermCapitalGains + added })
              .totalTax,
          );

          const draw = Math.min(grossNeeded, taxablePool);
          // Basis is consumed pro-rata, so the ratio on what is LEFT is unchanged by the draw
          // — which is what makes the next year's gain share correct without re-deriving
          // anything.
          const basisConsumed = Math.min(taxableBasis, draw * basisRatio);
          const gain = Math.max(0, draw - basisConsumed);

          taxablePool -= draw;
          taxableBasis -= basisConsumed;
          withdrawalByPool.taxable = draw;
          taxableCapitalGains = gain;

          if (taxConfig && gain > 0) {
            // ── PASS 2a. The gain is long-term capital gain; tax it. ─────────
            //
            // It is added BEFORE the tax-deferred probe below, deliberately: a 401(k) draw is
            // ordinary income, and ordinary income pushes capital gain up the preferential
            // schedule. Probing the deferred draw against an income that already carries this
            // year's gain is what makes that interaction real rather than assumed away.
            const taxBeforeGain = totalTax;
            taxIncome.longTermCapitalGains += gain;
            remaining += recomputeTax() - taxBeforeGain;
          }
          remaining -= draw;
          if (remaining < 0) remaining = 0;
        }

        // 2 · Tax-deferred — GROSSED UP for the ordinary income it creates.
        //
        // A 401(k) withdrawal is taxable income, and the deficit it is covering is an
        // AFTER-TAX number. Drawing exactly the deficit leaves the household short by the tax
        // on the draw, every year, forever. So the draw is grossed up: to land `R` net dollars
        // at marginal rate `m` the household must withdraw `R / (1 - m)`.
        //
        // `m` is measured as a SECANT: what one more `R` of ordinary income actually costs
        // under this household's real brackets, phase-ins and state rules, rather than a
        // bracket lookup. Erring toward under-drawing is the conservative direction, which is
        // the one this engine takes everywhere.
        if (remaining > 0 && taxDeferredPool > 0) {
          const grossNeeded = grossUpDraw(remaining, 1, (added) =>
            taxOf({ ...taxIncome, pensionIncome: taxIncome.pensionIncome + added }).totalTax,
          );
          const draw = Math.min(grossNeeded, taxDeferredPool);
          taxDeferredPool -= draw;
          withdrawalByPool.taxDeferred = draw;

          if (taxConfig) {
            // ── PASS 2. The draw is ordinary income; tax it. ────────────────
            const taxBeforeDraw = totalTax;
            taxIncome.pensionIncome += draw;
            const taxAfterDraw = recomputeTax();
            // The draw's own tax enlarges the need it was raised to meet.
            remaining += taxAfterDraw - taxBeforeDraw;
          }
          remaining -= draw;
          if (remaining < 0) remaining = 0;
        }

        // 3 · Tax-exempt. A Roth withdrawal is not income and is not grossed up.
        if (remaining > 0 && taxExemptPool > 0) {
          const draw = Math.min(remaining, taxExemptPool);
          taxExemptPool -= draw;
          remaining -= draw;
          withdrawalByPool.taxExempt = draw;
        }

        withdrawalByPool.total =
          withdrawalByPool.cash +
          withdrawalByPool.taxable +
          withdrawalByPool.taxDeferred +
          withdrawalByPool.taxExempt;

        // What is left is not financed.
        unfundedShortfall = remaining < UNFUNDED_DUST_FLOOR ? 0 : remaining;
      }

      // ── Three-pool tracking ── `nonInvestableGrowth` is included here because it is real
      // appreciation on assets the household owns; it is simply not portfolio growth, which is
      // why it is not folded into `investmentGrowth`.
      //
      // `totalTax` here is the FINAL figure — pass 2, including the tax on the tax-deferred
      // draw. That is the whole point of moving the withdrawal above this line.
      //
      // …Except in a saving YEAR, where the deferral moves it one last time. The share of this
      // year's savings that lands in the tax-deferred pool is a PRE-TAX deferral, so it comes
      // off income-tax wages; a lower tax raises the savings, which raises the deferral. That
      // loop is resolved HERE, in a small fixed point of its own — NOT in the withdrawal
      // gross-up: pass 2 runs only when `shortfall > 0`, and a year with a shortfall saves
      // nothing, so the two are never live in one year. Each pass measures the tax with the
      // previous deduction and re-sizes the deduction from the savings that tax leaves. The
      // map's slope is marginal rate × investedShare × deferred share — well under 1 — so it
      // converges, and it converges from below, bounded by the caps. E-cash-tax: the deferral
      // reads the savings the year's income leaves — before the cash interest's tax, which the
      // cash pool pays (`cashTaxPass1 = 0` → the probes are the year's own). The solve's SEED
      // is the exact no-cash tax at D = 0: `g(D) = F(tax(D)) − D` reads the no-cash tax, so
      // `prevG = d1` is g(0) only when d1 is measured from it.
      if (cashInterestTaxed && savingYear && !taxBeforeCashInterestExact) {
        taxBeforeCashInterest = taxOf(withoutCashInterest(taxIncome)).totalTax;
        taxBeforeCashInterestExact = true;
      }
      const deferralTaxOf = cashInterestTaxed ? (income: TaxableIncome) => taxOf(withoutCashInterest(income)) : taxOf;
      if (taxConfig && grossIncome - taxBeforeCashInterest - cashNeed > 0) {
        const pools0 = taxablePool + taxDeferredPool + taxExemptPool;
        const deferredShare = pools0 > 0 ? taxDeferredPool / pools0 : 0;
        if (deferredShare > 0) {
          yearDeferralEarners ??= deferralEarnersFor(members, i, earnerByMember, grossW2ByMember);
          const deferral: DeferralYear = {
            grossIncome,
            cashNeed,
            investedShare,
            deferredShare,
            holdings: snapshot.taxDeferredHoldings,
            earners: yearDeferralEarners,
            year,
            inflationRate: assumptions.inflationRate,
          };
          const t0 = taxBeforeCashInterest;
          const d1 = deductionAt(deferral, t0);
          if (d1 > 0) {
            // Solved by secant on g(D) = F(D) − D, not by plain iteration. F(D) is the
            // deduction the savings left by tax(D) make; each tax call buys a point on g, and
            // the secant through the last two converges in one or two calls where the plain
            // map needed five or six. At the caps F is flat and g(d1) = 0: one call.
            let r = deferralTaxOf({ ...taxIncome, electiveDeferrals: d1 });
            let deduction = d1;
            let prevD = 0;
            let prevG = d1; // g(0) = F(t0) − 0
            for (let pass = 0; pass < DEFERRAL_MAX_PASSES; pass++) {
              const g = deductionAt(deferral, r.totalTax) - deduction;
              if (Math.abs(g) < GROSS_UP_TOLERANCE) break;
              const slope = (g - prevG) / (deduction - prevD);
              const next =
                Number.isFinite(slope) && slope < 0 ? deduction - g / slope : deduction + g;
              prevD = deduction;
              prevG = g;
              deduction = Math.max(0, next);
              r = deferralTaxOf({ ...taxIncome, electiveDeferrals: deduction });
            }
            if (deduction > 0) {
              taxIncome.electiveDeferrals = deduction;

              if (cashInterestTaxed) {
                taxBeforeCashInterest = r.totalTax;
                taxBeforeCashInterestExact = true;
                recomputeTax();
              } else {
                applyTaxResult(r);
              }
              electiveDeferral = deduction;
            }
          }
        }
      }
      afterTaxIncome = grossIncome - totalTax;
      netSavings = afterTaxIncome - cashNeed;
      // A gap the pools cannot fund is reported, never taken out of the HOUSE. The total
      // receives only the FUNDED part of the year: on a deficit `netSavings` is the whole gap,
      // the pools above paid `−netSavings − unfundedShortfall` of it, and the rest is
      // published as `unfundedShortfall`.
      currentAssets +=
        netSavings + unfundedShortfall + investmentGrowth + nonInvestableGrowth + cashGrowth;

      // E-cash-tax — the cash interest's tax, charged to the cash pool (see `cashTaxPass1`).
      // The savings from INCOME are `netSavings` before that tax; they split as they always
      // did, and the cash pool's share carries the tax: `toCash = fromIncome × (1 −
      // investedShare) − cashTax` (it can be negative — the cash pool paying for its own
      // interest — and never exceeds the interest, which the pool already holds). `cashTax =
      // 0` → `fromIncome = netSavings` and the split is the one it always was, to the bit.
      const cashTax = cashInterestTaxed && savingYear ? Math.max(0, totalTax - taxBeforeCashInterest) : 0;
      yearCashInterestTax = cashTax;
      const fromIncome = netSavings + cashTax;
      if (fromIncome > 0 || cashTax > 0) {
        // ── The other 40% ────────────────────────────────────────────────────
        const toCash = Math.max(0, fromIncome) * (1 - investedShare) - cashTax;
        cashPool += toCash;
        landedByPool.cash += toCash;

        // ── Where this year's investable savings land ────────────────────────
        const investableSavings = Math.max(0, fromIncome) * investedShare;
        const priorTotal = taxablePool + taxDeferredPool + taxExemptPool;
        if (priorTotal > 0) {
          const requestedDeferred = investableSavings * (taxDeferredPool / priorTotal);
          const deferral = taxConfig
            ? allocateElectiveDeferral(
                requestedDeferred,
                snapshot.taxDeferredHoldings,
                (yearDeferralEarners ??= deferralEarnersFor(members, i, earnerByMember, grossW2ByMember)),
                year,
                assumptions.inflationRate,
              )
            : null;
          const toDeferred = deferral == null ? requestedDeferred : deferral.landedDeferred;

          const requestedExempt = investableSavings * (taxExemptPool / priorTotal);
          const toExempt = taxConfig
            ? allocateRothContribution({
                requested: requestedExempt,
                holdings: snapshot.taxExemptHoldings,
                earners: (yearDeferralEarners ??= deferralEarnersFor(members, i, earnerByMember, grossW2ByMember)),
                year,
                inflationRate: assumptions.inflationRate,
                filingStatus: yearFilingStatus,
                magi: yearAgi,
                magiByMember: yearAgiByMember,
                usedByEarner: deferral?.landedByEarner,
              }).landedExempt
            : requestedExempt;
          const toTaxable =
            investableSavings * (taxablePool / priorTotal) +
            (requestedDeferred - toDeferred) +
            (requestedExempt - toExempt);
          taxablePool += toTaxable;
          taxableBasis += toTaxable;
          taxDeferredPool += toDeferred;
          taxExemptPool += toExempt;
          landedByPool.taxable += toTaxable;
          landedByPool.taxDeferred += toDeferred;
          landedByPool.taxExempt += toExempt;
        } else {
          taxablePool += investableSavings;
          taxableBasis += investableSavings;
          landedByPool.taxable += investableSavings;
        }
      }
      currentInvestmentAssets = taxablePool + taxDeferredPool + taxExemptPool;
      if (currentInvestmentAssets < 0) currentInvestmentAssets = 0;
    } else {
      // ── Single-pool path: no split was supplied AND no tax config ──
      afterTaxIncome = grossIncome - totalTax;
      netSavings = afterTaxIncome - cashNeed;
      currentAssets += netSavings + investmentGrowth + nonInvestableGrowth + cashGrowth;

      if (netSavings >= 0) {
        const singleToInvest = netSavings * investedShare;
        currentInvestmentAssets += singleToInvest + investmentGrowth;
        // This branch collapses to ONE pool and the engine calls it taxable (`taxablePool =
        // currentInvestmentAssets` at the foot of the branch), so that is where the landing is
        // recorded. Nothing is invented.
        landedByPool.taxable += singleToInvest;
        // Same rule as the three-pool path: the contribution is basis, the growth is not. No
        // tax is computed on this branch (it is reachable only without a tax config), so
        // nothing is taxed either way — but the reported basis must still be an honest number
        // rather than a stale one.
        taxableBasis += netSavings * investedShare;

        const singleToCash = netSavings * (1 - investedShare);
        cashPool += singleToCash;
        landedByPool.cash += singleToCash;
      } else {
        const cashDraw = Math.min(-netSavings, cashPool);
        cashPool -= cashDraw;
        withdrawalByPool.cash = cashDraw;
        const deficit = -netSavings - cashDraw;
        const available = Math.max(0, currentInvestmentAssets + investmentGrowth);
        const draw = Math.min(deficit, available);
        // Pro-rata, exactly as on the three-pool path. The gain is not TAXED here — this
        // branch runs only without a tax config, so there is no schedule to tax it under — but
        // it is still recognised and reported, so the two paths cannot disagree about what a
        // draw did to the basis.
        const singleRatio = available > 0 ? taxableBasis / available : 1;
        const singleBasisConsumed = Math.min(taxableBasis, draw * singleRatio);
        taxableBasis -= singleBasisConsumed;
        taxableCapitalGains = Math.max(0, draw - singleBasisConsumed);
        currentInvestmentAssets = available - draw;
        withdrawalByPool.taxable = draw;
        withdrawalByPool.total = cashDraw + draw;
        // Not pushed into `incomeBySource` — see the three-pool path above.
        unfundedShortfall = deficit - draw;

        currentAssets += unfundedShortfall;
      }
      if (currentInvestmentAssets < 0) currentInvestmentAssets = 0;
      taxablePool = currentInvestmentAssets;
      taxDeferredPool = 0;
      taxExemptPool = 0;
    }

    // ── The floor under total assets ─────────────────────────────────────────
    //
    // A household cannot own negative assets.
    if (currentAssets < 0) currentAssets = 0;
    // Cash floors at zero like every other pool (arithmetic dust after a draw that emptied
    // it).
    if (cashPool < 0) cashPool = 0;
    // The non-investable half cannot exceed what is left of the total, or it would keep
    // compounding inflation onto a house that has been consumed. Cash is subtracted here too:
    // it is part of the total and it is not the house, so the identity `total = cash +
    // investable + non-investable` holds on every row.
    const investablePoolTotal = taxablePool + taxDeferredPool + taxExemptPool;
    if (nonInvestableAssets > currentAssets - investablePoolTotal - cashPool) {
      nonInvestableAssets = Math.max(0, currentAssets - investablePoolTotal - cashPool);
    }
    // And cash yields to the floored total the same way the house does.
    if (cashPool > currentAssets - investablePoolTotal) {
      cashPool = Math.max(0, currentAssets - investablePoolTotal);
    }

    // Floor pools at 0
    if (taxablePool < 0) taxablePool = 0;
    if (taxDeferredPool < 0) taxDeferredPool = 0;
    if (taxExemptPool < 0) taxExemptPool = 0;

    // The basis cannot outlive the pool it is the basis OF. It is deliberately NOT clamped to
    // the pool from above: a pool worth less than what was paid for it is an honest position,
    // and clamping it would silently manufacture a gain the next time the pool recovers.
    if (taxablePool <= 0 || taxableBasis < 0) taxableBasis = 0;

    const creditAvailable = minimumTaxCredit;
    // (assigned inside `applyTaxResult`, a closure — the cast undoes TS's `null` narrowing)
    const finalAmt = yearAmt as AMTResultWithCredit | null;
    if (finalAmt != null) minimumTaxCredit = carryMinimumTaxCredit(minimumTaxCredit, finalAmt);
    const isoAmt: ProjectionIsoAmtYear | null =
      yearBargainElement > 0 || creditAvailable > 0 || minimumTaxCredit > 0
        ? {
            bargainElement: yearBargainElement,
            creditAvailable,
            creditUsed: finalAmt?.creditUsed ?? 0,
            creditGenerated: finalAmt?.creditGenerated ?? 0,
            creditCarried: minimumTaxCredit,
          }
        : null;

    const capitalLossIn = capitalLossCarry;
    // (assigned inside `applyTaxResult`, a closure — the cast undoes TS's `null` narrowing)
    const finalCapitalLoss = yearCapitalLoss as CapitalLossResult | null;
    if (taxConfig) capitalLossCarry = finalCapitalLoss?.carryforward ?? NO_CAPITAL_LOSS_CARRY;
    const capitalLossYear: ProjectionCapitalLossYear | null =
      finalCapitalLoss == null
        ? null
        : {
            carriedIn: capitalLossIn,
            realisedShortTerm: finalCapitalLoss.netting.realisedShortTerm,
            realisedLongTerm: finalCapitalLoss.netting.realisedLongTerm,
            section1244Ordinary: finalCapitalLoss.netting.section1244OrdinaryLoss,
            allowedAgainstOrdinary: finalCapitalLoss.netting.allowedLoss,
            carriedOut: capitalLossCarry,
            said: [
              ...finalCapitalLoss.said,
              ...(hasCapitalLossCarry(capitalLossCarry) ? [LOSS_SAID.carriedForward] : []),
              ...(finalCapitalLoss.netting.section1244OrdinaryLoss > 0 && (adjustedGrossIncome ?? 0) < 0
                ? [LOSS_SAID.ordinaryLossBeyondIncomeNotComputed]
                : []),
            ],
          };

    // Keep the reported total in step with the pools after flooring. Gated on `hasTaxPools`
    // for the same reason as everything else in this block: the single-pool path already set
    // them equal.
    if (hasTaxPools || taxConfig) {
      currentInvestmentAssets = taxablePool + taxDeferredPool + taxExemptPool;
    }

    const netWorth = currentAssets - currentLiabilities;

    // ── The year's outflow, in four slices ───────────────────
    //
    // Every term is READ off an accumulator this iteration already holds.
    const expensesByKind: ExpensesByKind = {
      living: totalExpenses - goalsOngoingExpense,
      goals: goalsOngoingExpense + oneTimeCost,
      debtPayments: debtService,
      taxes: totalTax,
    };

    // The sale's own tax is paid from the sale. In a year an owned-share sale realised a gain:
    // the year's tax less the same year's tax without those gains (two pure calls of the one
    // tax closure, on the year's FINAL income — only in such a year), split over the selling
    // rows by their gains, and paid from each row's unused proceeds like its payoff. A loss on
    // the sale is left in the year's tax (the term is floored at 0 — named).
    if (ownedSaleCharacters != null && ownedSaleGainByRow != null && taxConfig) {
      const d = ownedSaleCharacters;
      const without: TaxableIncome = {
        ...taxIncome,
        shortTermCapitalGains: taxIncome.shortTermCapitalGains - d.shortTerm,
        longTermCapitalGains: taxIncome.longTermCapitalGains - d.longTerm,
        ...(d.section1202Gain !== 0 ? { section1202Gain: (taxIncome.section1202Gain ?? 0) - d.section1202Gain } : {}),
        ...(d.section1202ExcludedGain !== 0
          ? { section1202ExcludedGain: (taxIncome.section1202ExcludedGain ?? 0) - d.section1202ExcludedGain }
          : {}),
      };
      const saleTax = Math.max(0, taxOf(taxIncome).totalTax - taxOf(without).totalTax);
      let gainTotal = 0;
      for (const g of ownedSaleGainByRow.values()) gainTotal += g;
      if (saleTax > 0 && gainTotal > 0) {
        for (const [id, g] of ownedSaleGainByRow) creditSalePayoff(saleRows, unusedSaleProceeds, id, (saleTax * g) / gainTotal, "tax");
      }
    }
    // What the year's sales turned into cash — per sale row, its proceeds this year and what
    // its proceeds paid at closing this year, to the row and to the year. All three `0` with
    // no sale.
    let saleProceeds = 0;
    let paidFromSale = 0;
    for (const r of saleRows) {
      saleProceeds += r.proceeds;
      paidFromSale += r.paid;
      bumpGoalEffect(goalEffectsByMs, r.milestoneId, {
        ...(r.proceeds !== 0 ? { saleProceeds: r.proceeds } : {}),
        ...(r.paid !== 0 ? { paidFromSale: r.paid } : {}),
        ...(r.payoff !== 0 ? { payoffAtClosing: r.payoff } : {}),
        ...(r.tax !== 0 ? { taxFromSale: r.tax } : {}),
        ...(r.proceeds - r.paid !== 0 ? { fromSale: r.proceeds - r.paid } : {}),
      });
    }

    const keptVestRows = keptVestSaleRows as Set<string | null> | null;
    if (keptVestRows != null) for (const id of keptVestRows) bumpGoalEffect(goalEffectsByMs, id, { saleTaxNotComputed: true });
    const fromSale = saleProceeds - paidFromSale;
    const goalEffects: readonly GoalYearEffect[] =
      goalEffectsByMs.length === 0 ? EMPTY_GOAL_EFFECTS : goalEffectsByMs;

    // ── What the household kept, and on which side of the rule ──────
    const saved =
      grossIncome +
      oneTimeWindfall -
      rmdAmount -
      (expensesByKind.living +
        expensesByKind.goals +
        expensesByKind.debtPayments +
        expensesByKind.taxes) -
      fromSale;

    // The NET flow per pool. A transfer between the household's own pools — which is what an
    // un-spent RMD is — cancels here instead of appearing as both a deposit and a withdrawal.
    // See `ProjectionYear.savedByDestination` for why the RMD is charged against tax-deferred
    // rather than apportioned, and for the three identities this shape has to satisfy.
    const netByPool = {
      cash: landedByPool.cash - withdrawalByPool.cash,
      taxable: landedByPool.taxable - withdrawalByPool.taxable,
      taxDeferred: landedByPool.taxDeferred - withdrawalByPool.taxDeferred - rmdAmount,
      taxExempt: landedByPool.taxExempt - withdrawalByPool.taxExempt,
    };
    const savedByDestination: SavedByPool = {
      cash: Math.max(0, netByPool.cash),
      taxable: Math.max(0, netByPool.taxable),
      taxDeferred: Math.max(0, netByPool.taxDeferred),
      taxExempt: Math.max(0, netByPool.taxExempt),
    };
    const drawnByPool: SavedByPool = {
      cash: Math.max(0, -netByPool.cash),
      taxable: Math.max(0, -netByPool.taxable),
      taxDeferred: Math.max(0, -netByPool.taxDeferred),
      taxExempt: Math.max(0, -netByPool.taxExempt),
    };

    years.push({
      year,
      age,
      grossIncome,
      totalExpenses,
      netSavings,
      totalAssets: currentAssets,
      totalLiabilities: currentLiabilities,
      netWorth,
      investmentAssets: currentInvestmentAssets,
      cashAssets: cashPool,
      investmentGrowth,
      // The rate the growth above actually used — the sampled path's when the Monte Carlo
      // supplied one, the deterministic blend for this year's allocation otherwise. See
      // `ProjectionYear.appliedReturn`.
      appliedReturn: yearReturn,
      debtService,
      debtInterest,
      // The ledger's own balances, snapshot at YEAR end.
      //
      // A new object per loan per YEAR, and that is load-bearing. `amortising[]` is MUTATED in
      // place by the servicing block above, so pushing the entries themselves would give all
      // sixty rows one array of objects holding the LAST year's balances — a defect that reads
      // as "every loan is paid off in year one" and that no total-level identity could see,
      // because `totalLiabilities` is accumulated separately and would still be right.
      debtByLoan: amortising.map((d) => ({ id: d.id, label: d.label, balance: d.balance })),
      cumulativeInflation,
      expensesByKind,
      oneTimeCost,
      saved,
      saleProceeds,
      paidFromSale,
      fromSale,
      savedByDestination,
      drawnByPool,
      incomeBySource,
      withdrawalByPool,
      unfundedShortfall,
      afterTaxIncome,
      federalTax,
      stateTax,
      ficaTax,
      totalTax,

      federalReturn: { ...federalReturn, withheldOnPay: payWithholding.totals },
      effectiveTotalRate,
      taxableAccountBalance: taxablePool,
      taxableCostBasis: taxableBasis,
      taxableCapitalGains,
      taxDeferredAccountBalance: taxDeferredPool,
      taxExemptAccountBalance: taxExemptPool,
      rmdAmount,
      electiveDeferral,
      cashGrowth,
      cashInterestTax: yearCashInterestTax,
      nonInvestableGrowth,
      assetChange: appliedAssetChange,
      liabilitiesTaken,
      principalRepaid,
      assetsSplitOut,
      liabilitiesSplitOut,
      netWorthSplitOut: assetsSplitOut - liabilitiesSplitOut + oneOffSplitOut,
      adjustedGrossIncome,
      filingStatus: yearFilingStatus,

      ...(capitalLossYear != null ? { capitalLoss: capitalLossYear } : {}),

      ...(isoAmt != null ? { isoAmt } : {}),
      ...(yearResidencyOutcome != null ? { residency: yearResidencyOutcome } : {}),

      ...(yearEquitySourcing != null ? { equitySourcing: yearEquitySourcing } : {}),

      ...(buyerStock != null ? { buyerStock } : {}),
      goalEffects,
    });
  }

  // ── Summary ──
  const retirementYear = primaryAge != null ? currentYear + (retirementAge - primaryAge) : null;
  const retirementYearData = years.find((y) => y.year === retirementYear);

  let peakNetWorth = -Infinity;
  let peakNetWorthYear = currentYear;
  let firstUnfundedYear: number | null = null;

  for (const y of years) {
    if (y.netWorth > peakNetWorth) {
      peakNetWorth = y.netWorth;
      peakNetWorthYear = y.year;
    }
    // Runway is about the money you can spend, not about net worth. See the note on
    // `summary.runwayYears`.
    if (y.unfundedShortfall > 0 && firstUnfundedYear === null) {
      firstUnfundedYear = y.year;
    }
  }

  const endingNetWorth = years.length > 0 ? years[years.length - 1].netWorth : null;

  return {
    years,
    summary: {
      retirementYear,
      retirementAge: retirementAge,
      netWorthAtRetirement: retirementYearData?.netWorth ?? null,
      runwayYears: firstUnfundedYear != null ? firstUnfundedYear - currentYear : null,
      firstUnfundedYear,
      peakNetWorth: years.length > 0 ? peakNetWorth : null,
      peakNetWorthYear: years.length > 0 ? peakNetWorthYear : null,
      endingNetWorth,
    },
    returns,
    completeness,
  };
}

// ── Helpers ──

// ── Income type classification ──

