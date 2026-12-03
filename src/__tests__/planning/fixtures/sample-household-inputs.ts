import { milestoneFromImpact } from "../../../planning/cost-lines.js";
import { anchorForTriggers } from "../../../planning/milestone-anchor.js";
import type { ProjectionInput, ProjectionMilestone } from "../../../planning/projection-engine.js";
import RAW from "./sample-household-inputs-data.json" with { type: "json" };
import { statedTaxBasis } from "../../tax/fixtures/stated-tax-basis.js";

interface FrozenHousehold {
  readonly householdId: string;
  readonly input: Omit<ProjectionInput, "milestones"> & {
    readonly milestones: readonly Record<string, unknown>[];
    readonly members: readonly { readonly ssBenefitMonthly?: number }[];
  };
}

const FROZEN = RAW as unknown as Record<string, FrozenHousehold>;

function applyDataRepairs(p: FrozenHousehold): FrozenHousehold {
  const phases = (p.input as unknown as { phases?: readonly PhaseRow[] }).phases ?? [];
  if (phases.length === 0) return p;

  const stageRows = phases
    .filter((ph) => ph.spendingMultiplier != null && ph.spendingMultiplier !== 1)
    .map((ph) => ({
      name: ph.name,
      type: "CUSTOM",
      triggerYear: ph.startYear,
      triggerAge: ph.startAge,

      anchor: anchorForTriggers({ type: "CUSTOM", triggerYear: ph.startYear, triggerAge: ph.startAge }),
      memberId: null,
      assetChange: null,
      liabilityChange: null,
      costLines: [
        {
          kind: "SPENDING_SHARE" as const,
          label: "Spending",
          amount: null,
          share: ph.spendingMultiplier!,
          // Re-based off the milestone's own anchor — an age-anchored row's lines are placed
          // by OFFSET (see `lineStartMonthIndex`), so the year here only has to agree with
          // itself.
          startsAtYear: 2026,
          startsAtMonth: 1,
          runsForMonths:
            ph.endAge != null && ph.startAge != null
              ? (ph.endAge - ph.startAge + 1) * 12
              : null,
        },
      ],
    }));

  const zeroesIncome = phases.some((ph) => ph.incomeMultiplier === 0);
  const combinedSs = p.input.members.reduce((s, m) => s + (m.ssBenefitMonthly ?? 0), 0);
  const milestones = p.input.milestones.filter((m) => {
    if (!zeroesIncome) return true;
    if (m.type !== "SOCIAL_SECURITY") return true;
    return Math.abs(Number(m.monthlyIncomeChange ?? 0) - combinedSs) > 0.005;
  });

  return {
    ...p,
    input: { ...p.input, milestones: [...milestones, ...(stageRows as unknown as Record<string, unknown>[])] },
  };
}

interface PhaseRow {
  readonly name: string;
  readonly startAge: number | null;
  readonly endAge: number | null;
  readonly startYear: number | null;
  readonly incomeMultiplier: number | null;
  readonly spendingMultiplier: number | null;
}

export const HOUSEHOLD_INPUTS: Record<
  string,
  { readonly householdId: string; readonly input: ProjectionInput }
> = Object.fromEntries(
  Object.entries(FROZEN).map(([profile, raw]) => [
    profile,
    ((p) => ({
      householdId: p.householdId,
      input: {
        ...p.input,

        taxConfig: p.input.taxConfig
          ? statedTaxBasis(p.input.taxConfig.filingStatus, p.input.taxConfig.stateCode)
          : undefined,
        milestones: p.input.milestones.map((m) =>
          // A row that already carries lines (a stage the repair just built) is passed
          // through; only the frozen six-field rows are converted.
          "costLines" in m
            ? (m as unknown as ProjectionMilestone)
            : (milestoneFromImpact(
                m as Parameters<typeof milestoneFromImpact>[0],
              ) as unknown as ProjectionMilestone),
        ),
      } as ProjectionInput,
    }))(applyDataRepairs(raw)),
  ]),
);
