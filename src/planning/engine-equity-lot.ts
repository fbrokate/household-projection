export type EngineEquityKind = "BOUGHT" | "FOUNDER_STOCK" | "ISO" | "NSO" | "RSU" | "UNKNOWN";

export type EngineStatedAnswer = "YES" | "NO" | "NOT_SURE";

/** One lot in the engine's input. */
export interface EngineEquityLot {
  readonly id: string;
  readonly memberId: string | null;
  readonly issuerName: string | null;
  readonly kind: EngineEquityKind;
  readonly shares: number | null;
  /** The stored day (`"Yyyy-mm-dd"`) — the first of its month when `grantedMonthOnly`. */
  readonly grantedOn: string | null;
  readonly grantedMonthOnly: boolean;
  readonly acquiredOn: string | null;
  readonly acquiredMonthOnly: boolean;
  readonly pricePaidPerShare: number | null;
  readonly valueAtAcquisitionPerShare: number | null;
  readonly costBasisTotal: number | null;
  readonly fmv409aPerShare: number | null;
  /** Always a full day (the 409A report's date; the store keeps no month-only flag for it). */
  readonly fmv409aOn: string | null;
  readonly election83b: EngineStatedAnswer | null;
  readonly qsbsAnswer: EngineStatedAnswer | null;
  readonly section1244Answer: EngineStatedAnswer | null;
  readonly vestingStartsOn: string | null;
  readonly vestingStartsMonthOnly: boolean;
  readonly vestingMonths: number | null;
  readonly cliffMonths: number | null;

  readonly vestingEveryMonths: number | null;
  readonly exerciseWindowDays: number | null;
  /** Provenance — a typed lot is `STATED_ESTIMATE`. Never an input to a figure. */
  readonly sourceType: string;
  /**
   * Months worked (or expected) for the lot's company in each state, from grant up to the
   * taxing event, as stated. Ordered by state code.
   */
  readonly workStates: readonly { readonly stateCode: string; readonly months: number }[];
}

export interface StoredEquityLot {
  readonly id: string;
  readonly memberId: string | null;
  readonly issuerName: string | null;
  readonly kind: string;
  readonly shares: unknown;
  readonly grantedOn: Date | null;
  readonly grantedMonthOnly: boolean;
  readonly acquiredOn: Date | null;
  readonly acquiredMonthOnly: boolean;
  readonly pricePaidPerShare: unknown;
  readonly valueAtAcquisitionPerShare: unknown;
  readonly costBasisTotal: unknown;
  readonly fmv409aPerShare: unknown;
  readonly fmv409aOn: Date | null;
  readonly election83b: string | null;
  readonly qsbsAnswer: string | null;
  readonly section1244Answer: string | null;
  readonly vestingStartsOn: Date | null;
  readonly vestingStartsMonthOnly: boolean;
  readonly vestingMonths: number | null;
  readonly cliffMonths: number | null;
  readonly vestingEveryMonths: number | null;
  readonly exerciseWindowDays: number | null;
  readonly sourceType: string;
  readonly workStates: readonly { readonly stateCode: string; readonly months: number }[];
}

/** A stored `Decimal` (or number) → a number; `null` stays `null`. */
const num = (v: unknown): number | null => (v == null ? null : Number(v));

/** A stored `@db.Date` → its day, `"Yyyy-mm-dd"`, read in UTC. */
export function engineLotDay(d: Date | null): string | null {
  return d == null ? null : d.toISOString().slice(0, 10);
}

export function toEngineEquityLot(l: StoredEquityLot): EngineEquityLot {
  return {
    id: l.id,
    memberId: l.memberId,
    issuerName: l.issuerName,
    kind: l.kind as EngineEquityKind,
    shares: num(l.shares),
    grantedOn: engineLotDay(l.grantedOn),
    grantedMonthOnly: l.grantedMonthOnly,
    acquiredOn: engineLotDay(l.acquiredOn),
    acquiredMonthOnly: l.acquiredMonthOnly,
    pricePaidPerShare: num(l.pricePaidPerShare),
    valueAtAcquisitionPerShare: num(l.valueAtAcquisitionPerShare),
    costBasisTotal: num(l.costBasisTotal),
    fmv409aPerShare: num(l.fmv409aPerShare),
    fmv409aOn: engineLotDay(l.fmv409aOn),
    election83b: l.election83b as EngineStatedAnswer | null,
    qsbsAnswer: l.qsbsAnswer as EngineStatedAnswer | null,
    section1244Answer: l.section1244Answer as EngineStatedAnswer | null,
    vestingStartsOn: engineLotDay(l.vestingStartsOn),
    vestingStartsMonthOnly: l.vestingStartsMonthOnly,
    vestingMonths: l.vestingMonths,
    cliffMonths: l.cliffMonths,
    vestingEveryMonths: l.vestingEveryMonths,
    exerciseWindowDays: l.exerciseWindowDays,
    sourceType: l.sourceType,
    workStates: l.workStates.map((w) => ({ stateCode: w.stateCode, months: w.months })),
  };
}

/**
 * The household's lots, keyed by id — `ProjectionInput.equityLots`. `undefined` when there are
 * none, so a household with no lot keeps its input — and its Monte Carlo key and its
 * plan-readout key — byte for byte (absent = none on file; `lotLineFactsOf`'s "only where
 * set").
 */
export function engineEquityLotsById(
  lots: readonly StoredEquityLot[],
): Readonly<Record<string, EngineEquityLot>> | undefined {
  if (lots.length === 0) return undefined;
  return Object.fromEntries(lots.map((l) => [l.id, toEngineEquityLot(l)]));
}
