/**
 * The installment method — The pure module and the engine-level KATs.
 *
 * The household: MFJ, Texas, wages $200,000 (tax(167,800) = 26,340). A figure dated after 2026
 * is absolute only on `computeAnnualTax` at cpi 0.
 */
import { describe, it, expect } from "vitest";
import { grossProfitRatio, installmentResidenceMonth, installmentSchedule, lotLinesByLot, residenceStateAt } from "../../tax/installment-sale.js";
import { splitSection1202 } from "../../tax/section-1202.js";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import type { CostLine } from "../../planning/cost-lines.js";

const MFJ = "MARRIED_FILING_JOINTLY" as const;
const m = (year: number, month: number) => year * 12 + month - 1;

describe("the gross-profit ratio", () => {
  it("(selling price − basis) ÷ selling price, in [0, 1]", () => {
    expect(grossProfitRatio(1_000_000, 200_000)).toBe(0.8);
    expect(grossProfitRatio(5_000_000, 500_000)).toBe(0.9);
    expect(grossProfitRatio(100_000, 300_000)).toBe(0); // no profit: every payment recovers basis
    expect(grossProfitRatio(0, 10)).toBe(0);
    expect(grossProfitRatio(1_000, -5)).toBe(1); // a negative basis reads 0
  });
});

describe("the schedule", () => {
  const sumOf = (xs: readonly { gain: number }[]) => xs.reduce((s, x) => s + x.gain, 0);

  it("ratio 80%: 2026 gain 720,000, 2027 gain 80,000; Σ = 1,000,000 − 200,000 exactly", () => {
    const s = installmentSchedule({
      basis: 200_000,
      saleMonthIndex: m(2026, 6),
      payments: [
        { monthIndex: m(2026, 6), amount: 900_000 },
        { monthIndex: m(2027, 6), amount: 100_000 },
      ],
    });
    expect(s.ratio).toBe(0.8);
    expect(s.sellingPrice).toBe(1_000_000);
    expect(s.payments.map((p) => p.gain)).toEqual([720_000, 80_000]);
    expect(s.payments.map((p) => p.basisRecovered)).toEqual([180_000, 20_000]);
    expect(sumOf(s.payments)).toBe(1_000_000 - 200_000);
    expect(s.resolutionYear).toBe(2027);
    expect(s.lossAtResolution).toBe(0);
  });

  it("an earn-out paid below its $2,000,000 maximum: 2,700,000 / 900,000 / a 100,000 loss in 2028; Σ = 4,000,000 − 500,000", () => {
    const s = installmentSchedule({
      basis: 500_000,
      saleMonthIndex: m(2026, 3),
      sellingPrice: 5_000_000,
      payments: [
        { monthIndex: m(2026, 3), amount: 3_000_000 },
        { monthIndex: m(2027, 3), amount: 1_000_000 },
        { monthIndex: m(2028, 3), amount: 0 },
      ],
    });
    expect(s.ratio).toBe(0.9);
    expect(s.payments.map((p) => p.gain)).toEqual([2_700_000, 900_000, -100_000]);
    expect(s.payments.map((p) => p.basisRecovered)).toEqual([300_000, 100_000, 100_000]);
    expect(sumOf(s.payments)).toBe(4_000_000 - 500_000);
    expect(s.resolutionYear).toBe(2028);
    expect(s.lossAtResolution).toBe(100_000);
  });

  it("the closing cash alone: 2026 keeps 720,000; 2027 books the 20,000 unrecovered basis as the loss", () => {
    const s = installmentSchedule({
      basis: 200_000,
      saleMonthIndex: m(2026, 6),
      sellingPrice: 1_000_000,
      payments: [
        { monthIndex: m(2026, 6), amount: 900_000 },
        { monthIndex: m(2027, 6), amount: 0 },
      ],
    });
    expect(s.payments.map((p) => p.gain)).toEqual([720_000, -20_000]);
    expect(s.lossAtResolution).toBe(20_000);
    expect(sumOf(s.payments)).toBe(900_000 - 200_000);
  });

  it("the resolution year's positive remainder is spread by amount (two payments in the last year)", () => {
    const s = installmentSchedule({
      basis: 200_000,
      saleMonthIndex: m(2026, 1),
      payments: [
        { monthIndex: m(2026, 1), amount: 600_000 },
        { monthIndex: m(2027, 3), amount: 300_000 },
        { monthIndex: m(2027, 9), amount: 100_000 },
      ],
    });
    expect(s.payments.map((p) => p.gain)).toEqual([480_000, 240_000, 80_000]);
    expect(sumOf(s.payments)).toBe(800_000);
  });

  it("a sale below basis: no gain on any payment; the last payment carries the whole loss", () => {
    const s = installmentSchedule({
      basis: 500_000,
      saleMonthIndex: m(2026, 1),
      payments: [
        { monthIndex: m(2026, 1), amount: 300_000 },
        { monthIndex: m(2027, 1), amount: 100_000 },
      ],
    });
    expect(s.payments.map((p) => p.gain)).toEqual([0, -100_000]);
    expect(s.lossAtResolution).toBe(100_000);
  });

  it("holds on awkward figures (a non-terminating ratio): Σ gains = Σ payments − basis to the cent", () => {
    const s = installmentSchedule({
      basis: 1_000_000,
      saleMonthIndex: m(2026, 5),
      payments: [
        { monthIndex: m(2026, 5), amount: 10_000_000 },
        { monthIndex: m(2027, 5), amount: 1_234_567.89 },
        { monthIndex: m(2028, 11), amount: 765_432.11 },
      ],
    });
    expect(sumOf(s.payments)).toBeCloseTo(12_000_000 - 1_000_000, 6);
  });
});

describe("(pure half) — the 10× prong offers the sale year's basis once, a payment year $0", () => {
  it("the first payment of the sale year carries the contract's whole basis; every other payment $0", () => {
    const s = installmentSchedule({
      basis: 200_000,
      saleMonthIndex: m(2026, 6),
      payments: [
        { monthIndex: m(2026, 6), amount: 900_000 },
        { monthIndex: m(2026, 11), amount: 50_000 },
        { monthIndex: m(2027, 6), amount: 50_000 },
      ],
    });
    expect(s.payments.map((p) => p.prongBasis)).toEqual([200_000, 0, 0]);
  });

  it("9,000,000 taken before, a 2027 gain of 2,000,000 → 1,000,000 excluded, 1,000,000 taxable", () => {
    const [sp] = splitSection1202([{ gain: 2_000_000, basis: 0, pct: 1, dollarCap: 10_000_000 }], 9_000_000);
    expect(sp).toEqual({ excluded: 1_000_000, section1202Gain: 0, longTerm: 1_000_000, takenIntoAccount: 1_000_000 });
  });

  it("a lot with basis 200,000: the payment year offers the prong $0 → still 1,000,000 / 1,000,000 (the red shape, the lot's basis offered, excludes all 2,000,000)", () => {
    const pay = installmentSchedule({
      basis: 200_000,
      saleMonthIndex: m(2026, 6),
      payments: [
        { monthIndex: m(2026, 6), amount: 9_200_000 },
        { monthIndex: m(2027, 6), amount: 2_000_000 },
      ],
    }).payments[1]!;
    expect(pay.prongBasis).toBe(0);
    const [ok] = splitSection1202([{ gain: 2_000_000, basis: pay.prongBasis, pct: 1, dollarCap: 10_000_000 }], 9_000_000);
    expect(ok!.excluded).toBe(1_000_000);
    expect(ok!.longTerm).toBe(1_000_000);
    const [red] = splitSection1202([{ gain: 2_000_000, basis: 200_000, pct: 1, dollarCap: 10_000_000 }], 9_000_000);
    expect(red!.excluded).toBe(2_000_000);
  });
});

describe("the engine-level KATs (`computeAnnualTax`; 2027 at cpi 0)", () => {
  const inc = (over: Partial<TaxableIncome>): TaxableIncome => ({ ...emptyTaxableIncome(), w2Wages: 200_000, ...over });
  const run = (over: Partial<TaxableIncome>, year: number) => computeAnnualTax(inc(over), MFJ, "TX", year, year > 2026 ? 0 : undefined);

  it("2026 — gain 720,000: +121,705 and NIIT 25,460; regular 148,045, TMT 137,253, AMT 0", () => {
    const base = run({}, 2026);
    const r = run({ longTermCapitalGains: 720_000 }, 2026);
    expect(r.federalIncomeTax - base.federalIncomeTax).toBeCloseTo(121_705, 6);
    expect(r.federalIncomeTax).toBeCloseTo(148_045, 6);
    expect(r.niit).toBeCloseTo(25_460, 6);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(137_253, 6);
    expect(r.amt.amtLiability).toBe(0);
  });

  it("2027 — gain 80,000: +12,000 and NIIT 1,140", () => {
    const base = run({}, 2027);
    const r = run({ longTermCapitalGains: 80_000 }, 2027);
    expect(r.federalIncomeTax - base.federalIncomeTax).toBeCloseTo(12_000, 6);
    expect(r.niit).toBeCloseTo(1_140, 6);
    expect(r.amt.amtLiability).toBe(0);
  });

  it("2026 — gain 2,700,000: regular 544,045, TMT 569,705, AMT 25,660, NIIT 100,700", () => {
    const r = run({ longTermCapitalGains: 2_700_000 }, 2026);
    expect(r.federalIncomeTax).toBeCloseTo(544_045, 6);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(569_705, 6);
    expect(r.amt.amtLiability).toBeCloseTo(25_660, 6);
    expect(r.niit).toBeCloseTo(100_700, 6);
  });

  it("2027 — gain 900,000: regular 184,045, TMT 186,253, AMT 2,208, NIIT 32,300", () => {
    const r = run({ longTermCapitalGains: 900_000 }, 2027);
    expect(r.federalIncomeTax).toBeCloseTo(184_045, 6);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(186_253, 6);
    expect(r.amt.amtLiability).toBeCloseTo(2_208, 6);
    expect(r.niit).toBeCloseTo(32_300, 6);
  });

  it("2027 — 1,000,000 taxable beside 1,000,000 excluded: +177,705, NIIT 36,100, AMT 15,208", () => {
    const base = run({}, 2027);
    const r = run({ longTermCapitalGains: 1_000_000, section1202ExcludedGain: 1_000_000 }, 2027);
    expect(r.federalIncomeTax - base.federalIncomeTax).toBeCloseTo(177_705, 6);
    expect(r.niit).toBeCloseTo(36_100, 6);
    expect(r.amt.amtLiability).toBeCloseTo(15_208, 6);
  });
});

describe("the (milestone, lot) grouper — the one grouper", () => {
  const line = (over: Partial<CostLine>): CostLine => ({
    kind: "ONE_OFF_INFLOW",
    label: "x",
    amount: 1,
    share: null,
    startsAtYear: 2026,
    startsAtMonth: 1,
    runsForMonths: null,
    namesLot: true,
    equityLotId: "lot-1",
    exitPayment: "CLOSING_CASH",
    ...over,
  });

  it("groups live lotted lines of the named roles by lot, in line order; orphans and other roles are not read", () => {
    const lines = [
      line({}),
      line({ exitPayment: "ESCROW" }),
      line({ equityLotId: "lot-2", exitPayment: "EARN_OUT" }),
      line({ equityLotId: null }),
      line({ exitPayment: "BUYER_STOCK" }),
      line({ kind: "ONE_OFF_INFLOW", exitPayment: "CLOSING_CASH", incomeType: "W2_SALARY" }), // pay, not a sale
      line({ kind: "MONTHLY_EXPENSE", equityLotId: null, namesLot: false, exitPayment: null }),
    ];
    expect([...lotLinesByLot(lines, ["SALE", "INSTALLMENT"])]).toEqual([
      ["lot-1", [0, 1]],
      ["lot-2", [2]],
    ]);
    expect([...lotLinesByLot(lines, ["BUYER_STOCK"])]).toEqual([["lot-1", [4]]]);
  });
});

describe("the state a later payment is dated to", () => {
  const CA = { stateCode: "CA", cityCode: null };
  const TX = { stateCode: "TX", cityCode: null };

  it("the residence at a month: the latest move on or before it", () => {
    expect(residenceStateAt(CA, [], m(2027, 3))).toBe("CA");
    expect(residenceStateAt(CA, [{ monthIndex: m(2026, 9), toStateCode: "TX" }], m(2026, 6))).toBe("CA");
    expect(residenceStateAt(CA, [{ monthIndex: m(2026, 9), toStateCode: "TX" }], m(2026, 9))).toBe("TX");
    expect(residenceStateAt(CA, [{ monthIndex: m(2026, 9), toStateCode: "TX" }], m(2027, 1))).toBe("TX");
  });

  it("received in the sale's year → the SALE month (the residence at the sale)", () => {
    const moves = [{ monthIndex: m(2026, 9), toStateCode: "TX" }];
    expect(installmentResidenceMonth(CA, moves, m(2026, 6), m(2026, 12))).toEqual({ month: 6, notComputedState: null });
  });

  it("later, the payment's year lives in the sale's state for a period → that period's first month", () => {
    // Sold in California in 2026; moved to Texas in July 2027; paid in November 2027 → January
    // (California).
    const moves = [{ monthIndex: m(2027, 7), toStateCode: "TX" }];
    expect(installmentResidenceMonth(CA, moves, m(2026, 6), m(2027, 11))).toEqual({ month: 1, notComputedState: null });
  });

  it("the exception: sold while in a state with no income tax → the RECEIPT month (the receipt-year state may tax it)", () => {
    const moves = [{ monthIndex: m(2026, 9), toStateCode: "CA" }];
    expect(installmentResidenceMonth(TX, moves, m(2026, 6), m(2027, 6))).toEqual({ month: 6, notComputedState: null });
  });

  it("the exception comes FIRST: sold in Texas Jun 2026, moved to California Jul 2027, paid Nov 2027 → the RECEIPT month (11), never Texas's January", () => {
    const moves = [{ monthIndex: m(2027, 7), toStateCode: "CA" }];
    expect(installmentResidenceMonth(TX, moves, m(2026, 6), m(2027, 11))).toEqual({ month: 11, notComputedState: null });
  });

  it("the gap: sold in California, left before the payment year → the receipt month, California NOT COMPUTED", () => {
    const moves = [{ monthIndex: m(2026, 9), toStateCode: "TX" }];
    expect(installmentResidenceMonth(CA, moves, m(2026, 6), m(2027, 6))).toEqual({ month: 6, notComputedState: "CA" });
  });
});
