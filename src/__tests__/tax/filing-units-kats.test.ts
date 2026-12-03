import { describe, it, expect } from "vitest";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";
import { pooledFilingStatusOf, resolveTaxBasis, statusDependentFiguresWithheld, type TaxBasisMember } from "../../tax/tax-basis.js";
import { computeHouseholdTax, computeHouseholdTaxReturns, splitTaxableIncome } from "../../tax/filing-units.js";
import type { TaxBasis } from "../../types/tax-basis.js";

const NOW = new Date("2026-06-15T12:00:00Z");
const YEAR = 2026;

const alex = (relationship: string | null = "SELF"): TaxBasisMember => ({
  id: "alex",
  isDependent: false,
  relationship,
  dateOfBirth: new Date("1990-01-01"),
});
const blair = (relationship: string | null): TaxBasisMember => ({
  id: "blair",
  isDependent: false,
  relationship,
  dateOfBirth: new Date("1991-01-01"),
});
const kid: TaxBasisMember = { id: "kid", isDependent: true, relationship: "CHILD", dateOfBirth: new Date("2018-03-01") };

function basisOf(
  members: readonly TaxBasisMember[],
  opts: { status?: string | null; statedMarriage?: boolean | null; plansMarriage?: boolean; marriedOnFile?: boolean; knownPay?: Readonly<Record<string, number>> } = {},
): TaxBasis {
  return resolveTaxBasis({
    taxFilingStatus: opts.status ?? null,
    taxState: null,
    taxCity: null,
    members,
    plansMarriage: opts.plansMarriage ?? false,
    statedMarriage: opts.statedMarriage ?? null,
    marriedOnFile: opts.marriedOnFile ?? false,
    now: NOW,

    ...(opts.knownPay == null ? {} : { claimantPay: new Map(Object.entries(opts.knownPay).map(([id, k]) => [id, { knownPayBeforeTax: k, takeHome: null, countsAsZero: false }])) }),
  });
}

/** Alex 90,000 and Blair 40,000, each an earner entry; `dependents` when a child is on file. */
function coupleIncome(children = 0): TaxableIncome {
  return {
    ...emptyTaxableIncome(),
    w2Wages: 130_000,
    earners: [
      { memberId: "alex", w2Wages: 90_000, selfEmploymentIncome: 0 },
      { memberId: "blair", w2Wages: 40_000, selfEmploymentIncome: 0 },
    ],
    ...(children > 0 ? { dependents: { childrenUnder17: children, childrenAge17Plus: 0 } } : {}),
  };
}

const fed = (basis: TaxBasis, income: TaxableIncome) =>
  computeHouseholdTax(income, basis, null, YEAR).federalIncomeTax;

describe("the three households (hand-verified, TY2026)", () => {
  it("an unmarried couple files TWO returns: 10,970 + 2,620 = 13,590", () => {
    const basis = basisOf([alex(), blair("PARTNER")], { statedMarriage: false });
    expect(basis.filing).toBe("DEFAULTED");
    expect(basis.filingStatus).toBe("SINGLE");
    expect(basis.filingUnit?.returns.map((r) => [r.status, r.filers])).toEqual([
      ["SINGLE", ["alex"]],
      ["SINGLE", ["blair"]],
    ]);
    const { result, returns } = computeHouseholdTaxReturns(coupleIncome(), basis, null, YEAR);
    expect(returns.map((r) => r.result.federalIncomeTax)).toEqual([10_970, 2_620]);
    expect(result.federalIncomeTax).toBe(13_590);
    // Never the joint fiction, never the pooled single return.
    expect(result.federalIncomeTax).not.toBe(computeAnnualTax(coupleIncome(), "MARRIED_FILING_JOINTLY", null, YEAR).federalIncomeTax);
    expect(computeAnnualTax(coupleIncome(), "MARRIED_FILING_JOINTLY", null, YEAR).federalIncomeTax).toBe(11_240);
    expect(computeAnnualTax(coupleIncome(), "SINGLE", null, YEAR).federalIncomeTax).toBe(19_934);
  });

  it("10,000 of joint interest is shared 50/50, assumed: 12,070 + 3,220 = 15,290", () => {
    // Alex taxable 90,000 + 5,000 − 16,100 = 78,900 → 1,240 + 4,560 + 22% × 28,500 = 6,270 → 12,070
    // Blair taxable 40,000 + 5,000 − 16,100 = 28,900 → 1,240 + 12% × 16,500 = 1,980        →  3,220
    const basis = basisOf([alex(), blair("PARTNER")], { statedMarriage: false });
    const { result, returns } = computeHouseholdTaxReturns({ ...coupleIncome(), investmentIncome: 10_000 }, basis, null, YEAR);
    expect(returns.map((r) => r.result.federalIncomeTax)).toEqual([12_070, 3_220]);
    expect(result.federalIncomeTax).toBe(15_290);
  });

  it("a stated spouse files jointly: one return, 11,240", () => {
    const basis = basisOf([alex(), blair("SPOUSE")], { statedMarriage: true });
    expect(basis.filingStatus).toBe("MARRIED_FILING_JOINTLY");
    expect(basis.filingUnit).toBeUndefined();
    expect(fed(basis, coupleIncome())).toBe(11_240);
  });

  it("one adult with a child files head of household: 3,948 − 2,200 = 1,748", () => {
    const basis = basisOf([alex(), kid]);
    expect(basis.filingStatus).toBe("HEAD_OF_HOUSEHOLD");
    expect(basis.filing).toBe("DEFAULTED");
    expect(basis.filingUnit).toBeUndefined();
    const income: TaxableIncome = {
      ...emptyTaxableIncome(),
      w2Wages: 60_000,
      dependents: { childrenUnder17: 1, childrenAge17Plus: 0 },
    };
    expect(fed(basis, income)).toBe(1_748);
  });

  it("the couple with a child: the higher earner claims it as head of household — 5,348 + 2,620 = 7,968", () => {
    const basis = basisOf([alex(), blair("PARTNER"), kid], { statedMarriage: false, knownPay: { alex: 90_000, blair: 40_000 } });
    expect(basis.filingStatus).toBe("HEAD_OF_HOUSEHOLD");
    expect(basis.filingUnit?.claimant).toEqual({ memberId: "alex", arm: "knownPay", status: "HEAD_OF_HOUSEHOLD" });
    const { result, returns } = computeHouseholdTaxReturns(coupleIncome(1), basis, null, YEAR);
    expect(returns.map((r) => [r.status, r.result.federalIncomeTax])).toEqual([
      ["HEAD_OF_HOUSEHOLD", 5_348],
      ["SINGLE", 2_620],
    ]);
    expect(result.federalIncomeTax).toBe(7_968);
  });

  it("the claimant follows the pay: when Blair earns more, Blair claims the child (decided once from the known pay)", () => {
    const basis = basisOf([alex(), blair("PARTNER"), kid], { statedMarriage: false, knownPay: { alex: 40_000, blair: 90_000 } });
    const income: TaxableIncome = {
      ...coupleIncome(1),
      earners: [
        { memberId: "alex", w2Wages: 40_000, selfEmploymentIncome: 0 },
        { memberId: "blair", w2Wages: 90_000, selfEmploymentIncome: 0 },
      ],
    };
    const { returns } = computeHouseholdTaxReturns(income, basis, null, YEAR);
    expect(returns.map((r) => [r.filers[0], r.status, r.result.federalIncomeTax])).toEqual([
      ["alex", "SINGLE", 2_620],
      ["blair", "HEAD_OF_HOUSEHOLD", 5_348],
    ]);
  });

  it("stated married filing separately is two MFS returns: 13,590", () => {
    const basis = basisOf([alex(), blair("SPOUSE")], { status: "MARRIED_FILING_SEPARATELY", statedMarriage: true });
    expect(basis.filing).toBe("STATED");
    expect(basis.filingUnit?.returns.map((r) => r.status)).toEqual(["MARRIED_FILING_SEPARATELY", "MARRIED_FILING_SEPARATELY"]);
    expect(fed(basis, coupleIncome())).toBe(13_590);
  });

  it("a stated joint return on SELF + PARTNER is one joint return: 11,240", () => {
    const basis = basisOf([alex(), blair("PARTNER")], { status: "MARRIED_FILING_JOINTLY", statedMarriage: false });
    expect(basis.filingUnit).toBeUndefined();
    expect(fed(basis, coupleIncome())).toBe(11_240);
  });
});

describe("the filing default, per household shape", () => {
  const unit = (b: TaxBasis) => (b.filingUnit == null ? `one ${b.filingStatus}` : `${b.filingUnit.returns.length} returns`);

  it.each([
    ["a SPOUSE with statedMarriage true", [alex(), blair("SPOUSE")], true, false, "one MARRIED_FILING_JOINTLY"],
    ["a SPOUSE written without statedMarriage (the room's switch) stays joint", [alex(), blair("SPOUSE")], null, false, "one MARRIED_FILING_JOINTLY"],
    ["a SPOUSE the household said is not a spouse", [alex(), blair("SPOUSE")], false, false, "2 returns"],
    ["a PARTNER", [alex(), blair("PARTNER")], null, false, "2 returns"],
    ["two adults with no relationship on file", [alex(null), blair(null)], null, false, "2 returns"],
    ["a SPOUSE with a marriage still to come", [alex(), blair("SPOUSE")], null, true, "2 returns"],
    ["one adult alone", [alex()], null, false, "one SINGLE"],
    ["one adult with a child", [alex(), kid], null, false, "one HEAD_OF_HOUSEHOLD"],
  ] as const)("%s → %s", (_label, members, statedMarriage, plansMarriage, expected) => {
    expect(unit(basisOf(members, { statedMarriage, plansMarriage }))).toBe(expected);
  });

  it("an UNDATED child at home is assumed to qualify for head of household (the household page asks no birthdays)", () => {
    const undated: TaxBasisMember = { id: "k", isDependent: true, relationship: "CHILD", dateOfBirth: null };
    expect(basisOf([alex(), undated]).filingStatus).toBe("HEAD_OF_HOUSEHOLD");
  });

  it("a grown child (20) at home does not make head of household", () => {
    const grown: TaxBasisMember = { id: "g", isDependent: false, relationship: "CHILD", dateOfBirth: new Date("2006-01-01") };
    expect(basisOf([alex(), grown]).filingStatus).toBe("SINGLE");
  });

  it("every default is labelled; a two-return basis withholds its per-return figures even when stated", () => {
    const stated = basisOf([alex(), blair("PARTNER")], { status: "SINGLE", statedMarriage: false });
    expect(stated.filing).toBe("STATED");
    expect(statusDependentFiguresWithheld(stated)).toBe(true);
    expect(statusDependentFiguresWithheld(basisOf([alex(), blair("SPOUSE")], { status: "MARRIED_FILING_JOINTLY" }))).toBe(false);
  });
});

describe("the seam", () => {
  it("a one-return basis is computeAnnualTax, the same object shape and figures", () => {
    const basis = basisOf([alex(), blair("SPOUSE")], { statedMarriage: true });
    expect(computeHouseholdTax(coupleIncome(), basis, "NY", YEAR, undefined, "NYC")).toEqual(
      computeAnnualTax(coupleIncome(), "MARRIED_FILING_JOINTLY", "NY", YEAR, undefined, "NYC"),
    );
  });

  it("every pooled dollar lands on a return exactly once", () => {
    const basis = basisOf([alex(), blair("PARTNER"), kid], { statedMarriage: false });
    const income: TaxableIncome = {
      ...coupleIncome(1),
      w2Wages: 150_000, // 10,000 from an earner with NO member id + 10,000 no earner entry accounts for — both shared

      earners: [...coupleIncome(1).earners!, { w2Wages: 10_000, selfEmploymentIncome: 0 }],
      investmentIncome: 3_000,
      longTermCapitalGains: 8_000,
      socialSecurityBenefits: 0,
      pensionIncome: 5_000,
      electiveDeferrals: 13_000,
      itemizedDeductions: { mortgageInterest: 12_000, saltPaid: 9_000, charitableGiving: 1_000, medicalExpenses: 0, otherItemized: 0 },
    };
    const parts = splitTaxableIncome(income, basis.filingUnit!);
    const total = (f: (i: TaxableIncome) => number) => parts.reduce((t, p) => t + f(p.income), 0);
    expect(total((i) => i.w2Wages)).toBeCloseTo(150_000, 6);
    expect(total((i) => (i.earners ?? []).reduce((t, e) => t + e.w2Wages, 0))).toBeCloseTo(140_000, 6);
    expect(total((i) => i.investmentIncome)).toBeCloseTo(3_000, 6);
    expect(total((i) => i.longTermCapitalGains)).toBeCloseTo(8_000, 6);
    expect(total((i) => i.pensionIncome)).toBeCloseTo(5_000, 6);
    expect(total((i) => i.electiveDeferrals ?? 0)).toBeCloseTo(13_000, 6);
    expect(total((i) => i.itemizedDeductions!.mortgageInterest)).toBeCloseTo(12_000, 6);
    expect(parts.filter((p) => p.income.dependents != null)).toHaveLength(1);
    expect(parts.map((p) => p.income.w2Wages)).toEqual([100_000, 50_000]);
  });

  it("the household's effective rate is Σ tax ÷ Σ gross over its returns", () => {
    const basis = basisOf([alex(), blair("PARTNER")], { statedMarriage: false });
    const r = computeHouseholdTax(coupleIncome(), basis, null, YEAR);
    expect(r.effectiveFederalRate).toBeCloseTo(r.federalTotalTax / 130_000, 10);
  });
});

describe("the guards", () => {
  it("pooledFilingStatusOf: a stated status a pooled reader may tax on, or null on more than one return", () => {
    const pair = [alex(), blair("PARTNER")];
    expect(pooledFilingStatusOf("SINGLE", pair, NOW)).toBeNull(); // two returns → withheld
    expect(pooledFilingStatusOf("MARRIED_FILING_JOINTLY", pair, NOW)).toBe("MARRIED_FILING_JOINTLY");
    expect(pooledFilingStatusOf("SINGLE", [alex()], NOW)).toBe("SINGLE");
    expect(pooledFilingStatusOf(null, [alex()], NOW)).toBeNull(); // nothing stated → withheld, never a default
    // `relationship` is REQUIRED: a caller that did not read it does not compile. Red-by-revert: make the
    // parameter's `relationship` optional again → this `@ts-expect-error` is unused and tsc goes red.
    // @ts-expect-error — a member read without its relationship is refused at the type
    expect(() => pooledFilingStatusOf("SINGLE", [{ id: "x", isDependent: false, dateOfBirth: null }], NOW)).not.toThrow();
  });
});

describe("a past marriage on file", () => {
  const pair = [alex(null), blair(null)];
  it("two adults, no relationship, a 2020 MARRIAGE row → one joint return, 11,240, DEFAULTED", () => {
    const b = basisOf(pair, { marriedOnFile: true });
    expect(b).toMatchObject({ filingStatus: "MARRIED_FILING_JOINTLY", filing: "DEFAULTED" });
    expect(b.filingUnit).toBeUndefined();
    expect(fed(b, coupleIncome())).toBe(11_240);
  });
  it("the same with a 2030 row (not yet happened) → two single returns, 13,590", () => {
    const b = basisOf(pair, { plansMarriage: true });
    expect(b.filingUnit?.returns).toHaveLength(2);
    expect(fed(b, coupleIncome())).toBe(13_590);
  });
  it("said not married outranks an old row → two returns", () => {
    expect(basisOf(pair, { marriedOnFile: true, statedMarriage: false }).filingUnit?.returns).toHaveLength(2);
  });
});
