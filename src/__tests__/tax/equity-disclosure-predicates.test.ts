import { describe, it, expect } from "vitest";
import { isoDisposition, ISO_DISPOSITION_SAID } from "../../tax/iso-dispositions.js";
import { installmentSaid, INSTALLMENT_SAID } from "../../tax/installment-sale.js";
import { ELECTION_83B_SAID, earlyTransferOf, election83bFactsOf } from "../../tax/equity-income.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";

type IsoArgs = Parameters<typeof isoDisposition>;
const LOT = {
  id: "iso-1",
  memberId: "A",
  kind: "ISO",
  shares: 10_000,
  grantedOn: "2024-01-01",
  grantedMonthOnly: false,
  acquiredOn: "2025-06-01",
  acquiredMonthOnly: false,
  pricePaidPerShare: 1,
  valueAtAcquisitionPerShare: 5,
  costBasisTotal: null,
  fmv409aPerShare: null,
  fmv409aOn: null,
} as unknown as IsoArgs[0];
const EXERCISE = { from: "LOT", exercisedOn: "2025-06-01", valuePerShare: 5, lotDayDisagrees: false } as unknown as IsoArgs[1];
const ST_SALE = { soldOn: "2026-01-01", proceeds: 100_000, sharesSold: null } as unknown as IsoArgs[2];
const noCount = { ...(LOT as object), shares: null } as unknown as IsoArgs[0];

describe("the value line speaks only when the value is missing", () => {
  it("value $5 on file, no share count → share_count_missing, never value_at_exercise_asked", () => {
    const d = isoDisposition(noCount, EXERCISE, ST_SALE);
    expect(d.said).toContain(ISO_DISPOSITION_SAID.shareCountMissing);
    expect(d.said).not.toContain(ISO_DISPOSITION_SAID.valueAtExerciseAsked);
  });
  it("value missing, count on file → value_at_exercise_asked", () => {
    const d = isoDisposition(LOT, { ...(EXERCISE as object), valuePerShare: null } as unknown as IsoArgs[1], ST_SALE);
    expect(d.said).toContain(ISO_DISPOSITION_SAID.valueAtExerciseAsked);
    expect(d.said).not.toContain(ISO_DISPOSITION_SAID.shareCountMissing);
  });
  it("both on file → neither", () => {
    const d = isoDisposition(LOT, EXERCISE, ST_SALE);
    expect(d.said).not.toContain(ISO_DISPOSITION_SAID.valueAtExerciseAsked);
    expect(d.said).not.toContain(ISO_DISPOSITION_SAID.shareCountMissing);
  });
});

describe("with no count, the regular reading is never below the true count's", () => {
  // Ordinary and long-term rates as a relation only: ordinary ≥ long term (no figure pinned).
  const regular = (d: ReturnType<typeof isoDisposition>, ordinary: number, lt: number) =>
    d.pay * ordinary + d.gain * (d.longTerm ? lt : ordinary);
  it("short term: all gain (100,000) ≥ pay 40,000 + gain 50,000", () => {
    const blind = isoDisposition(noCount, EXERCISE, ST_SALE);
    const counted = isoDisposition(LOT, EXERCISE, ST_SALE);
    expect([blind.pay, blind.basis, blind.gain]).toEqual([0, 0, 100_000]);
    expect([counted.pay, counted.gain]).toEqual([40_000, 50_000]);
    expect(regular(blind, 0.35, 0.15)).toBeGreaterThanOrEqual(regular(counted, 0.35, 0.15));
  });
  it("long term (disqualifying on the grant test): all pay (100,000) ≥ pay 40,000 + gain 50,000 long term", () => {
    const lt = { ...(noCount as object), grantedOn: "2025-03-01" } as unknown as IsoArgs[0];
    const sale = { soldOn: "2026-08-01", proceeds: 100_000, sharesSold: null } as unknown as IsoArgs[2];
    const blind = isoDisposition(lt, EXERCISE, sale);
    const counted = isoDisposition({ ...(lt as object), shares: 10_000 } as unknown as IsoArgs[0], EXERCISE, sale);
    expect([blind.pay, blind.gain]).toEqual([100_000, 0]);
    expect([counted.pay, counted.gain, counted.longTerm]).toEqual([40_000, 50_000, true]);
    expect(regular(blind, 0.35, 0.15)).toBeGreaterThanOrEqual(regular(counted, 0.35, 0.15));
  });
});

describe("the loss at the resolution is not the contract's shortfall below its basis", () => {
  const payment = (over: Record<string, number>) =>
    ({
      installment: {
        kind: "ESCROW",
        receivedOn: "2027-06-01",
        saleMonthIndex: 2026 * 12 + 5,
        receivedMonthIndex: 2027 * 12 + 5,
        sellingPrice: 400_000,
        contractBasis: 1_000_000,
        grossProfitRatio: 0,
        resolutionYear: 2027,
        lossAtResolution: 600_000,
        ...over,
      },
    }) as unknown as Parameters<typeof installmentSaid>[0];
  it("the d2c: a 400,000 contract on a 1,000,000 basis — the 600,000 is the shortfall: loss_at_resolution absent", () => {
    expect(installmentSaid(payment({}), null, [])).not.toContain(INSTALLMENT_SAID.lossAtResolution);
  });
  it("a stated price of 1,200,000 above the 900,000 paid on a 1,000,000 basis: 100,000 unrecovered beyond no shortfall → said", () => {
    expect(installmentSaid(payment({ sellingPrice: 1_200_000, lossAtResolution: 100_000 }), null, [])).toContain(INSTALLMENT_SAID.lossAtResolution);
  });
});

describe("the 83(b) facts carry the arm the predicate selects", () => {
  const FOUNDER = {
    id: "f",
    memberId: "A",
    issuerName: "Startup",
    kind: "FOUNDER_STOCK",
    shares: 1_000_000,
    grantedOn: null,
    grantedMonthOnly: false,
    acquiredOn: "2026-03-01",
    acquiredMonthOnly: false,
    pricePaidPerShare: 0.001,
    valueAtAcquisitionPerShare: 0.001,
    costBasisTotal: null,
    fmv409aPerShare: null,
    fmv409aOn: null,
    election83b: "NOT_SURE",
    qsbsAnswer: null,
    section1244Answer: null,
    vestingStartsOn: "2026-03-01",
    vestingStartsMonthOnly: false,
    vestingMonths: 48,
    cliffMonths: 12,
    vestingEveryMonths: 12,
    exerciseWindowDays: null,
    sourceType: "STATED_ESTIMATE",
    workStates: [],
  } as EngineEquityLot;
  const facts = (lot: EngineEquityLot, projectedYes: boolean) =>
    election83bFactsOf(lot, earlyTransferOf(lot, null), projectedYes, [], "2026-03-05", 2026 * 12);
  it("not sure + the pick = with → higher_is_with; the pick = without → no arm", () => {
    expect(facts(FOUNDER, true).said).toContain(ELECTION_83B_SAID.notSureProjectsWithout);
    expect(facts(FOUNDER, true).notSureArm).toBe("higher_is_with");
    expect(facts(FOUNDER, false).notSureArm).toBeUndefined();
    expect(facts({ ...FOUNDER, election83b: "YES" }, true).notSureArm).toBeUndefined();
  });
  it("lastDay's arm: full_day on a dated transfer, month_only on a transfer known by its month", () => {
    expect(facts(FOUNDER, false).lastDayArm).toBe("full_day");
    expect(facts({ ...FOUNDER, acquiredMonthOnly: true }, false).lastDayArm).toBe("month_only");
  });
});
