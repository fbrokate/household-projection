import { describe, expect, it } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import type { YearResidency } from "../../tax/part-year-residency.js";
import { EQUITY_SOURCING_COPY, type SourcedPayLine } from "../../tax/equity-sourcing.js";

const mi = (year: number, month: number) => year * 12 + month - 1;

const payLine = (over: Partial<SourcedPayLine>): SourcedPayLine => ({
  kind: "RSU_VEST",
  amount: 300_000,
  eventMonthIndex: mi(2027, 1),
  grantMonthIndex: mi(2024, 1),
  firstVestMonthIndex: mi(2027, 1),
  vestsInStages: false,
  workRows: [],
  ...over,
});

const wages = (w: number, extra: Partial<TaxableIncome> = {}): TaxableIncome => ({ ...emptyTaxableIncome(), w2Wages: w, ...extra });

const caToTxJuly: YearResidency = {
  periods: [
    { stateCode: "CA", cityCode: null, fromMonth: 1 },
    { stateCode: "TX", cityCode: null, fromMonth: 7 },
  ],
};

describe("through the engine — a TX household (moved 1 Jan 2026), its CA-earned RSU vests 1 Jan 2027", () => {
  const pay = payLine({ workRows: [{ stateCode: "CA", months: 24 }, { stateCode: "TX", months: 12 }] });
  it("CA = 0.4 × the engine's full-year CA on $500,000 = 17,648.54; said by months", () => {
    // ENGINE-9X — the marginal is measured only when asked (`null` = "not measured"
    // otherwise), so this KAT, which reads it below, asks for it. A premise change by design,
    // not a figure change: asking moves no other field.
    const r = computeAnnualTax(wages(500_000, { sourcedPay: [pay] }), "SINGLE", "TX", 2027, 0, null, { marginalSubnational: true });
    const C = computeAnnualTax(wages(500_000), "SINGLE", "CA", 2027, 0).stateTax;
    expect(r.stateTax).toBeCloseTo(0.4 * C, 9);

    expect(r.stateTax).toBeCloseTo(17_648.544, 2);
    expect(r.cityTax).toBe(0);
    expect(r.equitySourcing?.says).toEqual([{ key: EQUITY_SOURCING_COPY.byMonths, slots: {} }]);
    // the marginal probe runs the same arm: CA's proration rises with the next dollar
    expect(r.marginalSubnationalRate).toBeGreaterThan(0);
  });
});

describe("an ASKED marginal on the worked example's plan runs the source arm one probe up", () => {
  const pay = payLine({ workRows: [{ stateCode: "CA", months: 24 }, { stateCode: "TX", months: 12 }] });
  it("marginal = (200,000 ÷ 500,100 × 44,132.66 − 0.4 × 44,121.36) ÷ 100 = 0.00990093181364; unasked it is null", () => {
    const income = wages(500_000, { sourcedPay: [pay] });
    const asked = computeAnnualTax(income, "SINGLE", "TX", 2027, 0, null, { marginalSubnational: true });

    expect(asked.stateTax).toBeCloseTo(17_648.544, 2);
    expect(computeAnnualTax(wages(500_100), "SINGLE", "CA", 2027, 0).stateTax).toBeCloseTo(44_132.66, 6);
    expect(asked.marginalSubnationalRate).toBeCloseTo(0.00990093181364, 10);
    expect(asked.marginalSubnationalRate).not.toBeCloseTo(0, 4);
    const plain = computeAnnualTax(income, "SINGLE", "TX", 2027, 0);
    expect(plain.marginalSubnationalRate).toBeNull();
    expect({ ...asked, marginalSubnationalRate: null }).toEqual(plain);
  });
});

describe("through the engine — an NYC household moved to FL (1 Jan 2026); its NSO is exercised 1 Jul 2027", () => {
  const pay = payLine({
    kind: "OPTION_SPREAD",
    amount: 100_000,
    eventMonthIndex: mi(2027, 7),
    firstVestMonthIndex: mi(2025, 1),
    workRows: [{ stateCode: "NY", months: 24 }, { stateCode: "FL", months: 18 }],
  });
  const fl: YearResidency = { periods: [{ stateCode: "FL", cityCode: null, fromMonth: 1 }] };
  it("NY = 0.4 × N(250k) = 6,351.86; the city is 0 (NYC charged would print 9,255.09)", () => {
    const r = computeAnnualTax(wages(250_000, { sourcedPay: [pay], residency: fl }), "SINGLE", "NY", 2027, 0, "NYC");
    const N = computeAnnualTax(wages(250_000), "SINGLE", "NY", 2027, 0).stateTax;
    expect(r.stateTax).toBeCloseTo(0.4 * N, 9);
    // N(250k, 2027) on §601(c)(1)(viii) + (d-6) = 15,879.662 → × 0.4.
    expect(r.stateTax).toBeCloseTo(6_351.8648, 2);
    expect(r.cityTax).toBe(0);
    expect(computeAnnualTax(wages(250_000), "SINGLE", "NY", 2027, 0, "NYC").cityTax).toBeCloseTo(9_255.09, 2);
  });
});

describe("CA → TX in July 2026; salary $300,000; an RSU of $300,000 vests 1 Feb as a CA resident", () => {
  const pay = payLine({ eventMonthIndex: mi(2026, 2), firstVestMonthIndex: mi(2026, 2), workRows: [{ stateCode: "CA", months: 25 }] });
  it("July counts to CA (the higher); CA = (175,000 + 300,000) ÷ 600,000 × C(600k) 55,111.85 = 43,630.21", () => {
    const C = computeAnnualTax(wages(600_000), "SINGLE", "CA", 2026).stateTax;

    expect(C).toBeCloseTo(55_111.847, 2);
    const r = computeAnnualTax(wages(600_000, { sourcedPay: [pay], residency: caToTxJuly }), "SINGLE", "CA", 2026);
    expect(r.residency?.rule).toBe("PART_YEAR");
    expect(r.residency?.moveMonth).toBe("OLD");
    expect(r.stateTax).toBeCloseTo((475_000 / 600_000) * C, 9);
    expect(r.stateTax).toBeCloseTo(43_630.212, 2); // 475/600 × 55,111.847
    // *red when* the pay is spread by months with the salary: 7/12 × C = 32,148.58
    const spread = computeAnnualTax(wages(600_000, { residency: caToTxJuly }), "SINGLE", "CA", 2026).stateTax;
    expect(spread).toBeCloseTo(32_148.577, 2);
    expect(r.stateTax).not.toBeCloseTo(spread, 0);
  });
  it("the twin — side pinned NEW, cpi 0: 0.75 × C(600k) 55,421.36 = 41,566.02", () => {
    const C0 = computeAnnualTax(wages(600_000), "SINGLE", "CA", 2026, 0).stateTax;

    expect(C0).toBeCloseTo(55_421.36, 2);
    const pinned: YearResidency = { ...caToTxJuly, moveMonth: "NEW" };
    const r = computeAnnualTax(wages(600_000, { sourcedPay: [pay], residency: pinned }), "SINGLE", "CA", 2026, 0);
    expect(r.stateTax).toBeCloseTo(41_566.02, 2); // 0.75 × 55,421.36
    expect(computeAnnualTax(wages(600_000, { residency: pinned }), "SINGLE", "CA", 2026, 0).stateTax).toBeCloseTo(27_710.68, 2);
  });
});

describe("as the worked example, but the RSU (granted 1 Jan 2024) vests 1 Oct 2026 as a TX resident; rows CA 30, TX 3", () => {
  const pay = payLine({ eventMonthIndex: mi(2026, 10), firstVestMonthIndex: mi(2026, 10), workRows: [{ stateCode: "CA", months: 30 }, { stateCode: "TX", months: 3 }] });
  it("CA-source 272,727.27 joins CA's period: (175,000 + 272,727.27) ÷ 600,000 × 55,111.85 = 41,125.13", () => {
    const C = computeAnnualTax(wages(600_000), "SINGLE", "CA", 2026).stateTax;
    const r = computeAnnualTax(wages(600_000, { sourcedPay: [pay], residency: caToTxJuly }), "SINGLE", "CA", 2026);
    expect(r.stateTax).toBeCloseTo(((175_000 + (300_000 * 30) / 33) / 600_000) * C, 9);

    expect(r.stateTax).toBeCloseTo(41_125.128, 2);
    // *red when* dated to TX unsourced (16,074.29), spread (32,148.58), or taxed as a
    // resident's (43,630.21)
    for (const red of [16_074.29, 32_148.58, 43_630.21]) expect(r.stateTax).not.toBeCloseTo(red, 0);
  });
});

describe("through the engine — byte-identical where no second state is named", () => {
  it("a line with no work-state rows, no residency", () => {
    const base = computeAnnualTax(wages(500_000), "SINGLE", "CA", 2027, 0);
    expect(computeAnnualTax(wages(500_000, { sourcedPay: [payLine({})] }), "SINGLE", "CA", 2027, 0)).toEqual(base);
  });
  it("rows naming only the residence and a no-tax state, a residency elsewhere all year", () => {
    const ca: YearResidency = { periods: [{ stateCode: "CA", cityCode: null, fromMonth: 1 }] };
    const pay = payLine({ workRows: [{ stateCode: "CA", months: 24 }, { stateCode: "TX", months: 12 }] });
    const base = computeAnnualTax(wages(500_000, { residency: ca }), "SINGLE", "TX", 2027, 0);
    expect(computeAnnualTax(wages(500_000, { residency: ca, sourcedPay: [pay] }), "SINGLE", "TX", 2027, 0)).toEqual(base);
  });
  it("a line dated in another year is not this year's", () => {
    const base = computeAnnualTax(wages(500_000), "SINGLE", "TX", 2027, 0);
    const pay = payLine({ eventMonthIndex: mi(2028, 1), workRows: [{ stateCode: "CA", months: 36 }] });
    expect(computeAnnualTax(wages(500_000, { sourcedPay: [pay] }), "SINGLE", "TX", 2027, 0)).toEqual(base);
  });
});
