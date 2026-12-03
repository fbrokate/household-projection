/**
 * What a divorce row does to the household the engine projects.
 *
 * Three readings of a row, each placed by the row's own re-basing rule (`anchorYearOf` +
 * `lineStartMonthIndex`, the one placement every line uses).
 */
import type { TaxBasis, TaxBasisFilingStatus } from "../types/tax-basis.js";
import { qualifiesHeadOfHousehold } from "../tax/dependent-age.js";
import type { HouseholdTaxBasis } from "../tax/filing-units.js";
import { anchorYearOf, type AnchoredRow, type AnchorMember } from "./milestone-anchor.js";
import { lineStartMonthIndex, milestoneBaseYear, milestoneLineOrigin, type CostLine } from "./cost-lines.js";
import { filingStatusAfterDivorce } from "./divorce-rules.js";
import {
  resolveProjectionHorizon,
  type HorizonMemberInput,
  type ProjectionHorizon,
} from "./projection-horizon.js";

/**
 * The milestone types whose `memberId` LEAVES the household in the row's month. Extension
 * path: a new type that removes a member (a death, a separation moment) joins this set by
 * a kind-2 to the moment registry, with its own filing arm in `filingStatusForYear`.
 */
export const DEPARTURE_MILESTONE_TYPES: ReadonlySet<string> = new Set(["DIVORCE"]);

type Row = AnchoredRow & { readonly costLines: readonly CostLine[]; readonly milestoneId?: string };

/** One split, placed: the month index it happens in and the share that leaves. */
export interface PlacedAssetSplit {
  readonly monthIndex: number;
  /** The share of every pool and debt that LEAVES, clamped to [0, 1]. */
  readonly share: number;
  readonly milestoneId?: string;
}

/**
 * Every `ASSET_SPLIT` line, placed in its month. A line that cannot be placed contributes
 * nothing.
 */
export function assetSplitsOf(
  milestones: readonly Row[],
  members: readonly AnchorMember[],
  currentYear: number,
): PlacedAssetSplit[] {
  const out: PlacedAssetSplit[] = [];
  for (const ms of milestones) {
    const splits = ms.costLines.filter((l) => l.kind === "ASSET_SPLIT");
    if (splits.length === 0) continue;
    const anchorYear = anchorYearOf(ms, members, currentYear);
    const baseYear = milestoneBaseYear(milestoneLineOrigin(ms), ms.costLines);
    if (anchorYear == null || baseYear == null) continue;
    for (const l of splits) {
      const share = l.share;
      if (share == null || !Number.isFinite(share) || share <= 0) continue;
      out.push({
        monthIndex: lineStartMonthIndex(l, baseYear, anchorYear),
        share: Math.min(1, share),
        ...(ms.milestoneId != null ? { milestoneId: ms.milestoneId } : {}),
      });
    }
  }
  return out;
}

/**
 * The factor each month keeps, by month index: `Π (1 − share)` over the splits that land in
 * that month. Empty when the plan holds no split — the engine's untouched path.
 */
export function keptFactorByMonth(splits: readonly PlacedAssetSplit[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const s of splits) out.set(s.monthIndex, (out.get(s.monthIndex) ?? 1) * (1 - s.share));
  return out;
}

/**
 * Who leaves, and in which month: `memberId → month index`, the EARLIEST row wins. A row of a
 * `DEPARTURE_MILESTONE_TYPES` type, naming a member the projection holds, placed at its
 * INCOME_SHARE line's month (else its split's, else its earliest line's). A row with no line,
 * or one that cannot be placed in time, removes no one — the same rule as every other row.
 */
export function memberDeparturesOf(
  milestones: readonly Row[],
  members: readonly AnchorMember[],
  currentYear: number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const ms of milestones) {
    if (!DEPARTURE_MILESTONE_TYPES.has(ms.type) || ms.memberId == null) continue;
    if (!members.some((m) => m.memberId === ms.memberId)) continue;
    if (ms.costLines.length === 0) continue;
    const anchorYear = anchorYearOf(ms, members, currentYear);
    const baseYear = milestoneBaseYear(milestoneLineOrigin(ms), ms.costLines);
    if (anchorYear == null || baseYear == null) continue;
    // The month the partner's pay stops IS the month they leave: the row's INCOME_SHARE line
    // (the model always writes it, at the event's month), else its split, else its earliest
    // line. Never simply the earliest line — a legal fee paid before the final month (an
    // ordinary Step 2 edit) would otherwise move the departure, the benefit and the filing
    // step with it.
    const keyed =
      ms.costLines.filter((l) => l.kind === "INCOME_SHARE").length > 0
        ? ms.costLines.filter((l) => l.kind === "INCOME_SHARE")
        : ms.costLines.filter((l) => l.kind === "ASSET_SPLIT").length > 0
          ? ms.costLines.filter((l) => l.kind === "ASSET_SPLIT")
          : ms.costLines;
    const month = Math.min(...keyed.map((l) => lineStartMonthIndex(l, baseYear, anchorYear)));
    const prior = out.get(ms.memberId);
    if (prior == null || month < prior) out.set(ms.memberId, month);
  }
  return out;
}

/**
 * How many months of calendar `year` a member leaving at `departsAt` is still in the
 * household.
 */
export function monthsPresentInYear(departsAt: number | undefined, year: number): number {
  if (departsAt == null) return 12;
  return Math.max(0, Math.min(12, departsAt - year * 12));
}

/** The first calendar year a departure (a divorce) has happened in, or `null` with none. */
function firstDepartureYear(departures: ReadonlyMap<string, number>): number | null {
  let first: number | null = null;
  for (const mi of departures.values()) {
    const y = Math.floor(mi / 12);
    if (first == null || y < first) first = y;
  }
  return first;
}

export function headOfHouseholdForYear(
  status: TaxBasisFilingStatus,
  filing: TaxBasis["filing"],
  year: number,
  dependentBirthDates: readonly (Date | null)[],
): TaxBasisFilingStatus {
  if (status !== "SINGLE" && status !== "HEAD_OF_HOUSEHOLD") return status;
  if (filing === "STATED") {
    if (status !== "HEAD_OF_HOUSEHOLD" || dependentBirthDates.length === 0) return status;
    return qualifiesHeadOfHousehold(dependentBirthDates, year, "qualifies") ? status : "SINGLE";
  }
  return qualifiesHeadOfHousehold(dependentBirthDates, year, "qualifies") ? "HEAD_OF_HOUSEHOLD" : "SINGLE";
}

/**
 * The YEAR-keyed filing step. The household's own status before the first divorce year; from
 * it, `filingStatusAfterDivorce` (head of household while a dependent on file is under 19 on
 * 31 December, else single). With no departure, the household's status in every year — the
 * untouched path.
 */
export function filingStatusForYear(
  base: TaxBasisFilingStatus,
  year: number,
  departures: ReadonlyMap<string, number>,
  dependentBirthDates: readonly (Date | null)[],
): TaxBasisFilingStatus {
  if (departures.size === 0) return base;
  const first = firstDepartureYear(departures);
  return first != null && year >= first ? filingStatusAfterDivorce(year, dependentBirthDates) : base;
}

/**
 * The year's filing basis — Status and returns. What the
 * engine's one tax call files on in calendar `year`:
 *   · from a divorce year: ONE return, on `filingStatusForYear`'s step
 *     (the remaining adult);
 *   · otherwise the household's returns (`filingUnit`, absent for one), each
 *     head-of-household status keyed to the year (`headOfHouseholdForYear`).
 * A one-return household with no head-of-household question returns
 * `{ filingStatus }` exactly as the step did.
 */
export function filingBasisForYear(
  basis: Pick<TaxBasis, "filingStatus" | "filing" | "filingUnit">,
  year: number,
  departures: ReadonlyMap<string, number>,
  dependentBirthDates: readonly (Date | null)[],
): HouseholdTaxBasis {
  const first = departures.size === 0 ? null : firstDepartureYear(departures);
  if (first != null && year >= first) return { filingStatus: filingStatusAfterDivorce(year, dependentBirthDates) };
  const unit = basis.filingUnit;
  if (unit == null) return { filingStatus: headOfHouseholdForYear(basis.filingStatus, basis.filing, year, dependentBirthDates) };
  const claimant =
    unit.claimant == null
      ? null
      : { ...unit.claimant, status: headOfHouseholdForYear(unit.claimant.status, basis.filing, year, dependentBirthDates) };
  return { filingStatus: claimant?.status ?? basis.filingStatus, filingUnit: { returns: unit.returns, claimant } };
}

/** The plan's horizon is the remaining adults'. */
export function resolvePlanHorizon(
  members: readonly (HorizonMemberInput & AnchorMember)[],
  milestones: readonly Row[],
  currentYear: number,
): ProjectionHorizon {
  const departures = memberDeparturesOf(milestones, members, currentYear);
  const remaining = members.filter((m) => !departures.has(m.memberId));
  return resolveProjectionHorizon(remaining.length > 0 ? remaining : members, currentYear);
}
