import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import { exchangeLinesContractError, exchangeLotRefusal, exchangeOutcome, exchangesOfLines, isBuyerStockRoleLine, isExchangeCashLine, projectedReorgColumn, REORG_SAID, statedReorgAnswer, type ExchangeLine, type ExchangeLotFacts } from "../../tax/reorganization.js";

const DEAL = { cash: 300_000, stockValue: 700_000 } as const;

function taxOnGain(longTermGain: number): { delta: number; amt: number; niit: number } {
  const base = { ...emptyTaxableIncome(), w2Wages: 200_000 };
  const b = computeAnnualTax(base, "MARRIED_FILING_JOINTLY", "TX", 2026);
  const w = computeAnnualTax({ ...base, longTermCapitalGains: longTermGain }, "MARRIED_FILING_JOINTLY", "TX", 2026);
  return { delta: Math.round((w.totalTax - b.totalTax) * 100) / 100, amt: w.amt.amtLiability, niit: w.niit };
}

describe("the worked examples EXACTLY, both columns", () => {
  it("basis 100,000 — tax-free recognises the cash (300,000), defers 600,000, new basis 100,000", () => {
    const o = exchangeOutcome({ basis: 100_000, ...DEAL }, "TAX_FREE");
    expect(o).toEqual({ column: "TAX_FREE", realised: 900_000, recognised: 300_000, deferred: 600_000, newBasis: 100_000, lossNotCounted: 0 });
    expect(taxOnGain(o.recognised)).toEqual({ delta: 54_500, amt: 0, niit: 9_500 });
  });
  it("basis 100,000 — taxable recognises the whole 900,000, new basis = the value 700,000; tax $192,213", () => {
    const o = exchangeOutcome({ basis: 100_000, ...DEAL }, "TAXABLE");
    expect(o).toEqual({ column: "TAXABLE", realised: 900_000, recognised: 900_000, deferred: 0, newBasis: 700_000, lossNotCounted: 0 });
    expect(taxOnGain(o.recognised)).toEqual({ delta: 192_213, amt: 2_208, niit: 32_300 });
  });
  it("basis 900,000 — both columns recognise 100,000 (the gain, below the cash); new basis 700,000; tax $16,900", () => {
    for (const column of ["TAX_FREE", "TAXABLE"] as const) {
      const o = exchangeOutcome({ basis: 900_000, ...DEAL }, column);
      expect(o.recognised, column).toBe(100_000);
      expect(o.newBasis, column).toBe(700_000);
      expect(o.deferred, column).toBe(0);
      expect(taxOnGain(o.recognised), column).toEqual({ delta: 16_900, amt: 0, niit: 1_900 });
    }
  });
  it("basis 1,200,000 — tax-free recognises 0 (§356(c)), new basis 900,000; taxable recognises 0, a 200,000 loss not counted, new basis 700,000", () => {
    expect(exchangeOutcome({ basis: 1_200_000, ...DEAL }, "TAX_FREE")).toEqual({
      column: "TAX_FREE",
      realised: -200_000,
      recognised: 0,
      deferred: -200_000,
      newBasis: 900_000,
      lossNotCounted: 0,
    });
    expect(exchangeOutcome({ basis: 1_200_000, ...DEAL }, "TAXABLE")).toEqual({
      column: "TAXABLE",
      realised: -200_000,
      recognised: 0,
      deferred: 0,
      newBasis: 700_000,
      lossNotCounted: 200_000,
    });
    expect(taxOnGain(0).delta).toBe(0);
  });
  it("the tax-free basis never goes below 0, and recognised + newBasis − basis = the cash taken out (the identity §358 keeps)", () => {
    for (const basis of [0, 50_000, 100_000, 300_000, 900_000, 1_000_000, 1_200_000]) {
      const o = exchangeOutcome({ basis, ...DEAL }, "TAX_FREE");
      expect(o.newBasis, String(basis)).toBeGreaterThanOrEqual(0);
      expect(o.newBasis + DEAL.cash - o.recognised, String(basis)).toBe(basis);
    }
  });
});

describe("the plan's pick — tax-free only on the stock line's own YES", () => {
  it("YES → tax-free; NO, NOT SURE, none, or a disagreement → taxable", () => {
    expect(projectedReorgColumn(["YES"])).toBe("TAX_FREE");
    expect(projectedReorgColumn(["YES", "YES"])).toBe("TAX_FREE");
    for (const a of [["NO"], ["NOT_SURE"], [null], [undefined], ["YES", "NO"], []]) {
      expect(projectedReorgColumn(a), JSON.stringify(a)).toBe("TAXABLE");
    }
    expect(statedReorgAnswer(["YES", "NO"])).toBeNull();
    expect(statedReorgAnswer(["NOT_SURE"])).toBe("NOT_SURE");
  });
});

const L = (over: Partial<ExchangeLine> & Record<string, unknown>): ExchangeLine => ({
  kind: "ONE_OFF_INFLOW",
  namesLot: true,
  equityLotId: "lot-1",
  startsAtYear: 2026,
  startsAtMonth: 6,
  ...over,
});
const CASH = L({ exitPayment: "CLOSING_CASH" });
const STOCK = L({ exitPayment: "BUYER_STOCK", reorgAnswer: "YES" });

describe("THE EXCHANGE — the lot's BUYER_STOCK line + its CLOSING_CASH line in the same month", () => {
  it("groups one exchange; the cash line is the exchange's, so the plain-sale reader skips it", () => {
    const lines = [CASH, STOCK];
    const g = exchangesOfLines(lines);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ lotId: "lot-1", startsAtYear: 2026, startsAtMonth: 6 });
    expect(g[0]!.stockLines).toEqual([STOCK]);
    expect(g[0]!.cashLines).toEqual([CASH]);
    expect(isExchangeCashLine(CASH, lines)).toBe(true);
  });
  it("CONTROLS — a cash line on another lot, in another month, or with no stock line is a plain SALE", () => {
    const otherLot = L({ exitPayment: "CLOSING_CASH", equityLotId: "lot-2" });
    const otherMonth = L({ exitPayment: "CLOSING_CASH", startsAtMonth: 7 });
    expect(isExchangeCashLine(otherLot, [otherLot, STOCK])).toBe(false);
    expect(isExchangeCashLine(otherMonth, [otherMonth, STOCK])).toBe(false);
    expect(isExchangeCashLine(CASH, [CASH])).toBe(false);
    // a pay line (wages) is never an exchange's cash
    const pay = L({ exitPayment: "CLOSING_CASH", incomeType: "W2_SALARY" });
    expect(isExchangeCashLine(pay, [pay, STOCK])).toBe(false);
  });
  it("an orphaned stock line (lot gone) is no exchange — but the cash arm still reads it as stock, never cash", () => {
    const orphan = L({ exitPayment: "BUYER_STOCK", equityLotId: null });
    expect(exchangesOfLines([CASH, orphan])).toEqual([]);
    expect(isBuyerStockRoleLine(orphan)).toBe(true);
    expect(isBuyerStockRoleLine(CASH)).toBe(false);
  });
});

describe("the BUYER_STOCK line's `sharesSold` names the exchanged shares; a cash line stating another count is a 400", () => {
  it("agreeing counts (or the cash line stating none) pass", () => {
    expect(exchangeLinesContractError([L({ exitPayment: "CLOSING_CASH", sharesSold: 3_000 }), L({ exitPayment: "BUYER_STOCK", sharesSold: 3_000 })])).toBeNull();
    expect(exchangeLinesContractError([CASH, L({ exitPayment: "BUYER_STOCK", sharesSold: 3_000 })])).toBeNull();
  });
  it("a cash line with a different count — or a count where the stock line exchanges the whole lot — is refused", () => {
    expect(exchangeLinesContractError([L({ exitPayment: "CLOSING_CASH", sharesSold: 2_000 }), L({ exitPayment: "BUYER_STOCK", sharesSold: 3_000 })])).toMatch(/sharesSold/);
    expect(exchangeLinesContractError([L({ exitPayment: "CLOSING_CASH", sharesSold: 2_000 }), STOCK])).toMatch(/sharesSold/);
    expect(
      exchangeLinesContractError([L({ exitPayment: "BUYER_STOCK", sharesSold: 1_000 }), L({ exitPayment: "BUYER_STOCK", sharesSold: 2_000 })]),
    ).toMatch(/sharesSold/);
  });
});

const LOT: ExchangeLotFacts = {
  kind: "BOUGHT",
  acquiredOn: "2023-01-01",
  acquiredMonthOnly: false,
  vestingStartsOn: null,
  vestingStartsMonthOnly: false,
  vestingMonths: null,
};
const DAY = "2026-06-01";

describe("which lots an exchange may read (422 refusals)", () => {
  it("bought, founder, and exercised or delivered shares of every kind pass", () => {
    for (const kind of ["BOUGHT", "FOUNDER_STOCK", "ISO", "NSO", "RSU"]) {
      expect(exchangeLotRefusal({ ...LOT, kind }, DAY, false), kind).toBeNull();
    }
  });
  it("an option or RSU lot with no exercise before the exchange is refused — unless the row exercises it", () => {
    for (const kind of ["ISO", "NSO", "RSU"]) {
      expect(exchangeLotRefusal({ ...LOT, kind, acquiredOn: null }, DAY, false), kind).toBe("exchange_needs_exercise");
      expect(exchangeLotRefusal({ ...LOT, kind, acquiredOn: "2026-09-01" }, DAY, false), kind).toBe("exchange_needs_exercise");
    }
    expect(exchangeLotRefusal({ ...LOT, kind: "NSO", acquiredOn: null }, DAY, true)).toBeNull();
    // a bought lot with no date is short term, never refused
    expect(exchangeLotRefusal({ ...LOT, acquiredOn: null }, DAY, false)).toBeNull();
  });
  it("vesting still running at the exchange is refused; a vesting that ended is not", () => {
    const vesting = { ...LOT, kind: "FOUNDER_STOCK", vestingStartsOn: "2023-01-01", vestingMonths: 48 };
    expect(exchangeLotRefusal(vesting, DAY, false)).toBe("exchange_unvested");
    expect(exchangeLotRefusal({ ...vesting, vestingMonths: 36 }, "2026-06-01", false)).toBeNull();
  });

  it("an ISO inside its §422 periods passes: the refusal code and its key are gone", () => {
    const iso = { ...LOT, kind: "ISO", acquiredOn: "2026-01-15" };
    expect(exchangeLotRefusal(iso, DAY, false)).toBeNull();
    expect(Object.values(REORG_SAID)).not.toContain("reorg.refusal.exchange_iso_taxable");
  });
});

describe("an exchanged lot's ESCROW / EARN_OUT line is held (400)", () => {
  it("BUYER_STOCK + CLOSING_CASH + ESCROW (or EARN_OUT) on one lot in one row: the contract refuses it", () => {
    for (const later of ["ESCROW", "EARN_OUT"]) {
      const lines = [CASH, STOCK, L({ exitPayment: later, startsAtYear: 2027 })];
      expect(exchangeLinesContractError(lines), later).toMatch(/not computed/);
    }
  });
  it("CONTROL — the same later payment on ANOTHER lot, or no exchange in the row, passes the contract", () => {
    expect(exchangeLinesContractError([CASH, STOCK, L({ exitPayment: "ESCROW", equityLotId: "lot-2", startsAtYear: 2027 })])).toBeNull();
    expect(exchangeLinesContractError([CASH, L({ exitPayment: "ESCROW", startsAtYear: 2027 })])).toBeNull();
  });
});
