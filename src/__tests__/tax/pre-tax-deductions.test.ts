/**
 * Pre-tax payroll deductions — The key set, the full-YEAR pace, and the two ENGINE CHANNELS.
 *
 * Every case calls production.
 */
import { describe, it, expect } from "vitest";
import { electiveDeferralCap } from "../../planning/elective-deferrals.js";
import {
  PRE_TAX_DEDUCTION_CHANNELS,
  capPreTaxDeductionsForEarner,
  projectPreTaxDeductions,
  unrecognisedRetirementDeferralLines,
  type PreTaxDeductionLine,
} from "../../tax/pre-tax-deductions.js";
import { computeAnnualTax, emptyTaxableIncome, type TaxableIncome } from "../../tax/tax-engine.js";

const deduction = (
  canonicalKey: string,
  currentAmount: number | null,
  ytdAmount: number | null,
): PreTaxDeductionLine => ({ section: "EMPLOYEE_DEDUCTION", canonicalKey, currentAmount, ytdAmount });

/** Alex's own stub, as the fixture states it: 12 of 24 semi-monthly periods. */
const RIO_LINES: PreTaxDeductionLine[] = [
  deduction("401k_employee", 500, 6_000),
  deduction("hsa_employee", 150, 1_800),
  { section: "EMPLOYER_CONTRIBUTION", canonicalKey: "401k_employer", currentAmount: 230, ytdAmount: 4_600 },
];
const RIO_PACE = { elapsedFraction: 0.5, periodsPerYear: 24 };
/** Alex: under 50, so no catch-up band — the §402(g) base limit applies. */
const RIO_CAP = { annualWages: 144_000, age: 44, taxYear: 2026 };

describe("the ONE key set that means 'not in Box 1'", () => {
  it("§402(g) deferrals are AGI-only — still Social Security and Medicare wages", () => {
    for (const key of ["401k_employee", "403b_employee", "457b_employee"]) {
      expect(PRE_TAX_DEDUCTION_CHANNELS.get(key), key).toBe("AGI_ONLY");
    }
  });

  it("§125 / §132(f) items leave AGI AND the FICA wage base", () => {
    for (const key of [
      "hsa_employee",
      "fsa_employee",
      "medical_employee",
      "dental_employee",
      "vision_employee",
      "commuter_employee",
    ]) {
      expect(PRE_TAX_DEDUCTION_CHANNELS.get(key), key).toBe("AGI_AND_FICA");
    }
  });

  it("a ROTH deferral is NOT in the set, and is not deducted", () => {
    expect(PRE_TAX_DEDUCTION_CHANNELS.has("roth_401k_employee")).toBe(false);
    const withRoth = projectPreTaxDeductions(
      [deduction("401k_employee", 500, 6_000), deduction("roth_401k_employee", 400, 4_800)],
      RIO_PACE,
    );
    expect(withRoth.agiOnly).toBe(12_000);
    expect(withRoth.keys).toEqual(["401k_employee"]);
  });

  it("an EMPLOYER contribution is not a deferral, by key AND by section", () => {
    expect(PRE_TAX_DEDUCTION_CHANNELS.has("hsa_employer")).toBe(false);
    expect(PRE_TAX_DEDUCTION_CHANNELS.has("401k_employer")).toBe(false);
    const p = projectPreTaxDeductions(RIO_LINES, RIO_PACE);
    // The 401k_employer line is in the fixture and contributes nothing.
    expect(p.keys).toEqual(["401k_employee", "hsa_employee"]);
    expect(p.total).toBe(15_600);
    // Even mis-keyed into the employee section, an `_employer` key is not in the set.
    const mislabelled = projectPreTaxDeductions(
      [deduction("hsa_employer", 200, 2_400), deduction("401k_employer", 230, 4_600)],
      RIO_PACE,
    );
    expect(mislabelled.total).toBe(0);
  });

  it("after-tax employee deductions are not in the set either", () => {
    for (const key of [
      "life_insurance_employee",
      "std_employee",
      "ltd_employee",
      "garnishment",
      "other_deduction",
    ]) {
      expect(PRE_TAX_DEDUCTION_CHANNELS.has(key), key).toBe(false);
    }
  });
});

describe("the FULL-YEAR pace, and a projector that does not cap", () => {
  it("Alex's stub projects 12,000 + 3,600 = 15,600, not the 7,800 YTD", () => {
    const p = projectPreTaxDeductions(RIO_LINES, RIO_PACE);
    expect(p.agiOnly).toBe(12_000);
    expect(p.agiAndFica).toBe(3_600);
    expect(p.total).toBe(15_600);
    expect(p.pacedBy).toBe("elapsed-fraction");
  });

  it("the cadence paces a line with no YTD; a line with neither is a stated FLOOR", () => {
    const noYtd = projectPreTaxDeductions([deduction("401k_employee", 500, null)], RIO_PACE);
    expect(noYtd.agiOnly).toBe(12_000);
    expect(noYtd.pacedBy).toBe("cadence");

    const noPace = projectPreTaxDeductions([deduction("401k_employee", null, 6_000)], {
      elapsedFraction: null,
      periodsPerYear: null,
    });
    expect(noPace.agiOnly).toBe(6_000);
    expect(noPace.pacedBy).toBe("ytd-only");
  });

  it("the per-JOB projector applies no cap at all — the pace comes through raw", () => {
    const p = projectPreTaxDeductions([deduction("401k_employee", 5_000, 60_000)], {
      elapsedFraction: 0.5,
      periodsPerYear: 24,
    });
    expect(p.agiOnly).toBe(120_000);
    expect(p.total).toBe(120_000);
  });

  it("no pre-tax line at all is an empty projection, not a zero deduction claim", () => {
    const p = projectPreTaxDeductions([deduction("roth_401k_employee", 400, 4_800)], RIO_PACE);
    expect(p.total).toBe(0);
    expect(p.keys).toEqual([]);
    expect(p.pacedBy).toBeNull();
  });
});

// ── The engine's two channels ────────────────────────────────────────────────

/**
 * dual-earner's shape at the pinned instant, as `tax-income-basis.ts` builds it: Alex $144,000
 * W-2 with the §125 HSA, Sam $129,600 W-2 + $12,000 SE.
 */
function demoIncome(over: Partial<TaxableIncome> = {}): TaxableIncome {
  return {
    ...emptyTaxableIncome(),
    w2Wages: 273_600,
    selfEmploymentIncome: 12_000,
    earners: [
      { w2Wages: 144_000, selfEmploymentIncome: 0, section125Deductions: 0 },
      { w2Wages: 129_600, selfEmploymentIncome: 12_000, section125Deductions: 0 },
    ],
    // No `dependents`: `TaxDependents` is an OBJECT and its fields are optional, so
    // `dependents: []` type-checks and then makes `childrenUnder17` undefined — NaN through
    // the child-tax-credit arithmetic. Absence is the honest fixture here (dual-earner's real
    // dependents belong to the DB-lane suites, not a pure KAT).
    ...over,
  };
}

const MFJ = "MARRIED_FILING_JOINTLY" as const;
const tax = (i: TaxableIncome) => computeAnnualTax(i, MFJ, "NY", 2026, undefined, "NYC");

describe("the engine's two pre-tax channels", () => {
  /**
   * THE $307.80 — The whole reason the §125 CHANNEL EXISTS. `electiveDeferrals` could not
   * express it: a 401(k) deferral is still Social Security and Medicare wages
   * (§3121(v)(1)(A)), so routing Alex's HSA through that field left FICA overstated by SS
   * 223.20 + Medicare 52.20 + Additional Medicare 32.40 on $3,600.
   */
  it("§125 leaves the FICA wage base — the $307.80 on dual-earner, to the cent", () => {
    const base = tax(demoIncome());
    const asDeferral = tax(demoIncome({ electiveDeferrals: 3_600 }));
    const as125 = tax(
      demoIncome({
        section125Deductions: 3_600,
        earners: [
          { w2Wages: 144_000, selfEmploymentIncome: 0, section125Deductions: 3_600 },
          { w2Wages: 129_600, selfEmploymentIncome: 12_000, section125Deductions: 0 },
        ],
      }),
    );
    // Both channels take the same $3,600 out of AGI.
    expect(as125.agi).toBeCloseTo(asDeferral.agi, 6);
    // Only §125 takes it out of FICA.
    expect(asDeferral.ficaTax).toBeCloseTo(base.ficaTax, 6);
    expect(base.ficaTax - as125.ficaTax).toBeCloseTo(307.8, 6);

    expect(as125.additionalMedicareTax).toBeCloseTo(base.additionalMedicareTax - 32.4, 6);
  });

  it("the absolute FICA legs on dual-earner with the §125 reduction: 270,000 of FICA wages", () => {
    const as125 = tax(
      demoIncome({
        section125Deductions: 3_600,
        earners: [
          { w2Wages: 144_000, selfEmploymentIncome: 0, section125Deductions: 3_600 },
          { w2Wages: 129_600, selfEmploymentIncome: 12_000, section125Deductions: 0 },
        ],
      }),
    );
    // Neither earner reaches the wage base, so SS is 6.2% of all 270,000.
    const ss = 270_000 * 0.062;
    const medicare = 270_000 * 0.0145;
    const addl = (270_000 - 250_000) * 0.009;
    expect(ss).toBeCloseTo(16_740, 6);
    expect(medicare).toBeCloseTo(3_915, 6);
    expect(addl).toBeCloseTo(180, 6);
    expect(as125.ficaTax).toBeCloseTo(ss + medicare + addl, 6);
  });

  it("the dual-earner KAT · 15,600 of deductions at the 33.776% marginal stack", () => {
    const earnersWith125 = [
      { w2Wages: 144_000, selfEmploymentIncome: 0, section125Deductions: 3_600 },
      { w2Wages: 129_600, selfEmploymentIncome: 12_000, section125Deductions: 0 },
    ];
    const base = tax(demoIncome({ investmentIncome: 2_851 }));
    const after = tax(
      demoIncome({
        investmentIncome: 2_851,
        electiveDeferrals: 12_000,
        section125Deductions: 3_600,
        earners: earnersWith125,
      }),
    );
    expect(base.agi - after.agi).toBeCloseTo(15_600, 6);
    expect(base.federalIncomeTax - after.federalIncomeTax).toBeCloseTo(15_600 * 0.24, 2);
    // NY 2026's band over 161,550 MFJ is 5.90% (§601(a)(1)(vii)); recapture fully
    // phased in.
    expect(base.stateTax - after.stateTax).toBeCloseTo(15_600 * 0.059, 2);
    expect(base.cityTax - after.cityTax).toBeCloseTo(15_600 * 0.03876, 2);
    expect(base.additionalMedicareTax - after.additionalMedicareTax).toBeCloseTo(32.4, 6);
    // The whole income-tax burden moves by the marginal stack on the deduction.
    expect(base.totalIncomeTaxBurden - after.totalIncomeTaxBurden).toBeCloseTo(
      15_600 * 0.33776 + 32.4,
      1,
    );
  });

  /**
   * NY's conformity base is federal AGI and NYC reads the same resolver, so anything out of
   * AGI is automatically out of both — no addback exists for a 401(k) deferral or a §125
   * exclusion.
   */
  it("NY and NYC conform: a deduction out of AGI is out of both bases", () => {
    const base = tax(demoIncome());
    const after = tax(demoIncome({ electiveDeferrals: 10_000 }));
    expect(base.stateTax - after.stateTax).toBeCloseTo(10_000 * 0.059, 2);
    expect(base.cityTax - after.cityTax).toBeCloseTo(10_000 * 0.03876, 2);
  });

  it("the QBI deduction is unmoved at 2,230.45 — Sam's SE income is untouched", () => {
    const after = tax(demoIncome({ electiveDeferrals: 12_000, section125Deductions: 3_600 }));

    expect(after.qbiDeduction.deduction).toBeCloseTo(2_230.445, 2);
  });

  it("a §125 reduction GROWS that earner's §1402(b) SE room, and only theirs", () => {
    const soleEarner = {
      ...emptyTaxableIncome(),
      w2Wages: 180_000,
      selfEmploymentIncome: 20_000,
      earners: [{ w2Wages: 180_000, selfEmploymentIncome: 20_000, section125Deductions: 0 }],
    } satisfies TaxableIncome;
    const withReduction = {
      ...soleEarner,
      section125Deductions: 10_000,
      earners: [{ w2Wages: 180_000, selfEmploymentIncome: 20_000, section125Deductions: 10_000 }],
    } satisfies TaxableIncome;
    // More room under the wage base → MORE SE Social Security, not less.
    expect(tax(withReduction).selfEmploymentTax).toBeGreaterThan(tax(soleEarner).selfEmploymentTax);
  });

  it("a negative, NaN or absent figure reduces nothing", () => {
    const base = tax(demoIncome());
    for (const bad of [undefined, 0, -5_000, Number.NaN]) {
      expect(tax(demoIncome({ section125Deductions: bad })).agi).toBeCloseTo(base.agi, 6);
      expect(tax(demoIncome({ section125Deductions: bad })).ficaTax).toBeCloseTo(base.ficaTax, 6);
    }
  });

  /**
   * The household total must not lose its FICA effect when the per-earner split is incomplete
   * — the remainder earner carries what the named entries do not.
   */
  it("a PARTIAL earner split keeps the household §125 out of FICA", () => {
    const full = tax(
      demoIncome({
        section125Deductions: 3_600,
        earners: [
          { w2Wages: 144_000, selfEmploymentIncome: 0, section125Deductions: 3_600 },
          { w2Wages: 129_600, selfEmploymentIncome: 12_000, section125Deductions: 0 },
        ],
      }),
    );
    const partial = tax(
      demoIncome({
        section125Deductions: 3_600,
        // Only one earner named; the other 129,600 + 12,000 is the remainder.
        earners: [{ w2Wages: 144_000, selfEmploymentIncome: 0, section125Deductions: 3_600 }],
      }),
    );
    expect(partial.ficaTax).toBeCloseTo(full.ficaTax, 6);
  });
});

/**
 * The cap the standing path did not have.
 *
 * Two defects in one line. `projectPreTaxDeductions` capped only at the earner's annual W-2
 * wages, and its caller loops JOBS — so (a) no §402(g) DOLLAR cap was applied anywhere, and a
 * paced full-year projection could exceed the statutory limit outright (a bonus period
 * carrying an outsized 401(k) line; a mid-year job change where two stubs each pace to a full
 * year), and (b) the wages bound was applied per job, so a two-job earner was bounded twice
 * and the pair could deduct up to twice what the earner is paid.
 *
 * Both over-deduct, so both UNDER-state tax — the opposite direction from this module's
 * `ytd-only` floor and the unsafe one: a household would be assessed on the difference with no
 * warning from us.
 */
describe("capPreTaxDeductionsForEarner — §402(g) per EARNER, across jobs", () => {
  const YEAR = 2026;

  it("the limits ARE the engine's announced table — no second copy in this module", () => {
    expect(electiveDeferralCap("EMPLOYER_PLAN", 44, YEAR, 0.025)).toBe(24_500);
    expect(electiveDeferralCap("EMPLOYER_PLAN", 55, YEAR, 0.025)).toBe(32_500);
    expect(electiveDeferralCap("EMPLOYER_PLAN", 62, YEAR, 0.025)).toBe(35_750);
    // And the cap function reports the very same figure it applied.
    expect(
      capPreTaxDeductionsForEarner({ agiOnly: 0, agiAndFica: 0 }, { ...RIO_CAP, taxYear: YEAR })
        .electiveDeferralLimitUsd,
    ).toBe(24_500);
  });

  /**
   * KAT 1 — One job under the cap: dual-earner's own case, and it must not move. Alex paces to
   * 12,000 of 401(k) + 3,600 of §125 against a 24,500 limit, so neither cap bites and every
   * published dual-earner figure (AGI 272,002.61, burden 69,629.65, totalTax 90,284.65,
   * settle-up −1,662.85) is untouched by this fix. Hand-verified: 12,000 < 24,500, and 15,600
   * < 144,000.
   */
  it("KAT 1 · one job UNDER the cap — Alex's 12,000 is untouched, both flags false", () => {
    const c = capPreTaxDeductionsForEarner({ agiOnly: 12_000, agiAndFica: 3_600 }, RIO_CAP);
    expect(c.agiOnly).toBe(12_000);
    expect(c.agiAndFica).toBe(3_600);
    expect(c.total).toBe(15_600);
    expect(c.cappedAtElectiveDeferralLimit).toBe(false);
    expect(c.cappedAtWages).toBe(false);
  });

  /**
   * KAT 2 — One job over the cap. A bonus period's outsized 401(k) line paces to 30,000 on a
   * 24,500 limit. Hand-verified: deferral 30,000 → 24,500 (cut 5,500); the §125 3,600 is NOT a
   * deferral and is untouched; total 24,500 + 3,600 = 28,100, under the 150,000 of wages, so
   * cap 2 does not bite.
   */
  it("KAT 2 · one job OVER the cap — 30,000 becomes 24,500, and §125 is untouched", () => {
    const c = capPreTaxDeductionsForEarner(
      { agiOnly: 30_000, agiAndFica: 3_600 },
      { annualWages: 150_000, age: 44, taxYear: YEAR },
    );
    expect(c.agiOnly).toBe(24_500);
    expect(c.agiAndFica).toBe(3_600);
    expect(c.total).toBe(28_100);
    expect(c.cappedAtElectiveDeferralLimit).toBe(true);
    expect(c.cappedAtWages).toBe(false);
  });

  /**
   * KAT 3 — Two jobs, each under the cap, jointly over it. The case the old per-job code could
   * not see at all: 15,000 + 15,000 are both comfortably under 24,500 on their own, and
   * §402(g) is a limit on the individual across every plan (§402(g)(1)(A), (g)(3)), so the
   * pair is capped at 24,500 — not 30,000. Hand-verified: 15,000 + 15,000 = 30,000 → 24,500,
   * cut 5,500.
   */
  it("KAT 3 · TWO jobs each under the cap but jointly over — capped once, at 24,500", () => {
    const jobA = { agiOnly: 15_000, agiAndFica: 0 };
    const jobB = { agiOnly: 15_000, agiAndFica: 0 };
    // Each alone is legal — this is why a per-job cap never fires.
    for (const j of [jobA, jobB]) {
      expect(
        capPreTaxDeductionsForEarner(j, { annualWages: 200_000, age: 44, taxYear: YEAR })
          .cappedAtElectiveDeferralLimit,
      ).toBe(false);
    }
    const together = capPreTaxDeductionsForEarner(
      { agiOnly: jobA.agiOnly + jobB.agiOnly, agiAndFica: 0 },
      { annualWages: 200_000, age: 44, taxYear: YEAR },
    );
    expect(together.agiOnly).toBe(24_500);
    expect(together.cappedAtElectiveDeferralLimit).toBe(true);
  });

  /**
   * The catch-up bands, so the age is provably read rather than accepted and dropped. The SAME
   * 30,000 that is capped at 44 is legal at 55 (32,500) and at 62 (35,750).
   */
  it("the age-50 and SECURE 2.0 60–63 catch-up bands are honoured", () => {
    const at = (age: number | null) =>
      capPreTaxDeductionsForEarner(
        { agiOnly: 30_000, agiAndFica: 0 },
        { annualWages: 200_000, age, taxYear: YEAR },
      );
    expect(at(44).agiOnly).toBe(24_500);
    expect(at(55).agiOnly).toBe(30_000);
    expect(at(55).cappedAtElectiveDeferralLimit).toBe(false);
    expect(at(62).agiOnly).toBe(30_000);
    // No birth date → the BASE limit, and the result names which limit it used rather than
    // implying a catch-up nobody verified.
    expect(at(null).agiOnly).toBe(24_500);
    expect(at(null).electiveDeferralLimitUsd).toBe(24_500);
  });

  /**
   * Cap 2, now also per earner. Hand-verified: 10,000 + 10,000 = 20,000 against 15,000 of
   * wages → scale 0.75, so 7,500 each and 15,000 in total. Shared pro rata because both
   * channels come out of the same pay.
   */
  it("the wages bound still applies, once, and is shared pro rata across the channels", () => {
    const c = capPreTaxDeductionsForEarner(
      { agiOnly: 10_000, agiAndFica: 10_000 },
      { annualWages: 15_000, age: 44, taxYear: YEAR },
    );
    expect(c.agiOnly).toBeCloseTo(7_500, 6);
    expect(c.agiAndFica).toBeCloseTo(7_500, 6);
    expect(c.total).toBeCloseTo(15_000, 6);
    expect(c.cappedAtWages).toBe(true);
  });

  it("an unknown earner has no wages to bound, but §402(g) still applies", () => {
    const c = capPreTaxDeductionsForEarner(
      { agiOnly: 40_000, agiAndFica: 5_000 },
      { annualWages: null, age: null, taxYear: YEAR },
    );
    expect(c.agiOnly).toBe(24_500);
    expect(c.cappedAtElectiveDeferralLimit).toBe(true);
    expect(c.cappedAtWages).toBe(false);
  });
});

// ── (d) · the 403(b)/457(b) carry's ACTIVE trigger ───────────────────────────

/**
 * The trigger that fires by itself.
 *
 * The module header carries `403b_employee` / `457b_employee` as keys the parser cannot emit.
 * The original exemption's trigger was "the next key-list change", which may never happen —
 * and until it does, a real public-sector stub's `403(B) TSA` line lands as `other_deduction`,
 * maps to no channel, is not deducted, and that household is over-taxed by its whole annual
 * deferral today. The failure mode is over-taxation, not a missing feature, so the trigger is
 * instrumented: both paystub write paths call this and log loudly.
 */
describe("(d) · unrecognisedRetirementDeferralLines — the carry's live trigger", () => {
  const line = (label: string, canonicalKey = "other_deduction", section = "EMPLOYEE_DEDUCTION") => ({
    section,
    canonicalKey,
    label,
  });

  it("names the real-world labels the parser has no key for", () => {
    for (const label of [
      "403(B) TSA",
      "403b Employee",
      "457(B) DEF COMP",
      "457 Deferred Comp",
      "Tax Sheltered Annuity",
      "TSA CONTRIB",
    ]) {
      expect(unrecognisedRetirementDeferralLines([line(label)]), label).toHaveLength(1);
    }
  });

  /**
   * It goes quiet the moment the parser is fixed — which is what makes it a trigger and not
   * permanent noise. A correctly keyed line maps to `AGI_ONLY`, IS deducted, and must not be
   * reported.
   */
  it("a CORRECTLY keyed 403(b) or 457(b) line does NOT fire", () => {
    expect(PRE_TAX_DEDUCTION_CHANNELS.get("403b_employee")).toBe("AGI_ONLY");
    expect(unrecognisedRetirementDeferralLines([line("403(B) TSA", "403b_employee")])).toEqual([]);
    expect(unrecognisedRetirementDeferralLines([line("457(B) DEF COMP", "457b_employee")])).toEqual(
      [],
    );
  });

  it("does not fire on a 401(k), on an employer line, or on ordinary deductions", () => {
    expect(unrecognisedRetirementDeferralLines([line("401(K) PRETAX", "401k_employee")])).toEqual([]);
    // An EMPLOYER_CONTRIBUTION 403(b) match is employer money — never in Box 1.
    expect(
      unrecognisedRetirementDeferralLines([
        line("403(B) EMPLOYER MATCH", "other_deduction", "EMPLOYER_CONTRIBUTION"),
      ]),
    ).toEqual([]);
    for (const label of ["MEDICAL PPO", "Parking", "Union Dues", "Roth 401(k)", "TSP"]) {
      expect(unrecognisedRetirementDeferralLines([line(label)]), label).toEqual([]);
    }
  });

  it("a line with no label cannot be classified and is not guessed at", () => {
    expect(unrecognisedRetirementDeferralLines([{ ...line("x"), label: null }])).toEqual([]);
  });
});
