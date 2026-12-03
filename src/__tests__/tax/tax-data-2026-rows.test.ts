import { describe, it, expect } from "vitest";
import {
  CHILD_TAX_CREDIT_PER_CHILD_BY_YEAR,
  getAdjustedSSWageBase,
  getChildTaxCreditPerChild,
  getFederalBrackets,
  getStandardDeduction,
  saltCap,
  FEDERAL_BRACKETS_BY_YEAR,
  SS_WAGE_BASE_BY_YEAR,
  STANDARD_DEDUCTION_BY_YEAR,
  type FilingStatus,
} from "../../tax/tax-data.js";
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";
import { computeQBIDeduction } from "../../tax/qbi-deduction.js";

const STATUSES: FilingStatus[] = [
  "SINGLE",
  "MARRIED_FILING_JOINTLY",
  "MARRIED_FILING_SEPARATELY",
  "HEAD_OF_HOUSEHOLD",
  "QUALIFYING_WIDOW",
];

describe("the 2025 standard deduction (OBBBA §70102)", () => {
  const STATUTE_2025: Record<FilingStatus, number> = {
    SINGLE: 15750,
    MARRIED_FILING_JOINTLY: 31500,
    MARRIED_FILING_SEPARATELY: 15750,
    HEAD_OF_HOUSEHOLD: 23625,
    QUALIFYING_WIDOW: 31500,
  };

  it("has a 2025 row", () => {
    expect(STANDARD_DEDUCTION_BY_YEAR[2025]).toBeDefined();
  });

  for (const status of STATUSES) {
    it(`${status} 2025 = $${STATUTE_2025[status].toLocaleString("en-US")}`, () => {
      expect(getStandardDeduction(status, 2025)).toBe(STATUTE_2025[status]);
      // Any CPI rate: a published year never inflates.
      expect(getStandardDeduction(status, 2025, 0)).toBe(STATUTE_2025[status]);
    });
  }
});

describe("the 2026 federal rate tables", () => {
  const TABLE_1_JOINT = [24800, 100800, 211400, 403550, 512450, 768700];
  const STATUTE_TOPS: Record<FilingStatus, number[]> = {
    MARRIED_FILING_JOINTLY: TABLE_1_JOINT,
    QUALIFYING_WIDOW: TABLE_1_JOINT, // Table 1: joint returns AND surviving spouses
    HEAD_OF_HOUSEHOLD: [17700, 67450, 105700, 201750, 256200, 640600],
    SINGLE: [12400, 50400, 105700, 201775, 256225, 640600],
    MARRIED_FILING_SEPARATELY: [12400, 50400, 105700, 201775, 256225, 384350],
  };
  const RATES = [0.1, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37];

  it("has a 2026 row", () => {
    expect(FEDERAL_BRACKETS_BY_YEAR[2026]).toBeDefined();
  });

  for (const status of STATUSES) {
    it(`${status} 2026 band tops are the statute's`, () => {
      const brackets = getFederalBrackets(status, 2026);
      expect(brackets.map((b) => b.rate)).toEqual(RATES);
      expect(brackets.slice(0, 6).map((b) => b.max)).toEqual(STATUTE_TOPS[status]);
      expect(brackets[6]!.max).toBe(Infinity);
      // Contiguous: each band starts where the last ended.
      brackets.forEach((b, i) => expect(b.min).toBe(i === 0 ? 0 : brackets[i - 1]!.max));
      // A published year never inflates, at any rate.
      expect(getFederalBrackets(status, 2026, 0)).toEqual(brackets);
    });
  }
});

describe("the 2026 standard deduction", () => {
  const STATUTE_2026: Record<FilingStatus, number> = {
    SINGLE: 16100,
    MARRIED_FILING_JOINTLY: 32200,
    MARRIED_FILING_SEPARATELY: 16100,
    HEAD_OF_HOUSEHOLD: 24150,
    QUALIFYING_WIDOW: 32200,
  };

  it("has a 2026 row", () => {
    expect(STANDARD_DEDUCTION_BY_YEAR[2026]).toBeDefined();
  });

  for (const status of STATUSES) {
    it(`${status} 2026 = $${STATUTE_2026[status].toLocaleString("en-US")}`, () => {
      expect(getStandardDeduction(status, 2026)).toBe(STATUTE_2026[status]);
      expect(getStandardDeduction(status, 2026, 0)).toBe(STATUTE_2026[status]);
    });
  }
});

describe("the 2026 Social Security wage base", () => {
  it("is $184,500 at any CPI rate", () => {
    expect(SS_WAGE_BASE_BY_YEAR[2026]).toBe(184500);
    expect(getAdjustedSSWageBase(2026)).toBe(184500);
    expect(getAdjustedSSWageBase(2026, 0)).toBe(184500);
  });
});

describe("2027+ inflate from the 2026 row", () => {
  it("at cpiRate 0, 2027 holds the 2026 statute figures", () => {
    expect(getStandardDeduction("MARRIED_FILING_JOINTLY", 2027, 0)).toBe(32200);
    expect(getAdjustedSSWageBase(2027, 0)).toBe(184500);
    expect(getFederalBrackets("MARRIED_FILING_JOINTLY", 2027, 0)[0]!.max).toBe(24800);
  });
  it("at the default 2.5%, 2027 is one year of CPI on the 2026 row", () => {
    expect(getStandardDeduction("MARRIED_FILING_JOINTLY", 2027)).toBe(33005); // 32,200 × 1.025
    // 2028, not 2027: 184,500 × 1.025 lands on exactly 189,112.5, a rounding tie.
    expect(getAdjustedSSWageBase(2028)).toBe(193840); // 184,500 × 1.025² = 193,840.31
    expect(getFederalBrackets("MARRIED_FILING_JOINTLY", 2027)[0]!.max).toBe(25420); // 24,800 × 1.025
  });
});

describe("the child tax credit per child", () => {
  it("is $2,000 / $2,200 / $2,200 for 2024 / 2025 / 2026", () => {
    expect(CHILD_TAX_CREDIT_PER_CHILD_BY_YEAR).toEqual({ 2024: 2000, 2025: 2200, 2026: 2200 });
    expect(getChildTaxCreditPerChild(2024)).toBe(2000);
    expect(getChildTaxCreditPerChild(2025)).toBe(2200);
    expect(getChildTaxCreditPerChild(2026)).toBe(2200);
  });

  it("a year before the table takes its first row; a year after it is indexed", () => {
    expect(getChildTaxCreditPerChild(2023)).toBe(2000);
    // floor₁₀₀(2,200 × 1.025^5 = 2,489.08)
    expect(getChildTaxCreditPerChild(2030)).toBe(2400);
  });
});

describe("2026 oracle", () => {
  it("single 2025 $120K — federal income tax 17,867.00", () => {
    const r = computeAnnualTax({ ...emptyTaxableIncome(), w2Wages: 120000 }, "SINGLE", null, 2025);
    expect(r.taxableIncome).toBe(104250);
    expect(r.federalIncomeTax).toBeCloseTo(17867, 2);
  });

  it("MFJ 2026 $300K, two children — federal 45,068.00, FICA 22,439.00", () => {
    const r = computeAnnualTax(
      {
        ...emptyTaxableIncome(),
        w2Wages: 300000,
        earners: [
          { w2Wages: 200000, selfEmploymentIncome: 0 },
          { w2Wages: 100000, selfEmploymentIncome: 0 },
        ],
        dependents: { childrenUnder17: 2, childrenAge17Plus: 0 },
      },
      "MARRIED_FILING_JOINTLY",
      null,
      2026,
    );
    expect(r.taxableIncome).toBe(267800);
    expect(r.credits.childTaxCredit).toBe(4400);
    expect(r.federalIncomeTax).toBeCloseTo(45068, 2);
    expect(r.ficaTax).toBeCloseTo(22439, 2);
  });

  it("the $400K phase-out threshold is not inflated — CTC 3,900", () => {
    const r = computeAnnualTax(
      {
        ...emptyTaxableIncome(),
        w2Wages: 410000,
        dependents: { childrenUnder17: 2, childrenAge17Plus: 0 },
      },
      "MARRIED_FILING_JOINTLY",
      null,
      2026,
    );
    expect(r.agi).toBe(410000);
    expect(r.credits.childTaxCredit).toBe(3900);
  });
});

describe("the § 164(b)(7) SALT cap (OBBBA §70120)", () => {
  it("2026 joint, MAGI $600,000 → $11,900", () => {
    expect(saltCap("MARRIED_FILING_JOINTLY", 2026, 600000)).toBeCloseTo(11900, 6);
  });

  it("2026 joint, MAGI $650,000 → the $10,000 floor", () => {
    expect(saltCap("MARRIED_FILING_JOINTLY", 2026, 650000)).toBe(10000);
  });

  it("the stated schedule, below the threshold", () => {
    expect(saltCap("SINGLE", 2024, 0)).toBe(10000); // TCJA, before §70120(c)
    expect(saltCap("SINGLE", 2025, 0)).toBe(40000);
    expect(saltCap("MARRIED_FILING_JOINTLY", 2026, 505000)).toBe(40400); // (A)(ii), at the threshold
    expect(saltCap("HEAD_OF_HOUSEHOLD", 2027, 0)).toBeCloseTo(40804, 6); // (A)(iii): 40,400 × 1.01
    expect(saltCap("SINGLE", 2030, 0)).toBe(10000);
  });

  it("2025's threshold is $500,000: MAGI $550,000 → 40,000 − 15,000 = $25,000", () => {
    expect(saltCap("MARRIED_FILING_JOINTLY", 2025, 550000)).toBeCloseTo(25000, 6);
  });

  it("2027's threshold is 101% of 2026's: MAGI $520,050 → 40,804 − 30% × 10,000 = $37,804", () => {
    // threshold 505,000 × 1.01 = 510,050
    expect(saltCap("MARRIED_FILING_JOINTLY", 2027, 520050)).toBeCloseTo(37804, 6);
  });

  it("married filing separately is held at the TCJA $5,000", () => {
    expect(saltCap("MARRIED_FILING_SEPARATELY", 2026, 0)).toBe(5000);
    expect(saltCap("MARRIED_FILING_SEPARATELY", 2026, 300000)).toBe(5000);
  });

  it("through the engine: regular tax 132,873.50, itemized, AMT 0", () => {
    const r = computeAnnualTax(
      {
        ...emptyTaxableIncome(),
        w2Wages: 600000,
        earners: [
          { w2Wages: 300000, selfEmploymentIncome: 0 },
          { w2Wages: 300000, selfEmploymentIncome: 0 },
        ],
        itemizedDeductions: {
          mortgageInterest: 30000,
          saltPaid: 60000,
          charitableGiving: 0,
          medicalExpenses: 0,
          otherItemized: 0,
        },
      },
      "MARRIED_FILING_JOINTLY",
      null,
      2026,
    );
    expect(r.deductionMethod).toBe("itemized");
    expect(r.itemizedTotal).toBeCloseTo(41900, 6);
    expect(r.taxableIncome).toBeCloseTo(558100, 6);
    expect(r.federalIncomeTax).toBeCloseTo(132873.5, 2);
    expect(r.amt.amtLiability).toBe(0);
  });
});

describe("the 2026 QBI threshold and phase-in range", () => {
  const ROW_2026: Record<FilingStatus, [number, number]> = {
    MARRIED_FILING_JOINTLY: [403500, 553500],
    MARRIED_FILING_SEPARATELY: [201775, 276775],
    SINGLE: [201750, 276750],
    HEAD_OF_HOUSEHOLD: [201750, 276750],
    QUALIFYING_WIDOW: [201750, 276750],
  };
  const sstb = (status: FilingStatus, ti: number, year = 2026) =>
    computeQBIDeduction({
      qualifiedBusinessIncome: 100000,
      qualifiedBusinessW2Wages: 0,
      isSSTB: true,
      taxableIncomeBeforeQBI: ti,
      netCapitalGain: 0,
      filingStatus: status,
      taxYear: year,
    });

  for (const status of STATUSES) {
    const [start, end] = ROW_2026[status];
    it(`${status} 2026: full at ${start}, gone at ${end}`, () => {
      expect(sstb(status, start).deduction).toBe(20000);
      expect(sstb(status, start + 1).wasLimited).toBe(true);
      expect(sstb(status, end - 1).deduction).toBeGreaterThan(0);
      expect(sstb(status, end).deduction).toBe(0);
    });
  }

  it("single 2026 TI 240,000 — phase-in 0.51, deduction 9,800", () => {
    const r = sstb("SINGLE", 240000);
    expect(r.phaseOutPercentage).toBeCloseTo(0.51, 10);
    expect(r.deduction).toBeCloseTo(9800, 6);
  });

  // 2025 surviving spouse is "all other returns": 197,300 → 247,300, not the joint 394,600.
  // Red when the joint figure returns.
  it("2025 surviving spouse uses the all-other-returns threshold", () => {
    expect(sstb("QUALIFYING_WIDOW", 197300, 2025).deduction).toBe(20000);
    expect(sstb("QUALIFYING_WIDOW", 247300, 2025).deduction).toBe(0);
  });

  // 2027 grows from the 2026 row: start 201,750 × 1.025 = 206,793.75 → 206,794.
  it("2027 single threshold is one year of CPI on the 2026 row", () => {
    expect(sstb("SINGLE", 206794, 2027).deduction).toBe(20000);
    expect(sstb("SINGLE", 206795, 2027).wasLimited).toBe(true);
  });
});

describe("the regular tax at 2026 statute values", () => {
  const run = (gain: number) =>
    computeAnnualTax(
      { ...emptyTaxableIncome(), w2Wages: 200000, longTermCapitalGains: gain },
      "MARRIED_FILING_JOINTLY",
      null,
      2026,
    );

  it("taxable 517,800 · regular tax 78,840", () => {
    const r = run(350000);
    expect(r.deductionAmount).toBe(32200);
    expect(r.taxableIncome).toBe(517800);
    expect(r.federalIncomeTax).toBeCloseTo(78840, 2);
  });

  it("taxable 13,667,800 · regular tax 2,704,045", () => {
    const r = run(13500000);
    expect(r.taxableIncome).toBe(13667800);
    expect(r.federalIncomeTax).toBeCloseTo(2704045, 2);
  });
});
