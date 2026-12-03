import { defaultProjectionAssumptions } from "./projection-defaults.js";
import {
  applyReturnPosture,
  parseReturnPosture,
  POSTURE_GOVERNED_KEYS,
  type ReturnPostureKey,
} from "./return-posture.js";
import { KEEP_WHAT_I_HOLD, type AllocationPlan } from "./glidepath.js";
import type {
  AllocationMixKey,
  AllocationStrategyKey,
} from "./allocation-mixes.js";
import { parseAllocationMix, parseAllocationStrategy } from "./allocation-mixes.js";
import { DEFAULT_DEBT_ORDER, parseDebtOrder, type DebtOrderKey } from "./debt-order.js";
import {
  DEFAULT_EXPENSE_BASIS,
  parseExpenseBasis,
  type ExpenseBasisKey,
} from "./expense-basis.js";
import type { ProjectionAssumptions } from "./projection-engine.js";

export const POSTURE_DERIVED_COLUMNS: ReadonlySet<string> = new Set(
  POSTURE_GOVERNED_KEYS as readonly string[],
);

export interface AssumptionOverrides {
  /** Assumption values, keyed by the `ProjectionAssumptions` FIELD, already in decimal form. */
  readonly assumptions?: Readonly<Partial<ProjectionAssumptions>>;
  /** The posture to run under instead of the stored one. */
  readonly returnPosture?: ReturnPostureKey | null;
  /** The allocation strategy to run under instead of the stored one. */
  readonly allocationStrategy?: AllocationStrategyKey | null;
  /** The named mix to run under instead of the stored one. */
  readonly allocationMix?: AllocationMixKey | null;
  /**
   * What I SPEND, household — annual dollars, laid over the observed trailing-cash-flow
   * average.
   *
   * NOT a `ProjectionAssumptions` field: it replaces `snapshot.currentAnnualSpending`, which
   * the BUILDER assembles.
   */
  readonly currentAnnualSpending?: number | null;
  /** What I pay on my debt, above the scheduled payments — dollars per MONTH. */
  readonly debtExtraMonthly?: number | null;
  /** Which loan that extra reaches first. */
  readonly debtOrder?: DebtOrderKey | null;
  /**
   * Which figure the plan spends — trailing, or the budget.
   *
   * A basis that differs from the stored one drops the stored spending Override for this run.
   */
  readonly expenseBasis?: ExpenseBasisKey | null;
}

export interface StoredAssumptionColumns {
  readonly inflationRate: number;
  readonly ssBenefitReduction: number;
  readonly returnUsLargeCap: number;
  readonly returnUsSmallCap: number;
  readonly returnIntlDeveloped: number;
  readonly returnEmergingMarkets: number;
  readonly returnUsAggregateBonds: number;
  readonly returnRealEstate: number;
  readonly returnCash: number;
  readonly returnListedReits: number;
  readonly retirementSpendingPct: number;
  readonly spendingGrowthRate: number;
  readonly savingsToInvestmentsPct: number;
  readonly returnPosture: string | null;

  readonly allocationStrategy?: string | null;
  readonly allocationMix?: string | null;
  /**
   * What I spend, household — ANNUAL dollars, or `null` for "use what we observed". Read out
   * as `ResolvedAssumptions.currentAnnualSpending`.
   */
  readonly currentAnnualSpendingOverride?: NumericColumn;
  /** What I pay on my debt above the schedule — dollars per MONTH. */
  readonly debtExtraMonthly?: NumericColumn;
  /** Which loan that extra reaches first. */
  readonly debtOrder?: string | null;
  /** Which figure the plan spends. */
  readonly expenseBasis?: string | null;
}

export type NumericColumn = number | string | { toString(): string } | null;

export const DEFAULT_RETURN_POSTURE: ReturnPostureKey = "EXPECTED";

export type AssumptionBasis = "stored" | "default";

export interface ResolvedAssumptions {
  readonly assumptions: ProjectionAssumptions;
  /** Per-field provenance. */
  readonly basisOf: Readonly<Record<keyof ProjectionAssumptions, AssumptionBasis>>;
  readonly posture: ReturnPostureKey;
  /**
   * The `ProjectionInput.allocationPlan`, resolved from the same row in the same call.
   *
   * Always present, and `KEEP` When nothing is stored. Returning `undefined` for the default
   * case would work identically in the engine and would make "we looked and this household
   * holds constant" indistinguishable from "nobody asked" at every call site — the
   * honest-unknown distinction this code keeps having to relearn (`assetAllocationBasis`,
   * `assumedTaxPoolAccountCount`).
   */
  readonly allocationPlan: AllocationPlan;

  readonly currentAnnualSpending: number | null;
  /** Extra paid on debt each month, above the schedule. `0` when nothing is stored. */
  readonly debtExtraMonthly: number;
  /**
   * Which loan that extra reaches first. Always a key — the absence of a stored value means
   * AVALANCHE, the order the engine has always used.
   */
  readonly debtOrder: DebtOrderKey;
  /**
   * Which figure the plan is ASKED to spend — trailing or the budget. Always a key: the
   * absence of a stored value means TRAILING.
   *
   * ASKED, not in force.
   */
  readonly expenseBasis: ExpenseBasisKey;
}

/** Resolve the assumption set a household actually runs on. */
export function resolveStoredAssumptions(
  row: StoredAssumptionColumns | null | undefined,
  overrides?: AssumptionOverrides | null,
): ResolvedAssumptions {
  const storedPosture =
    parseReturnPosture(row?.returnPosture) ?? DEFAULT_RETURN_POSTURE;
  const stored: ProjectionAssumptions = row
    ? {
        inflationRate: Number(row.inflationRate),
        ssBenefitReduction: Number(row.ssBenefitReduction),
        returnUsLargeCap: Number(row.returnUsLargeCap),
        returnUsSmallCap: Number(row.returnUsSmallCap),
        returnIntlDeveloped: Number(row.returnIntlDeveloped),
        returnEmergingMarkets: Number(row.returnEmergingMarkets),
        returnUsAggregateBonds: Number(row.returnUsAggregateBonds),
        returnRealEstate: Number(row.returnRealEstate),
        returnCash: Number(row.returnCash),
        returnListedReits: Number(row.returnListedReits),
        retirementSpendingPct: Number(row.retirementSpendingPct),
        spendingGrowthRate: Number(row.spendingGrowthRate),
        savingsToInvestmentsPct: Number(row.savingsToInvestmentsPct),
      }
    : defaultProjectionAssumptions();

  // ── stored → overrides → posture ─────────────────────────────────────────
  //
  // The order is the contract.
  const overridden: ProjectionAssumptions = overrides?.assumptions
    ? { ...stored, ...overrides.assumptions }
    : stored;

  const overridesReturnField =
    overrides?.assumptions != null &&
    Object.keys(overrides.assumptions).some((k) => POSTURE_DERIVED_COLUMNS.has(k));
  const posture: ReturnPostureKey =
    overrides?.returnPosture != null
      ? overrides.returnPosture
      : overridesReturnField
        ? "CUSTOM"
        : storedPosture;

  const strategy: AllocationStrategyKey =
    overrides?.allocationStrategy ??
    parseAllocationStrategy(row?.allocationStrategy) ??
    KEEP_WHAT_I_HOLD.strategy;
  // `undefined` (the key absent) means "as stored"; an EXPLICIT `null` in an override means
  // "no named mix", which is what a move to KEEP carries. The two are told apart by `in`, not
  // by truthiness.
  const mix: AllocationMixKey | null =
    overrides != null && "allocationMix" in overrides
      ? (overrides.allocationMix ?? null)
      : parseAllocationMix(row?.allocationMix);
  const allocationPlan: AllocationPlan = { strategy, mix };

  const storedExpenseBasis: ExpenseBasisKey =
    parseExpenseBasis(row?.expenseBasis) ?? DEFAULT_EXPENSE_BASIS;
  const expenseBasis: ExpenseBasisKey = overrides?.expenseBasis ?? storedExpenseBasis;
  // A basis explored away from the stored one drops the stored spending Override for this run.
  const basisMovedFromStored =
    overrides?.expenseBasis != null && overrides.expenseBasis !== storedExpenseBasis;
  const currentAnnualSpending = readMoney(
    overrides != null && "currentAnnualSpending" in overrides
      ? overrides.currentAnnualSpending
      : basisMovedFromStored
        ? null
        : row?.currentAnnualSpendingOverride,
  );
  const debtExtraMonthly =
    readMoney(
      overrides?.debtExtraMonthly != null
        ? overrides.debtExtraMonthly
        : row?.debtExtraMonthly,
    ) ?? 0;
  // Same fallback doctrine as the allocation strategy above: an UNREADABLE stored value falls
  // back to the default rather than throwing (a row written by a future version of the enum is
  // a deployment artefact, and AVALANCHE asserts the behaviour every household already had).
  const debtOrder: DebtOrderKey =
    overrides?.debtOrder ?? parseDebtOrder(row?.debtOrder) ?? DEFAULT_DEBT_ORDER;

  const effective = applyReturnPosture(overridden, posture);
  const basisOf = {} as Record<keyof ProjectionAssumptions, AssumptionBasis>;
  for (const key of Object.keys(effective) as (keyof ProjectionAssumptions)[]) {
    const overridden$ = overrides?.assumptions != null && key in overrides.assumptions;
    const storedColumn = row != null && (row as unknown as Record<string, unknown>)[key] != null;

    const postureDerived = POSTURE_DERIVED_COLUMNS.has(key) && posture !== "CUSTOM";
    basisOf[key] = overridden$ ? "stored" : postureDerived ? (row?.returnPosture != null ? "stored" : "default") : storedColumn ? "stored" : "default";
  }

  return {
    assumptions: effective,
    basisOf,
    posture,
    allocationPlan,
    currentAnnualSpending,
    debtExtraMonthly,
    debtOrder,
    expenseBasis,
  };
}

function readMoney(raw: NumericColumn | undefined): number | null {
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}
