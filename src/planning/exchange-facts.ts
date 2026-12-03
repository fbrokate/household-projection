import { anchorYearOf } from "./milestone-anchor.js";
import { linePricingFor } from "./cost-lines.js";
import {
  exchangeGainsOfRow,
  exchangeTaxedGains,
  lotEventIndexOf,
  lotStandingIndexOf,
  withNominalLottedLines,
  type ExchangeOfYear,
  type ProjectionInput,
  type ProjectionMilestone,
} from "./projection-engine.js";
import { REORG_SAID, reorgSlotsOf, type ReorgSlots } from "../tax/reorganization.js";
import { shownAnswers } from "./answer-variants.js";
import { SALE_SAID } from "../tax/section-1202.js";
import type { IsoDisposition } from "../tax/iso-dispositions.js";
import { LOSS_SAID } from "../tax/capital-loss.js";

/** One exchange's facts, in the year it closes. */
export interface ExchangeFacts extends ExchangeOfYear {
  readonly year: number;
  /** Placeholder keys said beside this exchange. */
  readonly said: readonly string[];

  readonly isoDispositions: readonly IsoDisposition[];

  readonly slots: ReorgSlots;
}

/** Every exchange of `ms` over the plan's years, with what is said beside each. */
export function exchangeFactsOfMilestone(
  ms: ProjectionMilestone,
  input: ProjectionInput,
  currentYear: number,
): ExchangeFacts[] {
  const filingStatus = input.taxConfig?.filingStatus ?? null;
  const anchorYear = anchorYearOf(ms, input.members, currentYear);
  const pricing = linePricingFor(ms.type, input.assumptions.inflationRate, currentYear);
  // The row as the ENGINE reads it: every lotted line nominal.
  const nominal = withNominalLottedLines([ms])[0]!;

  const all = withNominalLottedLines(input.milestones);
  const rows = input.milestones.includes(ms)
    ? all.map((m, i) => (input.milestones[i] === ms ? nominal : m))
    : [...all, nominal];
  const lotEvents = input.equityLots == null ? null : lotEventIndexOf(rows, input.members, currentYear);
  const lotIndex = lotEvents == null ? undefined : lotStandingIndexOf(lotEvents, input.equityLots);
  const out: ExchangeFacts[] = [];
  for (let i = 0; i < input.projectionYears; i++) {
    const year = currentYear + i;
    const exchanges = exchangeGainsOfRow(nominal, anchorYear, year, pricing, undefined, input.equityLots, filingStatus, lotIndex);
    const taxed = lotEvents == null ? null : exchangeTaxedGains(exchanges, lotEvents, input.equityLots);
    for (const [k, e] of exchanges.entries()) {
      const lot = e.gain.lotId != null ? input.equityLots?.[e.gain.lotId] : undefined;
      const t = taxed?.[k];
      const isoDispositions = (t?.dispositions ?? []).filter((d): d is IsoDisposition => d != null);

      const slots = reorgSlotsOf({ ...e, year });

      const said: string[] = [...(e.gain.election83bSaid ?? [])];

      if (shownAnswers("REORG", e.stated).length === 1) said.push(REORG_SAID.otherColumnNotShown);
      said.push(REORG_SAID.escrowEarnOutNotComputed, REORG_SAID.buyerStockConcentration);
      if (!e.gain.lotFound) said.push(SALE_SAID.lotNotFound);

      if (e.gain.notComputed === "KEPT_VEST_BASIS") said.push(SALE_SAID.notComputedKeptVestLot);
      else if (e.gain.basisMissing.length > 0) said.push(SALE_SAID.noBasis);
      if (e.gain.acquiredOn == null) said.push(SALE_SAID.noAcquiredDate);
      if (e.outcome.column === "TAX_FREE") {
        if (slots.deferred > 0) said.push(REORG_SAID.deferredNotForgiven);

        if (e.slices.some((s) => s.outcome.realised < 0)) said.push(REORG_SAID.lossCarriedInShares);

        if (lot?.qsbsAnswer != null && lot.qsbsAnswer !== "NO") said.push(SALE_SAID.notComputed1202h4);
        if (t?.amtBasisNotComputed === true) said.push(REORG_SAID.isoAmtBasisNotComputed);
      } else {
        said.push(REORG_SAID.freshHoldingPeriod);

        if (e.outcome.lossNotCounted > 0) said.push(LOSS_SAID.carryBeforePlanNotCounted);

        for (const d of isoDispositions) said.push(...d.said);
      }
      if (e.cash > 0) said.push(REORG_SAID.dividendBootNotComputed);
      if (e.gain.longTermFrom != null && !e.gain.longTerm) said.push(SALE_SAID.longTermFrom);
      out.push({ ...e, year, said: [...new Set(said)], isoDispositions, slots });
    }
  }
  return out;
}
