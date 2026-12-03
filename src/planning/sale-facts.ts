import { anchorYearOf } from "./milestone-anchor.js";
import { linePricingFor } from "./cost-lines.js";
import type { RaisedQuestion } from "./answer-variants.js";
import { earlyTransferOf, monthIndexOfDay, vestGroupsOf } from "../tax/equity-income.js";
import { fmv409aIsCurrent } from "../tax/iso-exercise.js";
import { filingStatusForYear, memberDeparturesOf } from "./household-separation.js";
import type { EngineEquityLot } from "./engine-equity-lot.js";
import {
  lotEventIndexOf,
  lotStandingIndexOf,
  saleGainCharacters,
  saleGainsOfRow,
  withIsoDispositions,
  withNominalLottedLines,
  type ProjectionInput,
  type ProjectionMilestone,
  type ProjectionYear,
  type SaleGain,
  type TenderGainFacts,
} from "./projection-engine.js";
import { SALE_SAID, section1202StateSaid } from "../tax/section-1202.js";
import { TENDER_SAID } from "../tax/tender-offer.js";
import { saleLossNotCountedOf, saleLossOf, worthlessOn } from "./projection-engine.js";
import { LOSS_SAID } from "../tax/capital-loss.js";
import { exchangeFactsOfMilestone } from "./exchange-facts.js";
import { ISO_DISPOSITION_SAID, type IsoDisposition } from "../tax/iso-dispositions.js";

export const EARN_OUT_SAID = {
  assumedPaidInFull: "installment.said.earn_out_assumed_paid_in_full",
} as const;

export type EarnOutSaid = (typeof EARN_OUT_SAID)[keyof typeof EARN_OUT_SAID];

/**
 * Whether `g` is a payment of a contract with a contingent (`EARN_OUT`) line and no maximum on
 * file.
 */
export function contractHasContingentEarnOut(
  g: Pick<SaleGain, "installment" | "lotId">,
  ms: Pick<ProjectionMilestone, "costLines" | "installmentStatedPriceByLot">,
): boolean {
  if (g.installment == null || g.lotId == null) return false;
  if (ms.installmentStatedPriceByLot?.[g.lotId] != null) return false;
  return ms.costLines.some((l) => l.equityLotId === g.lotId && l.exitPayment === "EARN_OUT");
}

/** One SALE line's facts, in the year it closes. */
export interface SaleFacts extends SaleGain {
  readonly year: number;
  /** Placeholder keys said beside this sale. */
  readonly said: readonly string[];

  readonly isoDisposition: IsoDisposition | null;
}

/** Every SALE line of `ms` over the plan's years, with what is said beside each. */
export function saleFactsOfMilestone(
  ms: ProjectionMilestone,
  input: ProjectionInput,
  currentYear: number,
): SaleFacts[] {
  const tax = input.taxConfig;
  // No tax config → no status: the facts (dates, basis) still read; the cap's MFS halving does
  // not apply.
  const filingStatus = tax?.filingStatus ?? null;
  const anchorYear = anchorYearOf(ms, input.members, currentYear);
  const pricing = linePricingFor(ms.type, input.assumptions.inflationRate, currentYear);
  // the row as the ENGINE reads it: every lotted line nominal, so the proceeds shown
  // are the proceeds taxed (350,000 in 2029, never 376,911.72).
  const nominal = withNominalLottedLines([ms])[0]!;

  const all = withNominalLottedLines(input.milestones);
  const rows = input.milestones.includes(ms)
    ? all.map((m, i) => (input.milestones[i] === ms ? nominal : m))
    : [...all, nominal];
  const lotEvents = input.equityLots == null ? null : lotEventIndexOf(rows, input.members, currentYear);
  const lotIndex = lotEvents == null ? undefined : lotStandingIndexOf(lotEvents, input.equityLots);

  const departures = memberDeparturesOf(rows, input.members, currentYear);
  const dependentBirthDates = (input.dependents ?? []).map((d) => d.dateOfBirth);
  const lastYear = currentYear + input.projectionYears - 1;
  const filingChangesAfter = (year: number): boolean => {
    if (filingStatus == null) return false;
    const at = filingStatusForYear(filingStatus, year, departures, dependentBirthDates);
    for (let y = year + 1; y <= lastYear; y++) if (filingStatusForYear(filingStatus, y, departures, dependentBirthDates) !== at) return true;
    return false;
  };
  const out: SaleFacts[] = [];
  for (let i = 0; i < input.projectionYears; i++) {
    const year = currentYear + i;
    const raw = saleGainsOfRow(nominal, anchorYear, year, pricing, undefined, input.equityLots, filingStatus, lotIndex);
    const iso = lotEvents == null ? null : withIsoDispositions(raw, lotEvents, input.equityLots);
    for (const [k, g] of (iso?.gains ?? raw).entries()) {
      const lot = g.lotId != null ? input.equityLots?.[g.lotId] : undefined;
      const isoDisposition = iso?.dispositions[k] ?? null;

      const said: string[] = [...(g.election83bSaid ?? [])];
      if (!g.lotFound) said.push(SALE_SAID.lotNotFound);

      if (g.notComputed === "KEPT_VEST_BASIS") said.push(SALE_SAID.notComputedKeptVestLot);
      else if (g.basisMissing.length > 0) said.push(SALE_SAID.noBasis);
      if (g.acquiredOn == null) said.push(SALE_SAID.noAcquiredDate);

      if (saleLossNotCountedOf(g) > 0) said.push(SALE_SAID.lossNotCounted);
      const loss = saleLossOf(g);
      if (g.installment == null && !(g.proceeds > 0) && g.soldOn === worthlessOn(year)) {
        said.push(LOSS_SAID.worthlessLastDay, LOSS_SAID.paysAsStated);
      }
      if (loss > 0) said.push(LOSS_SAID.carryBeforePlanNotCounted);
      if (contractHasContingentEarnOut(g, ms)) said.push(EARN_OUT_SAID.assumedPaidInFull);
      if (g.tender != null) said.push(...tenderSaid(g.tender, lot, ms.memberId ?? null, monthIndexOfDay(g.soldOn)));

      if (isoDisposition != null) {
        said.push(...isoDisposition.said);

        const amtMoved = isoDisposition.isoDispositionAmtReversal !== 0 || isoDisposition.amtDispositionAdjustment !== 0;
        if (amtMoved && filingChangesAfter(year)) said.push(ISO_DISPOSITION_SAID.creditAcrossFilingChangeNotComputed);
      }
      if (g.longTermFrom != null && !g.longTerm) said.push(SALE_SAID.longTermFrom);
      if (g.standing.era === "PRE_SBJA_2010") said.push(SALE_SAID.preSbja2010NotComputed);
      if (g.standing.nextTier != null) said.push(SALE_SAID.nextTierFrom);
      if (g.standing.computed) {
        if (filingStatus === "MARRIED_FILING_JOINTLY") said.push(SALE_SAID.jointOneCap);
        said.push(SALE_SAID.priorExclusionsAssumedNone);
        if (g.standing.era === "OBBBA_2025" && year > 2026) said.push(SALE_SAID.capNotIndexed);
      }
      said.push(...section1202StateSaid(tax?.stateCode ?? null, year));
      out.push({ ...g, year, said, isoDisposition });
    }
  }
  return out;
}

function tenderSaid(
  t: TenderGainFacts,
  lot: Pick<EngineEquityLot, "memberId" | "fmv409aPerShare" | "fmv409aOn"> | undefined,
  rowMemberId: string | null,
  monthIndex: number,
): string[] {
  const said: string[] = [];

  const no409a = lot?.fmv409aPerShare == null || !fmv409aIsCurrent(lot.fmv409aOn, monthIndex);
  if (t.stated !== "NO" && no409a) said.push(TENDER_SAID.payPartNo409a);
  else if (t.stated !== "NO" && !t.usable409a) said.push(ISO_DISPOSITION_SAID.shareCountMissing);

  if (t.stated == null || t.stated === "NOT_SURE") said.push(TENDER_SAID.higherProjected);
  if (t.payPart > 0 && (lot?.memberId ?? null) == null && rowMemberId == null) said.push(TENDER_SAID.payPartNoMember);
  return said;
}

export function momentYearsOf(
  ms: ProjectionMilestone,
  input: ProjectionInput,
  q: Pick<RaisedQuestion, "question" | "lotIds">,
  currentYear: number,
): number[] {
  if (q.question !== "ELECTION_83B") return saleFactsOfMilestone(ms, input, currentYear).map((f) => f.year);
  const index = lotEventIndexOf(input.milestones, input.members, currentYear);
  const years = new Set<number>();
  for (const id of q.lotIds) {
    const lot = input.equityLots?.[id];
    if (lot == null) continue;
    const events = index.get(id);
    for (const s of events?.selling ?? []) years.add(Math.floor(s.monthIndex / 12));
    for (const l of events?.payLines ?? []) years.add(Math.floor(l.monthIndex / 12));
    const early = earlyTransferOf(lot, events?.exercise?.monthIndex ?? null);
    if (early.status === "NOT_EARLY") continue;
    years.add(Math.floor(early.transfer.monthIndex / 12));
    if (early.status === "EARLY") for (const g of vestGroupsOf(early)) years.add(Math.floor(g.incomeMonthIndex / 12));
  }
  return [...years].sort((a, b) => a - b);
}

/** §453A's line: an instalment obligation above $5,000,000 deferred. */
const SECTION_453A_DEFERRED_THRESHOLD = 5_000_000;

export function saleNotComputedOf(
  facts: readonly SaleFacts[],
  lots: Readonly<Record<string, Pick<EngineEquityLot, "kind" | "qsbsAnswer">>> | undefined,
  /**
   * Every §1202 gain of the PLAN (`section1202PlanGainsOf`) — the cap's carry crosses rows and
   * years.
   */
  planGains: readonly YearSaleGain[],
): string[] {
  const out = new Set<string>();
  const deferredByLot = new Map<string, number>();
  const capBinds = section1202CapBindingYears(planGains, lots);
  for (const f of facts) {
    const lot = f.lotId != null ? lots?.[f.lotId] : undefined;
    if (lot != null && lot.qsbsAnswer !== "NO") out.add(SALE_SAID.notComputedSection1045);
    if (f.role !== "TENDER") out.add(SALE_SAID.notComputed280G);
    const inst = f.installment;
    if (inst != null && inst.receivedMonthIndex - inst.saleMonthIndex > 12) out.add(SALE_SAID.notComputedImputedInterest);
    if (inst != null && inst.kind !== "CLOSING" && f.lotId != null) deferredByLot.set(f.lotId, (deferredByLot.get(f.lotId) ?? 0) + f.proceeds);
    if (capBinds.has(f.year) && section1202CanApply(f, lots)) out.add(SALE_SAID.notComputedGifting);
    if (lot?.kind === "RSU") out.add(SALE_SAID.notComputedRsuFicaTiming);
    if (lot?.kind === "ISO") out.add(SALE_SAID.notComputedForm3921Import);
    if ((f.isoDisposition?.amtLoss ?? 0) > 0) out.add(LOSS_SAID.amtCarryoverNotComputed);
  }
  if ([...deferredByLot.values()].some((v) => v > SECTION_453A_DEFERRED_THRESHOLD)) out.add(SALE_SAID.notComputed453A);
  const order: readonly string[] = [
    SALE_SAID.notComputedSection1045,
    SALE_SAID.notComputed280G,
    SALE_SAID.notComputedImputedInterest,
    SALE_SAID.notComputed453A,
    SALE_SAID.notComputedGifting,
    SALE_SAID.notComputedRsuFicaTiming,
    SALE_SAID.notComputedForm3921Import,
    LOSS_SAID.amtCarryoverNotComputed,
  ];
  return order.filter((k) => out.has(k));
}

/**
 * A §1202 gain of the plan in the year it is taxed: a SALE line's slice, or an exchange's
 * boot.
 */
export type YearSaleGain = SaleGain & { readonly year: number };

function section1202CanApply(g: SaleGain, lots: Readonly<Record<string, Pick<EngineEquityLot, "qsbsAnswer">>> | undefined): boolean {
  const lot = g.lotId != null ? lots?.[g.lotId] : undefined;
  return lot != null && lot.qsbsAnswer !== "NO" && g.longTerm && g.standing.computed && g.standing.pct > 0 && g.gain > 0;
}

/**
 * ROW 7'S YEARS — The engine's own cap, never a second one. The years in which the plan's
 * §1202 cap leaves eligible gain TAXED, read through the engine's own `saleGainCharacters`:
 * ONE cap per return per year across every lot, less the eligible gain taken into account in
 * earlier years, carried year to year as the engine carries `section1202TakenSoFar`.
 */
export function section1202CapBindingYears(
  planGains: readonly YearSaleGain[],
  lots: Readonly<Record<string, Pick<EngineEquityLot, "qsbsAnswer">>> | undefined,
): Set<number> {
  const byYear = new Map<number, SaleGain[]>();
  for (const g of planGains) {
    if (!section1202CanApply(g, lots)) continue;
    byYear.set(g.year, [...(byYear.get(g.year) ?? []), { ...g, projectsQualified: true }]);
  }
  const out = new Set<number>();
  let priorTaken = 0;
  for (const year of [...byYear.keys()].sort((a, b) => a - b)) {
    const gains = byYear.get(year)!;
    const sold = saleGainCharacters(gains, priorTaken);
    if (gains.reduce((s, g) => s + g.gain, 0) > sold.section1202Taken) out.add(year);
    priorTaken += sold.section1202Taken;
  }
  return out;
}

/**
 * Every §1202 gain the plan's rows tax, by year — each lotted row's SALE slices and its
 * exchanges' boot, as `saleFactsOfMilestone` / `exchangeFactsOfMilestone` read them (the same
 * per-lot index the engine runs). Row 7's carry input (`saleNotComputedOf`).
 */
export function section1202PlanGainsOf(input: ProjectionInput, currentYear: number): YearSaleGain[] {
  return input.milestones
    .filter((m) => m.costLines.some((l) => l.equityLotId != null))
    .flatMap((m) => [
      ...saleFactsOfMilestone(m, input, currentYear),
      ...exchangeFactsOfMilestone(m, input, currentYear).map((e) => ({ ...e.gain, year: e.year })),
    ]);
}

/** One year's difference between the plan with the moment and without it. */
export interface MomentYearDelta {
  readonly year: number;
  readonly totalTax: number | null;
  readonly federalTax: number | null;
  readonly stateTax: number | null;
  /** FICA + self-employment + NIIT, as the projection reports them together. */
  readonly ficaAndNiit: number | null;
  readonly netWorth: number;
}

/**
 * The moment's figures — The projection's own YEAR deltas (decision 2): the run with the
 * moment against the run without it, for each year named.
 */
export function momentYearDeltas(
  without: readonly ProjectionYear[],
  withIt: readonly ProjectionYear[],
  years: readonly number[],

  notComputedYears: ReadonlySet<number> = new Set(),
): MomentYearDelta[] {
  const out: MomentYearDelta[] = [];
  for (const year of [...new Set(years)].sort((a, b) => a - b)) {
    const a = without.find((y) => y.year === year);
    const b = withIt.find((y) => y.year === year);
    if (a == null || b == null) continue;
    const withheld = notComputedYears.has(year);
    out.push({
      year,
      totalTax: withheld ? null : b.totalTax - a.totalTax,
      federalTax: withheld ? null : b.federalTax - a.federalTax,
      stateTax: withheld ? null : b.stateTax - a.stateTax,
      ficaAndNiit: withheld ? null : b.ficaTax - a.ficaTax,
      netWorth: b.netWorth - a.netWorth,
    });
  }
  return out;
}

export function publishedSaleFigures(f: Pick<SaleGain, "basis" | "gain" | "notComputed">): { readonly basis: number | null; readonly gain: number | null } {
  return f.notComputed === "KEPT_VEST_BASIS" ? { basis: null, gain: null } : { basis: f.basis, gain: f.gain };
}

export function saleYearsNotComputed(facts: readonly Pick<SaleFacts, "year" | "notComputed">[]): ReadonlySet<number> {
  return new Set(facts.filter((f) => f.notComputed === "KEPT_VEST_BASIS").map((f) => f.year));
}
