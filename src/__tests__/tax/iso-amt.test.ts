import { describe, it, expect } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import {
  amtHeadroom,
  carryMinimumTaxCredit,
  computeAMT,
  exclusionItemsOnlyInput,
  minimumTaxCreditGenerated,
  minimumTaxCreditUsed,
  openingMinimumTaxCredit,
  MINIMUM_TAX_RETURN_KEYS,
  type AMTInput,
} from "../../tax/amt.js";
import {
  exerciseLineLotError,
  fmv409aIsCurrent,
  isoBargainElementForYear,
  ISO_EXERCISE_SAID,
  type IsoExerciseEvent,
  type LotSaleEvent,
} from "../../tax/iso-exercise.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";

const MFJ = "MARRIED_FILING_JOINTLY" as const;
const inc = (o: Partial<TaxableIncome>): TaxableIncome => ({ ...emptyTaxableIncome(), ...o });
const tax = (i: TaxableIncome, year = 2026, cpi?: number) => computeAnnualTax(i, MFJ, "TX", year, cpi);

describe("exercise and hold, 2026: the AMT and the credit it creates", () => {
  // Preference 20,000 × (16 − 1) = 300,000. AMTI 217,800 + 32,200 + 300,000 = 550,000; base
  // 409,800; TMT 63,570 + 28% × 165,300 (46,284) = 109,854; AMT 109,854 − 37,468.
  const r = tax(inc({ w2Wages: 250_000, isoBargainElement: 300_000 }));
  it("AMT $72,386 (TMT 109,854 − regular 37,468)", () => {
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(109_854, 2);
    expect(r.amt.amtLiability).toBeCloseTo(72_386, 2);
    expect(r.federalTotalTax).toBeCloseTo(37_468 + 72_386, 2);
  });
  it("(realistic) — exclusion items alone: AMTI 250,000, TMT 28,548 < 37,468 → the credit created is the whole $72,386", () => {
    expect(r.amt.creditGenerated).toBeCloseTo(72_386, 2);
    expect(r.amt.creditUsed).toBe(0);
  });
  it("no regular tax at exercise (§421(a)): the regular tax and AGI do not move", () => {
    const none = tax(inc({ w2Wages: 250_000 }));
    expect(r.agi).toBe(none.agi);
    expect(r.federalIncomeTax).toBe(none.federalIncomeTax);
  });
});

describe("2027 at cpiRate 0, no exercise: the credit used", () => {
  it("regular 37,468, TMT 28,548 → used $8,920, carried $63,466", () => {
    const r = tax(inc({ w2Wages: 250_000, minimumTaxCreditAvailable: 72_386 }), 2027, 0);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(28_548, 2);
    expect(r.amt.creditUsed).toBeCloseTo(8_920, 2);
    expect(carryMinimumTaxCredit(72_386, r.amt)).toBeCloseTo(63_466, 2);

    expect(r.federalIncomeTax).toBeCloseTo(37_468 - 8_920, 2);
  });
  it("two children: regular after the $4,400 credit 33,068 → used $4,520, carried $67,866", () => {
    const r = tax(
      inc({ w2Wages: 250_000, minimumTaxCreditAvailable: 72_386, dependents: { childrenUnder17: 2 } as TaxableIncome["dependents"] }),
      2027,
      0,
    );
    expect(r.credits.totalCredits).toBeCloseTo(4_400, 2);
    expect(r.amt.creditUsed).toBeCloseTo(4_520, 2);
    expect(carryMinimumTaxCredit(72_386, r.amt)).toBeCloseTo(67_866, 2);
  });
});

describe("the sale year, 2028 at cpiRate 0", () => {
  // Regular: 37,468 + 15% × 300,000 = 82,468. AMT: line 2k −300,000 → AMTI 250,000; line 13
  // refigured to 0 → TMT 109,800 × 26% = 28,548. Used 82,468 − 28,548 = 53,920; carried 9,546.
  const r = tax(
    inc({
      w2Wages: 250_000,
      longTermCapitalGains: 300_000,
      amtDispositionAdjustment: -300_000,
      minimumTaxCreditAvailable: 63_466,
    }),
    2028,
    0,
  );
  it("regular $82,468 before the credit; TMT $28,548 (line 13 refigured, not 16,470)", () => {
    expect(r.federalIncomeTax + r.amt.creditUsed).toBeCloseTo(82_468, 2);
    expect(r.amt.amti).toBeCloseTo(250_000, 2);
    expect(r.amt.tentativeMinimumTax).toBeCloseTo(28_548, 2);
  });
  it("used $53,920, carried $9,546", () => {
    expect(r.amt.creditUsed).toBeCloseTo(53_920, 2);
    expect(carryMinimumTaxCredit(63_466, r.amt)).toBeCloseTo(9_546, 2);
  });
  it("NIIT $11,400 — never offset by the credit (§53 is chapter 1; NIIT chapter 2A)", () => {
    expect(r.niit).toBeCloseTo(11_400, 2);
    expect(r.federalTotalTax).toBeCloseTo(82_468 - 53_920 + 11_400, 2);
  });
  it("a credit far above the cap still uses only regular − TMT; NIIT stays whole", () => {
    const big = tax(
      inc({ w2Wages: 250_000, longTermCapitalGains: 300_000, amtDispositionAdjustment: -300_000, minimumTaxCreditAvailable: 1_000_000 }),
      2028,
      0,
    );
    expect(big.amt.creditUsed).toBeCloseTo(53_920, 2);
    expect(big.niit).toBeCloseTo(11_400, 2);
    expect(big.federalTotalTax).toBeGreaterThanOrEqual(big.niit);
  });
});

describe("the pure cap", () => {
  it("never above the cap, never negative, 0 with none available, 0 in an AMT year", () => {
    expect(minimumTaxCreditUsed(72_386, 37_468, 28_548)).toBeCloseTo(8_920, 2);
    expect(minimumTaxCreditUsed(5_000, 37_468, 28_548)).toBe(5_000);
    expect(minimumTaxCreditUsed(0, 37_468, 28_548)).toBe(0);
    expect(minimumTaxCreditUsed(72_386, 37_468, 109_854)).toBe(0);
    expect(minimumTaxCreditUsed(-1, 37_468, 28_548)).toBe(0);
  });
  it("an AMT year with a credit available uses none of it", () => {
    const r = tax(inc({ w2Wages: 250_000, isoBargainElement: 300_000, minimumTaxCreditAvailable: 50_000 }));
    expect(r.amt.creditUsed).toBe(0);
    expect(carryMinimumTaxCredit(50_000, r.amt)).toBeCloseTo(50_000 + 72_386, 2);
  });
});

describe("the exclusion-item split on the pure function", () => {
  it("AMT $20,000 of which exclusion items alone cause $5,000 → credit $15,000", () => {
    expect(minimumTaxCreditGenerated(20_000, 5_000)).toBe(15_000);
  });
  it("never negative: exclusion-only above the AMT (a sale year) → 0", () => {
    expect(minimumTaxCreditGenerated(1_000, 3_000)).toBe(0);
  });
  it("an AMT due to exclusion items alone creates $0 credit (MFJ 2010, wages 250,000)", () => {
    const r = computeAnnualTax(inc({ w2Wages: 250_000 }), MFJ, "TX", 2010);
    expect(r.amt.amtLiability).toBeGreaterThan(1_000);
    expect(r.amt.creditGenerated).toBe(0);
  });
  it("the exclusion-only input strips BOTH deferral items and puts line 13 back to the regular gain", () => {
    const input = amtInputOf(250_000);
    const x = exclusionItemsOnlyInput(
      { ...input, isoExerciseGains: 300_000, amtDispositionAdjustment: -100_000, longTermGainAndQualifiedDividends: 0 },
      100_000,
    );
    expect(x.isoExerciseGains).toBe(0);
    expect(x.amtDispositionAdjustment).toBe(0);
    expect(x.longTermGainAndQualifiedDividends).toBe(100_000);
  });
});

/**
 * The AMT input Step 7d builds for MFJ wages `w` (standard deduction, 2026) — from the
 * engine's own regular pass.
 */
function amtInputOf(w: number): AMTInput {
  const r = tax(inc({ w2Wages: w }));
  return {
    regularTaxableIncome: r.taxableIncome,
    regularTax: r.federalIncomeTax,
    saltDeducted: 0,
    stateRefundIncluded: 0,
    isoExerciseGains: 0,
    otherPreferenceItems: 0,
    deductionMethod: "standard",
    itemizedTotal: null,
    standardDeduction: r.deductionAmount,
    filingStatus: MFJ,
    taxYear: 2026,
  };
}

describe("the worked example, e′, e″ through amtHeadroom, and the oracle check through the engine", () => {
  const cases = [
    // 26% × (250,000 + x − 140,200) = 37,468 → x = 34,307.69; 2,287 shares at $15; slope 0.26.
    { name: "wages 250,000", w: 250_000, x: 34_307.69, shares: 2_287, slope: 0.26 },
    // Past the 28% breakpoint: 63,570 + 28% × (base − 244,500) = 102,608 → x = 24,121.43;
    // slope 0.28.
    { name: "wages 500,000", w: 500_000, x: 24_121.43, shares: 1_608, slope: 0.28 },
    // In the phase-out: 235,854 + 0.42x = 280,250.50 → x = 105,705.95; slope 0.42.
    { name: "wages 1,000,000", w: 1_000_000, x: 105_705.95, shares: 7_047, slope: 0.42 },
  ];
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_n, c) => {
    const h = amtHeadroom(amtInputOf(c.w));
    expect(h.headroom).toBeCloseTo(c.x, 2);
    expect(Math.floor(h.headroom / 15)).toBe(c.shares);
    // The oracle: at x the engine's AMT is 0 (TMT = regular); one dollar more costs the slope.
    const at = (x: number) => tax(inc({ w2Wages: c.w, isoBargainElement: x })).amt.amtLiability;
    expect(at(h.headroom)).toBeCloseTo(0, 4);
    expect(at(h.headroom + 1)).toBeCloseTo(c.slope, 4);
  });
  it("AMT already due → headroom 0", () => {
    expect(amtHeadroom({ ...amtInputOf(250_000), isoExerciseGains: 300_000 }).headroom).toBe(0);
  });
});

describe("Form 6251 line 27: the worked example at computeAMT", () => {
  // MFJ, 2028 at cpi 0, wages 200,000: ordinary 167,800, 28% gain 7,500,000, LTCG 5,000,000.
  // Regular (Sch D worksheet) 3,105,530.50. Line 20 = 7,667,800; line 27 = Sch D line 21 =
  // 403,550.
  const input: AMTInput = {
    regularTaxableIncome: 12_667_800,
    regularTax: 3_105_530.5,
    saltDeducted: 0,
    stateRefundIncluded: 0,
    isoExerciseGains: 0,
    otherPreferenceItems: 0,
    deductionMethod: "standard",
    itemizedTotal: null,
    standardDeduction: 32_200,
    longTermGainAndQualifiedDividends: 5_000_000,
    regularOrdinaryTaxable: 7_667_800,
    filingStatus: MFJ,
    taxYear: 2028,
    cpiRate: 0,
  };
  it("line 27 passed → TMT 3,140,602.50, AMT 35,072 (the law)", () => {
    const r = computeAMT({ ...input, regularLine27: 403_550 });
    expect(r.tentativeMinimumTax).toBeCloseTo(3_140_602.5, 2);
    expect(r.amtLiability).toBeCloseTo(35_072, 2);
  });
  it("CONTROL — absent, line 27 reads line 20: today's figure, byte-identical (45,579.50)", () => {
    expect(computeAMT(input).amtLiability).toBeCloseTo(45_579.5, 2);
    expect(computeAMT({ ...input, regularLine27: 7_667_800 })).toEqual(computeAMT(input));
  });
});

/** ── The lot → the year's bargain element ─────────────────────────────── */

function lot(over: Partial<EngineEquityLot> = {}): EngineEquityLot {
  return {
    id: "lot-iso",
    memberId: null,
    issuerName: "Startup",
    kind: "ISO",
    shares: 20_000,
    grantedOn: "2023-03-01",
    grantedMonthOnly: false,
    acquiredOn: null,
    acquiredMonthOnly: false,
    pricePaidPerShare: 1,
    valueAtAcquisitionPerShare: null,
    costBasisTotal: null,
    fmv409aPerShare: 16,
    fmv409aOn: "2026-01-15",
    election83b: null,
    qsbsAnswer: null,
    section1244Answer: null,
    vestingStartsOn: null,
    vestingStartsMonthOnly: false,
    vestingMonths: null,
    cliffMonths: null,
    vestingEveryMonths: null,
    exerciseWindowDays: null,
    sourceType: "STATED_ESTIMATE",
    workStates: [],
    ...over,
  };
}
const at = (year: number, month: number) => year * 12 + month - 1;
const EX: IsoExerciseEvent[] = [{ lotId: "lot-iso", monthIndex: at(2026, 6) }];
const lots = (l: EngineEquityLot = lot()) => ({ [l.id]: l });

describe("shares sold in the exercise year never enter the preference (substance doc §2)", () => {
  it("held past 31 December: 20,000 × (16 − 1) = 300,000", () => {
    expect(isoBargainElementForYear(EX, [], lots(), 2026).total).toBe(300_000);
  });
  it("sold in November of the exercise year (all): 0 — the spread is the disqualifying-disposition pay; nothing said here", () => {
    const sales: LotSaleEvent[] = [{ lotId: "lot-iso", monthIndex: at(2026, 11), sharesSold: null }];
    const y = isoBargainElementForYear(EX, sales, lots(), 2026);
    expect(y.total).toBe(0);
    expect(y.exercises[0].said).toEqual([]);
  });
  it("a partial same-year sale reads sharesSold: 5,000 sold → 15,000 held → 225,000", () => {
    const sales: LotSaleEvent[] = [{ lotId: "lot-iso", monthIndex: at(2026, 9), sharesSold: 5_000 }];
    expect(isoBargainElementForYear(EX, sales, lots(), 2026).total).toBe(225_000);
  });
  it("CONTROL — a sale the next January does not touch the exercise year", () => {
    const sales: LotSaleEvent[] = [{ lotId: "lot-iso", monthIndex: at(2027, 1), sharesSold: null }];
    expect(isoBargainElementForYear(EX, sales, lots(), 2026).total).toBe(300_000);
  });
  it("an exercise of another year contributes nothing to this one", () => {
    expect(isoBargainElementForYear(EX, [], lots(), 2027).total).toBe(0);
  });
});

describe("the preference is an ISO's; nothing else is guessed", () => {
  it("NSO → $0, nothing said", () => {
    const y = isoBargainElementForYear(EX, [], lots(lot({ kind: "NSO" })), 2026);
    expect(y.total).toBe(0);
    expect(y.exercises[0].said).toEqual([]);
  });
  it("UNKNOWN (a lot edited after its line) → $0 as an engine input, and the AMT said NOT COMPUTED — never read as an ISO", () => {
    const y = isoBargainElementForYear(EX, [], lots(lot({ kind: "UNKNOWN" })), 2026);
    expect(y.total).toBe(0);
    expect(y.exercises[0].computed).toBe(false);
    expect(y.exercises[0].said).toEqual([ISO_EXERCISE_SAID.kindNotAnExercisableOption, ISO_EXERCISE_SAID.amtNotComputed]);
  });

  it.each(["BOUGHT", "FOUNDER_STOCK", "RSU"] as const)(
    "%s (a lot edited after its line) → $0 as an engine input; the kind line alone — no AMT to call not computed",
    (kind) => {
      const y = isoBargainElementForYear(EX, [], lots(lot({ kind })), 2026);
      expect(y.total).toBe(0);
      expect(y.exercises[0].computed).toBe(false);
      expect(y.exercises[0].said).toEqual([ISO_EXERCISE_SAID.kindNotAnExercisableOption]);
    },
  );
});

describe("a 409A more than 12 months before the exercise is no value", () => {
  // The exercise is June 2026; its day is the LAST of the month (30 Jun 2026), so the oldest
  // 409A that stands is 30 Jun 2025.
  it.each([
    ["2025-06-30", 300_000],
    ["2026-06-30", 300_000],
    ["2025-06-29", 0],
    ["2024-01-01", 0],
  ] as const)("a 409A dated %s → preference %d", (on, total) => {
    const y = isoBargainElementForYear(EX, [], lots(lot({ fmv409aOn: on })), 2026);
    expect(y.total).toBe(total);
    if (total === 0) {
      expect(y.exercises[0].said).toEqual([ISO_EXERCISE_SAID.valueAtExerciseStale, ISO_EXERCISE_SAID.amtNotComputed]);
    }
  });
  it("a 409A with no date reads as no value (it cannot be shown current)", () => {
    const y = isoBargainElementForYear(EX, [], lots(lot({ fmv409aOn: null })), 2026);
    expect(y.total).toBe(0);
    expect(y.exercises[0].said).toContain(ISO_EXERCISE_SAID.amtNotComputed);
  });
  it("the month edge: a February exercise in a leap year reads back to the last of February", () => {
    expect(fmv409aIsCurrent("2027-02-28", 2028 * 12 + 1)).toBe(true);
    expect(fmv409aIsCurrent("2027-02-27", 2028 * 12 + 1)).toBe(false);
  });
});

describe("one source per fact", () => {
  it("the value at exercise is the 409A; none → NO figure (FIN (b)), said — never a stated value read instead", () => {
    const y = isoBargainElementForYear(EX, [], lots(lot({ fmv409aPerShare: null, valueAtAcquisitionPerShare: 16 })), 2026);
    expect(y.total).toBe(0);
    expect(y.exercises[0].computed).toBe(false);
    expect(y.exercises[0].said).toEqual([ISO_EXERCISE_SAID.valueAtExerciseMissing, ISO_EXERCISE_SAID.amtNotComputed]);
  });
  it("no shares on file → not computed, said", () => {
    const y = isoBargainElementForYear(EX, [], lots(lot({ shares: null })), 2026);
    expect(y.exercises[0].computed).toBe(false);
    expect(y.exercises[0].said).toEqual([ISO_EXERCISE_SAID.sharesMissing, ISO_EXERCISE_SAID.amtNotComputed]);
  });
  it("an underwater exercise (409A below the strike) adds 0, never a negative preference", () => {
    expect(isoBargainElementForYear(EX, [], lots(lot({ fmv409aPerShare: 0.5 })), 2026).total).toBe(0);
  });
  it("the strike line must equal shares × strike to the cent (a contract error otherwise)", () => {
    expect(exerciseLineLotError({ amount: 20_000 }, { shares: 20_000, pricePaidPerShare: 1 })).toBeNull();
    expect(exerciseLineLotError({ amount: 20_000.004 }, { shares: 20_000, pricePaidPerShare: 1 })).toBeNull();
    expect(exerciseLineLotError({ amount: 20_000.02 }, { shares: 20_000, pricePaidPerShare: 1 })).toMatch(/shares × strike/);
    expect(exerciseLineLotError({ amount: 19_000 }, { shares: 20_000, pricePaidPerShare: 1 })).toMatch(/shares × strike/);
    expect(exerciseLineLotError({ amount: 20_000 }, { shares: null, pricePaidPerShare: 1 })).toMatch(/shares and strike/);
    expect(exerciseLineLotError({ amount: 20_000 }, { shares: 20_000, pricePaidPerShare: null })).toMatch(/shares and strike/);
  });
});

describe("the credit carried in: return S−1 only", () => {
  const line = (k: { section: string; canonicalKey: string }, amount: number) => ({ ...k, jurisdiction: "FEDERAL", amount });
  const ret = (taxYear: number, ...lineItems: ReturnType<typeof line>[]) => ({ taxYear, lineItems });
  it("return 2025 into a 2026 plan: 8801 carryforward + the year's 6251 AMT", () => {
    const o = openingMinimumTaxCredit(
      ret(2025, line(MINIMUM_TAX_RETURN_KEYS.carryforward, 10_000), line(MINIMUM_TAX_RETURN_KEYS.amt, 72_386)),
      2026,
    );
    expect(o).toEqual({ amount: 82_386, basis: "PRIOR_YEAR_RETURN", carryforward: 10_000, priorYearAmt: 72_386 });
  });
  it("an older return → $0, said (a year the plan does not run may have used it)", () => {
    const o = openingMinimumTaxCredit(ret(2024, line(MINIMUM_TAX_RETURN_KEYS.carryforward, 10_000)), 2026);
    expect(o.amount).toBe(0);
    expect(o.basis).toBe("RETURN_NOT_PRIOR_YEAR");
  });
  it("no return, or neither line → $0, not given", () => {
    expect(openingMinimumTaxCredit(null, 2026).basis).toBe("NOT_GIVEN");
    expect(openingMinimumTaxCredit(ret(2025), 2026)).toEqual({ amount: 0, basis: "NOT_GIVEN", carryforward: 0, priorYearAmt: 0 });
  });
  it("a state's line under the same key is not federal and is not read", () => {
    const o = openingMinimumTaxCredit(
      ret(2025, { ...MINIMUM_TAX_RETURN_KEYS.carryforward, jurisdiction: "CA", amount: 5_000 }),
      2026,
    );
    expect(o.amount).toBe(0);
  });
});
