/** A LOSS — The pure netting and the one tax path. */
import { describe, expect, it } from "vitest";
import {
  capitalLossCarryover,
  capitalLossStateAddBack,
  LOSS_SAID,
  netCapitalLosses,
  NO_CAPITAL_LOSS_CARRY,
  section1244AnnualCap,
  splitSection1244,
  type CapitalLossYearIn,
} from "../../tax/capital-loss.js";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import { allocateYearIncome, normalisePeriods } from "../../tax/part-year-residency.js";

const MFJ = "MARRIED_FILING_JOINTLY" as const;
const SINGLE = "SINGLE" as const;
const MFS = "MARRIED_FILING_SEPARATELY" as const;

const yearIn = (over: Partial<CapitalLossYearIn> = {}): CapitalLossYearIn => ({
  shortTermGains: 0,
  longTermGains: 0,
  rate28Gains: 0,
  shortTermLosses: 0,
  longTermLosses: 0,
  section1244Losses: { shortTerm: 0, longTerm: 0 },
  carryIn: NO_CAPITAL_LOSS_CARRY,
  ...over,
});

const wages = (w: number, over: Partial<TaxableIncome> = {}): TaxableIncome => ({
  ...emptyTaxableIncome(),
  w2Wages: w,
  ...over,
});
const tax26 = (income: TaxableIncome, status: "MARRIED_FILING_JOINTLY" | "SINGLE" | "MARRIED_FILING_SEPARATELY" = MFJ, year = 2026) =>
  computeAnnualTax(income, status, "TX", year, 0);

describe("capital-loss.ts — the pure rules", () => {
  it("§1211(b): the allowance is min($3,000, the net loss); $1,500 separate", () => {
    expect(netCapitalLosses(yearIn({ longTermLosses: 150_000 }), MFJ).allowedLoss).toBe(3_000);
    expect(netCapitalLosses(yearIn({ longTermLosses: 150_000 }), MFS).allowedLoss).toBe(1_500);
    expect(netCapitalLosses(yearIn({ longTermLosses: 2_000 }), MFJ).allowedLoss).toBe(2_000);
    expect(netCapitalLosses(yearIn({ longTermLosses: 2_000, longTermGains: 5_000 }), MFJ).allowedLoss).toBe(0);
  });

  it("worksheet: −150,000 long term, taxable income 164,800 → 147,000 carried long term", () => {
    const n = netCapitalLosses(yearIn({ longTermLosses: 150_000 }), MFJ);
    expect(n.longTermNet).toBe(-150_000);
    expect(n.netCapitalLoss).toBe(150_000);
    expect(capitalLossCarryover(n, 164_800)).toEqual({ shortTerm: 0, longTerm: 147_000 });
    // 2027: the carry alone, 3,000 more used.
    const n27 = netCapitalLosses(yearIn({ carryIn: { shortTerm: 0, longTerm: 147_000 } }), MFJ);
    expect(capitalLossCarryover(n27, 164_800)).toEqual({ shortTerm: 0, longTerm: 144_000 });
    // 2028: a 100,000 long-term gain fully offset, then 3,000 → 41,000.
    const n28 = netCapitalLosses(yearIn({ longTermGains: 100_000, carryIn: { shortTerm: 0, longTerm: 144_000 } }), MFJ);
    expect(n28.longTermCapitalGains).toBe(0);
    expect(n28.allowedLoss).toBe(3_000);
    expect(capitalLossCarryover(n28, 164_800)).toEqual({ shortTerm: 0, longTerm: 41_000 });
  });

  it("§1212(b)(2): the carry shrinks only by what the year could use — taxable income before the offset under 3,000", () => {
    const n = netCapitalLosses(yearIn({ longTermLosses: 10_000 }), MFJ);
    expect(capitalLossCarryover(n, -30_000)).toEqual({ shortTerm: 0, longTerm: 10_000 });
    expect(capitalLossCarryover(n, -1_000)).toEqual({ shortTerm: 0, longTerm: 8_000 });
  });

  it("the character carries: the allowance absorbs the short-term loss first (§1212(b)(2)(A))", () => {
    const n = netCapitalLosses(yearIn({ shortTermLosses: 2_000, longTermLosses: 10_000 }), MFJ);
    expect(n.allowedLoss).toBe(3_000);
    expect(capitalLossCarryover(n, 100_000)).toEqual({ shortTerm: 0, longTerm: 9_000 });
    const n2 = netCapitalLosses(yearIn({ shortTermLosses: 10_000, longTermLosses: 2_000 }), MFJ);
    expect(capitalLossCarryover(n2, 100_000)).toEqual({ shortTerm: 7_000, longTerm: 2_000 });
  });

  it("netting across characters: a long-term loss reduces a short-term gain, a short-term loss a long-term gain", () => {
    const a = netCapitalLosses(yearIn({ shortTermGains: 50_000, longTermLosses: 20_000 }), MFJ);
    expect([a.shortTermCapitalGains, a.longTermCapitalGains, a.netCapitalLoss]).toEqual([30_000, 0, 0]);
    const b = netCapitalLosses(yearIn({ longTermGains: 50_000, shortTermLosses: 20_000 }), MFJ);
    expect([b.shortTermCapitalGains, b.longTermCapitalGains, b.netCapitalLoss]).toEqual([0, 30_000, 0]);
    // No net loss → nothing carries.
    expect(capitalLossCarryover(b, 100_000)).toEqual(NO_CAPITAL_LOSS_CARRY);
  });

  it("§1(h)(4): the carry and a net short-term loss reduce the 28% (§1202) group FIRST", () => {
    const n = netCapitalLosses(yearIn({ longTermGains: 40_000, rate28Gains: 30_000, carryIn: { shortTerm: 0, longTerm: 20_000 } }), MFJ);
    expect([n.section1202Gain, n.longTermCapitalGains]).toEqual([10_000, 40_000]);
    const m = netCapitalLosses(yearIn({ longTermGains: 40_000, rate28Gains: 30_000, shortTermLosses: 35_000 }), MFJ);
    expect([m.section1202Gain, m.longTermCapitalGains, m.shortTermCapitalGains]).toEqual([0, 35_000, 0]);
    // A net loss of the 15% group reduces the 28% class (Notice 97-59).
    const k = netCapitalLosses(yearIn({ longTermGains: 10_000, longTermLosses: 25_000, rate28Gains: 30_000 }), MFJ);
    expect([k.section1202Gain, k.longTermCapitalGains]).toEqual([15_000, 0]);
  });

  it("the 3,000 is drawn short-term first (§1212(b)(2)(A)): the worked example's carry 9,000 LT / 0 ST (red: 7,000 LT + 2,000 ST)", () => {
    const d = netCapitalLosses(yearIn({ shortTermLosses: 2_000, longTermLosses: 10_000 }), MFJ);
    expect(capitalLossCarryover(d, 164_800)).toEqual({ shortTerm: 0, longTerm: 9_000 });
  });

  it("§1244(b): ordinary up to $100,000 joint / $50,000 otherwise, per year; the rest capital of its character", () => {
    expect(section1244AnnualCap(MFJ)).toBe(100_000);
    expect(section1244AnnualCap(SINGLE)).toBe(50_000);
    expect(section1244AnnualCap(MFS)).toBe(50_000);
    expect(splitSection1244({ shortTerm: 0, longTerm: 150_000 }, MFJ)).toEqual({ ordinary: 100_000, capitalShortTerm: 0, capitalLongTerm: 50_000 });
    expect(splitSection1244({ shortTerm: 30_000, longTerm: 40_000 }, SINGLE)).toEqual({ ordinary: 50_000, capitalShortTerm: 0, capitalLongTerm: 20_000 });
  });
});

describe("through computeAnnualTax (the one tax path), to the cent", () => {
  const base = tax26(wages(200_000));
  it("the frame: tax(167,800) = 26,340", () => {
    expect(base.taxableIncome).toBe(167_800);
    expect(base.federalIncomeTax).toBeCloseTo(26_340, 2);
    expect(base.capitalLoss).toBeUndefined();
  });

  it("2026: a worthless 150,000 long-term basis saves 660 and carries 147,000", () => {
    const r = tax26(wages(200_000, { longTermCapitalLoss: 150_000 }));
    expect(r.taxableIncome).toBe(164_800);
    expect(base.federalIncomeTax - r.federalIncomeTax).toBeCloseTo(660, 2);
    expect(r.totalTax - base.totalTax).toBeCloseTo(-660, 2);
    expect(r.capitalLoss!.carryforward).toEqual({ shortTerm: 0, longTerm: 147_000 });
  });

  it("2027 and 2028: 660 again, 144,000; the 100,000 gain fully offset, 41,000 carried", () => {
    const r27 = tax26(wages(200_000, { capitalLossCarryforward: { shortTerm: 0, longTerm: 147_000 } }), MFJ, 2027);
    const b27 = tax26(wages(200_000), MFJ, 2027);
    expect(b27.federalIncomeTax - r27.federalIncomeTax).toBeCloseTo(660, 2);
    expect(r27.capitalLoss!.carryforward).toEqual({ shortTerm: 0, longTerm: 144_000 });
    const r28 = tax26(
      wages(200_000, { longTermCapitalGains: 100_000, capitalLossCarryforward: { shortTerm: 0, longTerm: 144_000 } }),
      MFJ,
      2028,
    );
    const b28 = tax26(wages(200_000), MFJ, 2028);
    // Fully offset: the year with the gain pays 660 LESS than the year without it.
    expect(b28.totalTax - r28.totalTax).toBeCloseTo(660, 2);
    expect(r28.niit).toBe(0);
    expect(r28.capitalLoss!.carryforward).toEqual({ shortTerm: 0, longTerm: 41_000 });
  });

  it("§1244 qualifies — taxable 64,800, tax 7,280, saves 19,060, 47,000 carried; side by side with the worked example", () => {
    const yes = tax26(wages(200_000, { section1244Loss: { shortTerm: 0, longTerm: 150_000 } }));
    const no = tax26(wages(200_000, { longTermCapitalLoss: 150_000 }));
    expect(yes.agi).toBe(97_000);
    expect(yes.taxableIncome).toBe(64_800);
    expect(yes.federalIncomeTax).toBeCloseTo(7_280, 2);
    expect(base.federalIncomeTax - yes.federalIncomeTax).toBeCloseTo(19_060, 2);
    expect(yes.capitalLoss!.carryforward).toEqual({ shortTerm: 0, longTerm: 47_000 });
    expect(base.federalIncomeTax - no.federalIncomeTax).toBeCloseTo(660, 2);
    expect(no.capitalLoss!.carryforward).toEqual({ shortTerm: 0, longTerm: 147_000 });
  });

  it("through the engine: a 150,000 loss lowers AGI by 3,000, never by 150,000", () => {
    const r = tax26(wages(200_000, { longTermCapitalLoss: 150_000 }));
    expect(r.agi).toBe(197_000);
  });

  it("a NEGATIVE gain field is netted as a loss of its character, never an unlimited deduction", () => {
    const st = tax26(wages(200_000, { shortTermCapitalGains: -50_000 }));
    expect(st.agi).toBe(197_000);
    expect(st.capitalLoss!.carryforward).toEqual({ shortTerm: 47_000, longTerm: 0 });
    const lt = tax26(wages(200_000, { longTermCapitalGains: -50_000 }));
    expect(lt.agi).toBe(197_000);
    expect(lt.capitalLoss!.carryforward).toEqual({ shortTerm: 0, longTerm: 47_000 });
  });

  it("no negative long-term figure reaches Step 4 — a long-term −3,000 saves $660, never $0", () => {
    // Main printed fed 26,340 unchanged here: `ordinaryTaxable = taxable − preferential`
    // re-added a negative preferential.
    for (const income of [wages(200_000, { longTermCapitalGains: -3_000 }), wages(200_000, { longTermCapitalLoss: 3_000 })]) {
      const r = tax26(income);
      expect(base.federalIncomeTax - r.federalIncomeTax).toBeCloseTo(660, 2);
      expect(r.taxableIncome).toBe(164_800);
    }
    // And a long-term loss beside qualified dividends never nets against them: 4,000 QD stays
    // preferential.
    const qd = tax26(wages(200_000, { qualifiedDividends: 4_000, longTermCapitalLoss: 10_000 }));
    expect(qd.agi).toBe(201_000);
    expect(qd.capitalLoss!.carryforward).toEqual({ shortTerm: 0, longTerm: 7_000 });

    expect(qd.federalIncomeTax).toBeCloseTo(26_280, 2);
  });

  it("NIIT reads the netted gains; the $3,000 reduces OTHER investment income", () => {
    // 600,000 wages + 300,000 LT gain − 100,000 LT loss: NII 200,000.
    const r = tax26(wages(600_000, { longTermCapitalGains: 300_000, longTermCapitalLoss: 100_000 }));
    expect(r.niit).toBeCloseTo(0.038 * 200_000, 2);
    // 600,000 wages + 50,000 interest − a 100,000 net LT loss: NII 47,000.
    const k = tax26(wages(600_000, { investmentIncome: 50_000, longTermCapitalLoss: 100_000 }));
    expect(k.agi).toBe(647_000);
    expect(k.niit).toBeCloseTo(0.038 * 47_000, 2);
  });

  it("no loss, no carry, no negative gain → the result gains no key and every figure is the same", () => {
    const r = tax26(wages(200_000, { longTermCapitalGains: 10_000 }));
    expect(r.capitalLoss).toBeUndefined();
    expect("capitalLoss" in r).toBe(false);
  });
});

describe("the KATs, SIGNED, through computeAnnualTax to the cent", () => {
  it("the 28% group first: §1202 gain 20,000 + LT 20,000, LT carry-in 20,000 → federal 29,340.00 (red 30,740.00)", () => {
    const r = tax26(wages(200_000, { section1202Gain: 20_000, longTermCapitalGains: 20_000, capitalLossCarryforward: { shortTerm: 0, longTerm: 20_000 } }));
    expect(r.agi).toBe(220_000);
    expect(r.taxableIncome).toBe(187_800);
    expect(r.federalIncomeTax).toBeCloseTo(29_340, 2);
  });

  it("the low-income year: pension 33,000, LT carry-in 50,000 → AGI 30,000, taxable 0, federal 0, carried 49,200 (red 47,000); 20,000 → 50,000", () => {
    const r = tax26({ ...emptyTaxableIncome(), pensionIncome: 33_000, capitalLossCarryforward: { shortTerm: 0, longTerm: 50_000 } });
    expect(r.agi).toBe(30_000);
    expect(r.taxableIncome).toBe(0);
    expect(r.federalIncomeTax).toBe(0);
    expect(r.capitalLoss!.carryforward).toEqual({ shortTerm: 0, longTerm: 49_200 });
    const z = tax26({ ...emptyTaxableIncome(), pensionIncome: 20_000, capitalLossCarryforward: { shortTerm: 0, longTerm: 50_000 } });
    expect(z.capitalLoss!.carryforward).toEqual({ shortTerm: 0, longTerm: 50_000 });
  });

  it("ST 2,000 + LT 10,000: AGI 197,000, federal 25,680.00, carried 0 ST / 9,000 LT; next year (ST gain 2,000 + LT gain 9,000) 26,780.00 (red 26,640.00)", () => {
    const r = tax26(wages(200_000, { shortTermCapitalLoss: 2_000, longTermCapitalLoss: 10_000 }));
    expect(r.agi).toBe(197_000);
    expect(r.federalIncomeTax).toBeCloseTo(25_680, 2);
    expect(r.capitalLoss!.carryforward).toEqual({ shortTerm: 0, longTerm: 9_000 });
    const next = tax26(wages(200_000, { shortTermCapitalGains: 2_000, longTermCapitalGains: 9_000, capitalLossCarryforward: r.capitalLoss!.carryforward }));
    expect(next.federalIncomeTax).toBeCloseTo(26_780, 2);
  });

  it("the character of the carry: ST carry-in 10,000; ST gain 10,000 + LT gain 10,000 → federal 27,840.00 (red 28,540.00), NIIT 0", () => {
    const r = tax26(wages(200_000, { shortTermCapitalGains: 10_000, longTermCapitalGains: 10_000, capitalLossCarryforward: { shortTerm: 10_000, longTerm: 0 } }));
    expect(r.agi).toBe(210_000);
    expect(r.federalIncomeTax).toBeCloseTo(27_840, 2);
    expect(r.niit).toBe(0);
  });

  it("wages 300,000, interest 5,000, a long-term loss above 3,000 → NII 2,000, NIIT 76.00", () => {
    const r = tax26(wages(300_000, { investmentIncome: 5_000, longTermCapitalLoss: 10_000 }));
    expect(r.agi).toBe(302_000);
    expect(r.niit).toBeCloseTo(76, 2);
  });

  it("the states: the worked example in PA 6,140.00 (red 6,047.90), its 2028 gain year 9,210.00; NJ 8,570.10 (red 8,379.00); MA 10,000.00 (red 9,850.00); CA conforms", () => {
    const st = (code: string, extra: Partial<TaxableIncome>, year = 2026) => computeAnnualTax(wages(200_000, extra), MFJ, code, year, 0);
    expect(st("PA", { longTermCapitalLoss: 150_000 }).stateTax).toBeCloseTo(6_140, 2);
    expect(st("PA", { longTermCapitalGains: 100_000, capitalLossCarryforward: { shortTerm: 0, longTerm: 144_000 } }, 2028).stateTax).toBeCloseTo(9_210, 2);
    // NJ base 200,000 − $1,000 × 2 exemptions (NJ-1040-I p. 7) = 198,000 → Table B
    // 8,570.10.
    expect(st("NJ", { longTermCapitalLoss: 150_000 }).stateTax).toBeCloseTo(8_570.1, 2);
    expect(st("MA", { longTermCapitalLoss: 150_000 }).stateTax).toBeCloseTo(10_000, 2);
    const ca = st("CA", { longTermCapitalLoss: 150_000 });
    expect(ca.stateTax).toBeLessThan(st("CA", {}).stateTax);
    expect(ca.capitalLoss!.said).toEqual([]);
    // An unverified state takes the loss back (the cautious default), and says so; a no-tax
    // state says nothing.
    const ny = st("NY", { longTermCapitalLoss: 150_000 });
    expect(ny.stateTax).toBeCloseTo(st("NY", {}).stateTax, 2);
    expect(ny.capitalLoss!.said).toEqual([LOSS_SAID.stateLossUnverified]);
    expect(st("TX", { longTermCapitalLoss: 150_000 }).capitalLoss!.said).toEqual([]);
    expect(st("MA", { longTermCapitalLoss: 150_000 }).capitalLoss!.said).toEqual([LOSS_SAID.statePartialNotComputed]);
    // §1244 in PA: the ordinary loss is taken back too (PA has no §1244).
    const n = netCapitalLosses(yearIn({ section1244Losses: { shortTerm: 0, longTerm: 150_000 } }), MFJ);
    expect(capitalLossStateAddBack("PA", n)).toBe(103_000);
    expect(capitalLossStateAddBack("CA", n)).toBe(0);
  });
});

describe("a move year: gains dated BEFORE netting never take a period past the netted year", () => {
  const residency = (gain: number) => ({
    periods: [
      { stateCode: "IL", cityCode: null, fromMonth: 1 },
      { stateCode: "TX", cityCode: null, fromMonth: 7 },
    ],
    moveMonth: "NEW" as const,
    datedGains: [{ month: 3, longTerm: gain, shortTerm: 0 }],
  });
  it("IL → TX on 1 Jul: a 400,000 March gain netted by a 450,000 loss → IL taxes its months of the netted year, as with no sale (share ≤ 1)", () => {
    const withSale = computeAnnualTax(
      wages(240_000, { longTermCapitalGains: 400_000, longTermCapitalLoss: 450_000, residency: residency(400_000) }),
      MFJ, "IL", 2026, 0,
    );
    const none = computeAnnualTax(wages(240_000, { residency: { ...residency(0), datedGains: [] } }), MFJ, "IL", 2026, 0);
    expect(withSale.agi).toBe(237_000);
    expect(withSale.capitalLoss!.netting.longTermCapitalGains).toBe(0);

    expect(withSale.stateTax).toBeCloseTo(none.stateTax, 2);
    expect(withSale.stateTax).toBeGreaterThan(0);
    // Never above the full year in IL on the same base (a share above 1 would be).
    const fullYearIl = computeAnnualTax(wages(240_000), MFJ, "IL", 2026, 0).stateTax;
    expect(withSale.stateTax).toBeLessThanOrEqual(fullYearIl);
  });

  it("the cap itself: CA→TX 1 Jul, AGI 30,000 (a §1244 loss below other income), an 80,000 Feb gain → share 1, never 1.8333", () => {
    // Red when `Math.min(1, …)` alone is removed at part-year-residency.ts
    // `allocateYearIncome`.
    const [ca] = allocateYearIncome(
      normalisePeriods([
        { stateCode: "CA", cityCode: null, fromMonth: 1 },
        { stateCode: "TX", cityCode: null, fromMonth: 7 },
      ]),
      [{ month: 2, longTerm: 80_000, shortTerm: 0 }],
      { agi: 30_000, longTermCapitalGains: 80_000, shortTermCapitalGains: 0 },
    );
    expect(ca!.share).toBe(1);
  });
});
