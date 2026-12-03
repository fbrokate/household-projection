import { describe, it, expect } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import { ISO_DISPOSITION_SAID, isoDisposition, isoExerciseOnFile, type IsoDispositionLot } from "../../tax/iso-dispositions.js";

const MFJ = "MARRIED_FILING_JOINTLY" as const;

/** The KAT household with `over` added. */
const income = (over: Partial<TaxableIncome> = {}): TaxableIncome => ({ ...emptyTaxableIncome(), w2Wages: 250_000, ...over });
const tax = (i: TaxableIncome, year = 2026, cpi?: number) => computeAnnualTax(i, MFJ, "TX", year, cpi);
/** Form 1040 line 24 here: the regular tax after credits + NIIT (no state, no SE). */
const fed = (i: TaxableIncome, year = 2026, cpi?: number) => tax(i, year, cpi).federalTotalTax;

function lot(over: Partial<IsoDispositionLot> = {}): IsoDispositionLot {
  return {
    id: "lot-iso",
    kind: "ISO",
    shares: 10_000,
    grantedOn: "2025-03-01",
    grantedMonthOnly: false,
    acquiredOn: "2025-06-01",
    acquiredMonthOnly: false,
    pricePaidPerShare: 1,
    valueAtAcquisitionPerShare: 5,
    costBasisTotal: null,
    ...over,
  };
}
const fromLot = (l: IsoDispositionLot) => isoExerciseOnFile(l, null);
const sell = (l: IsoDispositionLot, soldOn: string, perShare: number, sharesSold: number | null = null) =>
  isoDisposition(l, fromLot(l), { soldOn, proceeds: perShare * (sharesSold ?? l.shares!), sharesSold });
/** The disposition, as `TaxableIncome` fields by character. */
const fields = (d: ReturnType<typeof isoDisposition>): Partial<TaxableIncome> => ({
  nonFicaCompensation: d.pay,
  ...(d.longTerm ? { longTermCapitalGains: d.gain } : { shortTermCapitalGains: d.gain }),
  ...(d.amtDispositionAdjustment !== 0 ? { amtDispositionAdjustment: d.amtDispositionAdjustment } : {}),
  ...(d.isoDispositionAmtReversal !== 0 ? { isoDispositionAmtReversal: d.isoDispositionAmtReversal } : {}),
});

const CASE_5A = sell(lot(), "2026-03-01", 25);

const LOT_B = lot({ acquiredOn: "2025-03-01" });
const CASE_5B = sell(LOT_B, "2026-04-01", 25);

describe("a sale within a year of exercise", () => {
  it("the split: pay min(4, 24) × 10,000 = 40,000; gain 250,000 − 50,000 = 200,000, SHORT term", () => {
    expect(CASE_5A.qualifying).toBe(false);
    expect(CASE_5A.pay).toBe(40_000);
    expect(CASE_5A.basis).toBe(50_000);
    expect(CASE_5A.gain).toBe(200_000);
    expect(CASE_5A.longTerm).toBe(false);
    expect(CASE_5A.longTermFrom).toBe("2026-06-02");
  });
  it("both dates shown: long term from 2 Jun 2026; the grant test met from 2 Mar 2027", () => {
    expect(CASE_5A.exerciseTestFrom).toBe("2026-06-02");
    expect(CASE_5A.grantTestFrom).toBe("2027-03-02");
    expect(CASE_5A.said).toEqual(expect.arrayContaining([ISO_DISPOSITION_SAID.qualifiesFrom, ISO_DISPOSITION_SAID.disqualifyingPay]));
  });
  it("tax 107,008 = tax(457,800) 99,408 + NIIT 3.8% × 200,000 (7,600); the general rule alone 108,528", () => {
    const r = tax(income(fields(CASE_5A)));
    expect(r.federalTotalTax).toBeCloseTo(107_008, 2);
    expect(r.federalIncomeTax).toBeCloseTo(99_408, 2);
    expect(r.niit).toBeCloseTo(7_600, 2);
    expect(fed(income({ shortTermCapitalGains: 240_000 }))).toBeCloseTo(108_528, 2);
  });
  it("AMT: the 2025 preference is reversed (−40,000) → AMTI 450,000, TMT 81,854 < regular, no AMT", () => {
    expect(CASE_5A.isoDispositionAmtReversal).toBe(-40_000);
    expect(CASE_5A.amtDispositionAdjustment).toBe(0);
    const r = tax(income(fields(CASE_5A)));
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(81_854, 2);
    expect(r.amt.amtLiability).toBe(0);
  });
});

describe("long term, under two years from grant", () => {
  it("pay 40,000 + long-term gain 200,000; the reversal −40,000 and no line-13 adjustment", () => {
    expect(CASE_5B.qualifying).toBe(false);
    expect(CASE_5B.longTerm).toBe(true);
    expect([CASE_5B.pay, CASE_5B.gain]).toEqual([40_000, 200_000]);
    expect(CASE_5B.isoDispositionAmtReversal).toBe(-40_000);
    expect(CASE_5B.amtDispositionAdjustment).toBe(0);
  });
  it("$84,668 = 47,068 + 30,000 + NIIT 7,600; the general rule alone (all long-term gain) $82,588 — the understatement, 2,080", () => {
    expect(fed(income(fields(CASE_5B)))).toBeCloseTo(84_668, 2);
    expect(fed(income({ longTermCapitalGains: 240_000 }))).toBeCloseTo(82_588, 2);
  });
  it("AMT: AMTI 450,000; line 13 = 200,000 (the AMT gain is the regular gain) → TMT 28,548 + 30,000 = 58,548 < 77,068", () => {
    const r = tax(income(fields(CASE_5B)));
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(58_548, 2);
    expect(r.federalIncomeTax).toBeCloseTo(77_068, 2);
    expect(r.amt.amtLiability).toBe(0);
  });
});

describe("the reversal never refigures line 13", () => {
  it("+ $25,000 carried in: used = min(25,000, 77,068 − 58,548) = 18,520 (red: 14,120 at TMT 62,948)", () => {
    const r = tax(income({ ...fields(CASE_5B), minimumTaxCreditAvailable: 25_000 }));
    expect(r.amt.creditUsed).toBeCloseTo(18_520, 2);
    expect(r.amt.creditGenerated).toBe(0);
  });
  it("CONTROL — the same −40,000 put on amtDispositionAdjustment gives HEAD's 62,948", () => {
    const r = tax(income({ nonFicaCompensation: 40_000, longTermCapitalGains: 200_000, amtDispositionAdjustment: -40_000 }));
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(62_948, 2);
  });
});

describe("the lesser-of arm, §422(c)(2)", () => {
  // Exercised Jan 2026 (strike 1, value 5, 10,000), sold Nov 2026 at 3.
  const l = lot({ grantedOn: "2025-06-01", acquiredOn: "2026-01-15" });
  const d = sell(l, "2026-11-01", 3);
  it("pay = min(40,000, 20,000) = 20,000; gain 0; same year — no preference, no reversal; said", () => {
    expect([d.pay, d.gain, d.isoDispositionAmtReversal, d.amtDispositionAdjustment]).toEqual([20_000, 0, 0, 0]);
    expect(d.said).toContain(ISO_DISPOSITION_SAID.lesserOfAssumesLossRecognised);
  });
  it("tax 37,468 + 24% × 20,000 = 42,268, NIIT 0, TMT 33,748", () => {
    const r = tax(income(fields(d)));
    expect(r.federalTotalTax).toBeCloseTo(42_268, 2);
    expect(r.niit).toBe(0);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(33_748, 2);
    expect(fed(income({ shortTermCapitalGains: 20_000 }))).toBeCloseTo(43_028, 2);
    expect(fed(income({ nonFicaCompensation: 40_000 }))).toBeCloseTo(47_068, 2);
  });
});

describe("exercised and sold the same day at $16", () => {
  const l = lot({ shares: 20_000, grantedOn: "2024-01-01", acquiredOn: "2026-06-15", valueAtAcquisitionPerShare: 16 });
  const d = sell(l, "2026-06-15", 16);
  it("$300,000 of pay, no gain, no preference", () => {
    expect([d.pay, d.gain, d.isoDispositionAmtReversal]).toEqual([300_000, 0, 0]);
  });
  it("118,768.50 (increment 81,300.50); NIIT 0; FICA unchanged at 15,064; TMT 109,854 < regular", () => {
    const r = tax(income(fields(d)));
    expect(r.federalIncomeTax).toBeCloseTo(118_768.5, 2);
    expect(r.federalIncomeTax - tax(income()).federalIncomeTax).toBeCloseTo(81_300.5, 2);
    expect(r.niit).toBe(0);
    expect(r.ficaTax).toBeCloseTo(15_064, 2);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(109_854, 2);
    expect(r.amt.amtLiability).toBe(0);
  });
});

describe("the pay never enters the earner rows", () => {
  it("FICA on the wages alone (red: 22,114 = +Medicare 4,350 + Additional 2,700)", () => {
    expect(tax(income({ nonFicaCompensation: 300_000 })).ficaTax).toBeCloseTo(15_064, 2);
  });
  it("one earner on $100,000 + $50,000 of disposition pay: SS 6,200 + Medicare 1,450 = 7,650 (red: SS +3,100)", () => {
    const r = tax({ ...emptyTaxableIncome(), w2Wages: 100_000, nonFicaCompensation: 50_000 });
    expect(r.ficaTax).toBeCloseTo(7_650, 2);
    expect(r.selfEmploymentTax).toBe(0);
  });
  it("with explicit earner rows the same: only the rows' wages are FICA wages", () => {
    const r = tax({
      ...emptyTaxableIncome(),
      w2Wages: 100_000,
      nonFicaCompensation: 50_000,
      earners: [{ w2Wages: 100_000, selfEmploymentIncome: 0 }],
    });
    expect(r.ficaTax).toBeCloseTo(7_650, 2);
  });
});

describe("the pay is in provisional income: a retiree with Social Security", () => {
  const retiree = (over: Partial<TaxableIncome>) => ({ ...emptyTaxableIncome(), socialSecurityBenefits: 40_000, pensionIncome: 20_000, ...over });
  it("$30,000 of disposition pay taxes Social Security exactly as $30,000 of other ordinary income does", () => {
    const a = tax(retiree({ nonFicaCompensation: 30_000 }));
    const b = tax(retiree({ otherIncome: 30_000 }));
    expect(a.agi).toBeCloseTo(b.agi, 6);
    expect(a.federalIncomeTax).toBeCloseTo(b.federalIncomeTax, 6);
  });
  it("and more Social Security is taxable than without it (red: the AGI rises by the pay alone)", () => {
    const a = tax(retiree({ nonFicaCompensation: 30_000 }));
    const none = tax(retiree({}));
    expect(a.agi - none.agi).toBeGreaterThan(30_000);
  });
});

describe("§422(a)(1) the day after each anniversary", () => {
  // Exercised 1 Mar 2025; granted 1 Mar 2024.
  const l = lot({ grantedOn: "2024-03-01", acquiredOn: "2025-03-01", valueAtAcquisitionPerShare: 5 });
  it("sold ON the 1st anniversary of exercise (and the 2nd of grant) → disqualifying", () => {
    expect(sell(l, "2026-03-01", 25).qualifying).toBe(false);
  });
  it("sold the day after → qualifying: no pay, all long-term gain 240,000", () => {
    const d = sell(l, "2026-03-02", 25);
    expect(d.qualifying).toBe(true);
    expect([d.pay, d.gain, d.longTerm]).toEqual([0, 240_000, true]);
  });
  it("the grant test alone: granted 1 Jun 2024, exercised 1 Mar 2025 → ON 1 Jun 2026 disqualifying, 2 Jun qualifying", () => {
    const g = lot({ grantedOn: "2024-06-01", acquiredOn: "2025-03-01" });
    expect(sell(g, "2026-06-01", 25).qualifying).toBe(false);
    expect(sell(g, "2026-06-02", 25).qualifying).toBe(true);
  });
  it("a month-only grant ('June 2024') reads its LAST day: the grant test is met from 1 Jul 2026", () => {
    const g = lot({ grantedOn: "2024-06-01", grantedMonthOnly: true, acquiredOn: "2025-03-01" });
    expect(sell(g, "2026-06-30", 25).grantTestFrom).toBe("2026-07-01");
    expect(sell(g, "2026-06-30", 25).qualifying).toBe(false);
    expect(sell(g, "2026-07-01", 25).qualifying).toBe(true);
  });
});

describe("no value at exercise: the cautious column follows the sale's character, said", () => {
  const l = lot({ acquiredOn: "2025-03-01", valueAtAcquisitionPerShare: null });
  it("short term → all gain, no pay; no reversal", () => {
    const d = sell(l, "2026-02-01", 25);
    expect([d.pay, d.gain, d.longTerm, d.isoDispositionAmtReversal]).toEqual([0, 240_000, false, 0]);
    expect(d.said).toContain(ISO_DISPOSITION_SAID.valueAtExerciseAsked);
  });
  it("long term → the whole spread up to the price is pay (240,000), no gain; no reversal", () => {
    const d = sell(l, "2026-04-01", 25);
    expect([d.pay, d.gain, d.longTerm, d.isoDispositionAmtReversal, d.amtDispositionAdjustment]).toEqual([240_000, 0, true, 0, 0]);
    expect(d.said).toContain(ISO_DISPOSITION_SAID.valueAtExerciseAsked);
  });
});

describe("a missing grant date reads DISQUALIFYING, said; a missing exercise day is short term", () => {
  it("no grant date: the worked example's facts held three years → still disqualifying (pay 40,000)", () => {
    const d = sell(lot({ grantedOn: null, acquiredOn: "2023-03-01" }), "2026-04-01", 25);
    expect(d.qualifying).toBe(false);
    expect(d.pay).toBe(40_000);
    expect(d.said).toContain(ISO_DISPOSITION_SAID.grantDateMissing);
  });
  it("no exercise day (no line, no acquiredOn): short term, disqualifying, no reversal; said", () => {
    const d = sell(lot({ acquiredOn: null }), "2027-04-01", 25);
    expect([d.qualifying, d.longTerm, d.pay, d.isoDispositionAmtReversal]).toEqual([false, false, 40_000, 0]);
    expect(d.said).toContain(ISO_DISPOSITION_SAID.exerciseDayMissing);
  });
});

describe("the reversal undoes only a preference that was counted", () => {
  const l = lot({ acquiredOn: null, valueAtAcquisitionPerShare: 9 });
  const at = (y: number, m: number) => y * 12 + m - 1;
  it("an in-plan exercise the ISO-exercise computed (value 5): the line month on its LAST day, the ISO-exercise value, reversal −40,000", () => {
    const ex = isoExerciseOnFile(l, { monthIndex: at(2025, 6), figure: { computed: true, valuePerShare: 5 } });
    expect(ex).toEqual({ from: "PLAN_LINE", exercisedOn: "2025-06-30", valuePerShare: 5, lotDayDisagrees: false });
    const d = isoDisposition(l, ex, { soldOn: "2026-03-01", proceeds: 250_000, sharesSold: null });
    expect([d.pay, d.isoDispositionAmtReversal]).toEqual([40_000, -40_000]);
  });
  it("the ISO-exercise did NOT compute it (no / a stale 409A): no value — never the lot box-4 value — no reversal, no adjustment", () => {
    const ex = isoExerciseOnFile(l, { monthIndex: at(2025, 6), figure: { computed: false, valuePerShare: null } });
    expect(ex.valuePerShare).toBeNull();
    const d = isoDisposition(l, ex, { soldOn: "2026-03-01", proceeds: 250_000, sharesSold: null });
    expect([d.isoDispositionAmtReversal, d.amtDispositionAdjustment]).toEqual([0, 0]);
  });
  it("both present and disagreeing: the line wins and the lot's date is said", () => {
    const ex = isoExerciseOnFile(lot({ acquiredOn: "2025-01-10" }), { monthIndex: at(2025, 6), figure: { computed: true, valuePerShare: 5 } });
    expect(ex.exercisedOn).toBe("2025-06-30");
    expect(ex.lotDayDisagrees).toBe(true);
    const d = isoDisposition(lot({ acquiredOn: "2025-01-10" }), ex, { soldOn: "2026-03-01", proceeds: 250_000, sharesSold: null });
    expect(d.said).toContain(ISO_DISPOSITION_SAID.exerciseDayDisagrees);
  });
  it("CONTROL — the line and the lot naming the same month agree", () => {
    expect(isoExerciseOnFile(lot({ acquiredOn: "2025-06-01" }), { monthIndex: at(2025, 6), figure: null }).lotDayDisagrees).toBe(false);
  });
});

describe("a stated total that already holds the pay", () => {
  it("facts with the stated total 50,000 → basis 50,000, tax 107,008 (red: 90,000 → 92,688)", () => {
    const d = sell(lot({ costBasisTotal: 50_000 }), "2026-03-01", 25);
    expect(d.basis).toBe(50_000);
    expect(fed(income(fields(d)))).toBeCloseTo(107_008, 2);
    expect(fed(income({ nonFicaCompensation: 40_000, shortTermCapitalGains: 160_000, isoDispositionAmtReversal: -40_000 }))).toBeCloseTo(92_688, 2);
  });
  it("the same with 10,000 (the strike, as a 1099-B carries it) → 50,000, 107,008", () => {
    const d = sell(lot({ costBasisTotal: 10_000 }), "2026-03-01", 25);
    expect(d.basis).toBe(50_000);
    expect(fed(income(fields(d)))).toBeCloseTo(107_008, 2);
  });
  it("between the two (30,000) → read as part of the pay: 50,000, said; below the strike (6,000) → 6,000 + 40,000", () => {
    const mid = sell(lot({ costBasisTotal: 30_000 }), "2026-03-01", 25);
    expect(mid.basis).toBe(50_000);
    expect(mid.said).toContain(ISO_DISPOSITION_SAID.statedBasisReadWithPay);
    expect(sell(lot({ costBasisTotal: 6_000 }), "2026-03-01", 25).basis).toBe(46_000);
  });
});

describe("engine-level, the adjustment derived from the lot (absolute at cpi 0)", () => {
  // 20,000 ISOs, strike 1, value 16, exercised 2026, granted 2024, sold 2028 at 16:
  // qualifying.
  const l = lot({ shares: 20_000, grantedOn: "2024-01-01", acquiredOn: "2026-06-15", valueAtAcquisitionPerShare: 16 });
  const d = sell(l, "2028-03-01", 16);
  it("qualifying: no pay; long-term gain 300,000; the adjustment −300,000 (AMT gain 0)", () => {
    expect([d.qualifying, d.pay, d.gain, d.amtDispositionAdjustment, d.isoDispositionAmtReversal]).toEqual([true, 0, 300_000, -300_000, 0]);
  });
  it("2028 at cpi 0 with $63,466 carried in: regular 82,468, TMT 28,548, used 53,920, NIIT 11,400 (red: TMT 73,548, used 8,920)", () => {
    const r = tax(income({ ...fields(d), minimumTaxCreditAvailable: 63_466 }), 2028, 0);
    expect(r.federalIncomeTax + r.amt.creditUsed).toBeCloseTo(82_468, 2);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(28_548, 2);
    expect(r.amt.creditUsed).toBeCloseTo(53_920, 2);
    expect(63_466 - r.amt.creditUsed).toBeCloseTo(9_546, 2);
    expect(r.niit).toBeCloseTo(11_400, 2);
  });
});

describe("the two new fields at 0 are byte-identical to their absence", () => {
  it("every figure of the KAT household and of the worked example's income is unchanged", () => {
    expect(tax(income({ nonFicaCompensation: 0, isoDispositionAmtReversal: 0 }))).toEqual(tax(income()));
    const b = { longTermCapitalGains: 240_000 };
    expect(tax(income({ ...b, nonFicaCompensation: 0, isoDispositionAmtReversal: 0 }))).toEqual(tax(income(b)));
  });
  it("federally the pay is taxed exactly as `otherIncome` is (the oracle's stand-in)", () => {
    const a = tax(income({ nonFicaCompensation: 40_000, longTermCapitalGains: 200_000 }));
    const b = tax(income({ otherIncome: 40_000, longTermCapitalGains: 200_000 }));
    expect([a.federalIncomeTax, a.niit, a.ficaTax, a.agi]).toEqual([b.federalIncomeTax, b.niit, b.ficaTax, b.agi]);
  });
});
