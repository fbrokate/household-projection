/** A lot's basis — The one producer. */
import { describe, it, expect } from "vitest";
import { lotAcquiredOnCautious, lotBasisForShares, saleSharesRefusal } from "../../tax/lot-basis.js";

const lot = (over: Partial<Parameters<typeof lotBasisForShares>[0]> = {}) => ({
  kind: "BOUGHT",
  shares: 10_000,
  pricePaidPerShare: null,
  valueAtAcquisitionPerShare: null,
  costBasisTotal: null,
  ...over,
});

describe("the order: a stated total, else the kind's per-share facts, each missing $0", () => {
  it("strike $2 + spread $28 = $30 a share → $300,000 for 10,000", () => {
    expect(lotBasisForShares(lot({ kind: "NSO", pricePaidPerShare: 2, valueAtAcquisitionPerShare: 30 }), 10_000)).toEqual({
      basis: 300_000,
      from: "PER_SHARE",
      missing: [],
    });
  });

  it("an NSO with no value at exercise is its strike, and says the value is missing", () => {
    expect(lotBasisForShares(lot({ kind: "NSO", pricePaidPerShare: 2 }), null)).toEqual({
      basis: 20_000,
      from: "PER_SHARE",
      missing: ["valueAtAcquisitionPerShare"],
    });
  });

  it("RSU → the value at vest; ISO → the strike", () => {
    expect(lotBasisForShares(lot({ kind: "RSU", valueAtAcquisitionPerShare: 12 }), null).basis).toBe(120_000);
    expect(lotBasisForShares(lot({ kind: "ISO", pricePaidPerShare: 1, valueAtAcquisitionPerShare: 15 }), null).basis).toBe(10_000);
  });

  it("a BOUGHT lot with no price is $0, though a value and a 409A are on file", () => {
    const b = lotBasisForShares({ ...lot({ valueAtAcquisitionPerShare: 25 }), fmv409aPerShare: 9 } as never, null);
    expect(b).toEqual({ basis: 0, from: "PER_SHARE", missing: ["pricePaidPerShare"] });
  });

  it("the worked example's RSU arm: a missing vest value is $0, NEVER filled from the price paid", () => {
    expect(lotBasisForShares(lot({ kind: "RSU", pricePaidPerShare: 5 }), null)).toEqual({
      basis: 0,
      from: "PER_SHARE",
      missing: ["valueAtAcquisitionPerShare"],
    });
  });

  it("an RSU with no vest value is $0", () => {
    expect(lotBasisForShares(lot({ kind: "RSU", pricePaidPerShare: 0 }), null)).toEqual({
      basis: 0,
      from: "PER_SHARE",
      missing: ["valueAtAcquisitionPerShare"],
    });
  });

  it("a stated total wins over every per-share fact", () => {
    expect(lotBasisForShares(lot({ costBasisTotal: 100_000, pricePaidPerShare: 50 }), null)).toEqual({
      basis: 100_000,
      from: "STATED_TOTAL",
      missing: [],
    });
  });
});

describe("the kinds did not name, and the share sold", () => {
  it("FOUNDER_STOCK reads as BOUGHT (the price paid)", () => {
    expect(lotBasisForShares(lot({ kind: "FOUNDER_STOCK", pricePaidPerShare: 0.001 }), null).basis).toBeCloseTo(10, 9);
  });

  it("UNKNOWN: costBasisTotal, else price × shares, else $0", () => {
    expect(lotBasisForShares(lot({ kind: "UNKNOWN", costBasisTotal: 7_000, pricePaidPerShare: 3 }), null).basis).toBe(7_000);
    expect(lotBasisForShares(lot({ kind: "UNKNOWN", pricePaidPerShare: 3 }), null).basis).toBe(30_000);
    expect(lotBasisForShares(lot({ kind: "UNKNOWN", valueAtAcquisitionPerShare: 30 }), null).basis).toBe(0);
  });

  it("a partial sale takes basis × sharesSold / shares; null sells the whole lot", () => {
    expect(lotBasisForShares(lot({ costBasisTotal: 100_000 }), 2_500).basis).toBe(25_000);
    expect(lotBasisForShares(lot({ pricePaidPerShare: 4 }), 2_500).basis).toBe(10_000);
    expect(lotBasisForShares(lot({ pricePaidPerShare: 4 }), null).basis).toBe(40_000);
  });

  it("a stated total with no share count cannot be shared out → $0, said", () => {
    expect(lotBasisForShares(lot({ shares: null, costBasisTotal: 100_000 }), 2_500)).toEqual({
      basis: 0,
      from: "STATED_TOTAL",
      missing: ["shares"],
    });
  });

  it("the over-sale refusal: lines summed per lot against its shares; an unknown count is not checked", () => {
    const held = (id: string) => (id === "a" ? 10_000 : null);
    expect(saleSharesRefusal([{ equityLotId: "a", sharesSold: 6_000 }, { equityLotId: "a", sharesSold: 4_000 }], held)).toBeNull();
    expect(saleSharesRefusal([{ equityLotId: "a", sharesSold: 6_000 }, { equityLotId: "a", sharesSold: 4_001 }], held)).toEqual({
      code: "sale_shares_exceed_lot",
      lineIndex: 1,
    });
    expect(saleSharesRefusal([{ equityLotId: "a", sharesSold: null }, { equityLotId: "a", sharesSold: 1 }], held)?.lineIndex).toBe(1);
    expect(saleSharesRefusal([{ equityLotId: "b", sharesSold: 1e9 }], held)).toBeNull();
  });

  it("the lot's other rows count: 10,000 sold elsewhere leaves nothing; a second SALE on a lot of unknown size is refused", () => {
    const held = (id: string) => (id === "a" ? 10_000 : null);
    expect(saleSharesRefusal([{ equityLotId: "a", sharesSold: null }], held, [{ equityLotId: "a", sharesSold: null }])).toEqual({
      code: "sale_shares_exceed_lot",
      lineIndex: 0,
    });
    expect(saleSharesRefusal([{ equityLotId: "a", sharesSold: 4_000 }], held, [{ equityLotId: "a", sharesSold: 6_000 }])).toBeNull();
    expect(saleSharesRefusal([{ equityLotId: "a", sharesSold: 4_001 }], held, [{ equityLotId: "a", sharesSold: 6_000 }])?.lineIndex).toBe(0);
    expect(saleSharesRefusal([{ equityLotId: "b", sharesSold: 1 }], held)).toBeNull();
    expect(saleSharesRefusal([{ equityLotId: "b", sharesSold: 1 }], held, [{ equityLotId: "b", sharesSold: 1 }])?.lineIndex).toBe(0);
    expect(saleSharesRefusal([{ equityLotId: "b", sharesSold: 1 }, { equityLotId: "b", sharesSold: 1 }], held)?.lineIndex).toBe(1);
  });

  it("lotAcquiredOnCautious — a month-only answer on its LAST day", () => {
    expect(lotAcquiredOnCautious({ acquiredOn: "2025-08-01", acquiredMonthOnly: true })).toBe("2025-08-31");
    expect(lotAcquiredOnCautious({ acquiredOn: "2025-08-15", acquiredMonthOnly: false })).toBe("2025-08-15");
    expect(lotAcquiredOnCautious({ acquiredOn: null, acquiredMonthOnly: false })).toBeNull();
  });
});
