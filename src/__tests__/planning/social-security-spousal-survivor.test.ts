import { describe, expect, it } from "vitest";
import {
  memberBenefitInYear,
  spousalAgeFactor,
  spousalExcessInYear,
  survivorAgeFactor,
  survivorArm,
  survivorBenefitInYear,
  type SocialSecurityRecord,
} from "../../planning/social-security-benefit.js";
import { runProjection } from "../../planning/projection-engine.js";
import { HOUSEHOLD_INPUTS } from "./fixtures/sample-household-inputs.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";

/** Every index 1: inflation 0, real-wage 0, no haircut — the worksheet's convention. */
const FLAT = { inflationRate: 0, realWageDifferential: 0, benefitReduction: 0 } as const;
const rec = (statementMonthly: number, claimingAge: number, ageNow: number, extra: Partial<SocialSecurityRecord> = {}): SocialSecurityRecord => ({
  statementMonthly,
  claimingAge,
  ageNow,
  ...extra,
});
/** The member's monthly check in a year, as the base plan pays it (own + any excess). */
const monthly = (member: SocialSecurityRecord, spouse: SocialSecurityRecord | null, yearIndex: number) =>
  memberBenefitInYear({ member, spouse, yearIndex, ...FLAT }) / 12;

describe("the age factors, against the regulations (20 CFR 404.410(b), (c)(1))", () => {
  it("spousal: 0.65 at 62, 0.8333… at 65, 1 at 67 and never above 1 (no credits, 404.313(e)(2))", () => {
    expect(spousalAgeFactor(62)).toBeCloseTo(0.65, 12);
    expect(spousalAgeFactor(65)).toBeCloseTo(1 - (24 * 25) / 3600, 12);
    expect(spousalAgeFactor(67)).toBe(1);
    expect(spousalAgeFactor(70)).toBe(1);
  });
  it("survivor: 0.715 at 60, 1 at 67 — 19/56 of 1% a month (POMS RS 00615.301)", () => {
    expect(survivorAgeFactor(60)).toBeCloseTo(0.715, 12);
    expect(survivorAgeFactor(62)).toBeCloseTo(1 - (60 * 19) / 5600, 12);
    expect(survivorAgeFactor(67)).toBe(1);
  });
});

describe("spousal — the worked example (full-age monthly dollars, worksheet-hand.md)", () => {
  it("A 2,800 · B 600, both at 67 → B is paid 600 + 800 = 1,400", () => {
    const a = rec(2800, 67, 60);
    const b = rec(600, 67, 60);
    expect(monthly(b, a, 7)).toBeCloseTo(1400, 9);
  });

  it("B claims at 62 with A already claimed → 420 + 520 = 940", () => {
    const a = rec(2800, 67, 65); // claims at index 2
    const b = rec(600, 62, 60); // claims at index 2
    expect(monthly(b, a, 2)).toBeCloseTo(940, 9);
  });

  it("B claims at 70 → 744 + 800 = 1,544 (no credits on the excess)", () => {
    const a = rec(2800, 67, 63);
    const b = rec(600, 70, 60);
    expect(monthly(b, a, 10)).toBeCloseTo(1544, 9);
  });

  it("B claims at 67 in year X, A at 70 in X + 3 → the excess from X + 3, unreduced", () => {
    const a = rec(2800, 70, 63); // claims at index 7
    const b = rec(600, 67, 63); // claims at index 4
    expect([4, 5, 6].map((i) => monthly(b, a, i))).toEqual([600, 600, 600]);
    expect(monthly(b, a, 7)).toBeCloseTo(1400, 9);
  });

  it("B with NO RECORD — only as an explicit answer — is paid 1,400 at 67", () => {
    const a = rec(2800, 67, 60);
    expect(monthly(rec(0, 67, 60, { noRecord: true }), a, 7)).toBeCloseTo(1400, 9);
  });

  it("an UNANSWERED benefit (0, no answer) never mints half the other's check", () => {
    const a = rec(2800, 67, 60);
    expect(monthly(rec(0, 67, 60), a, 7)).toBe(0);
    expect(spousalExcessInYear({ member: rec(0, 67, 60), spouse: a, yearIndex: 7, ...FLAT })).toBe(0);
  });

  it("dual-earner 2,800 / 2,400 → no excess either way (½ × 2,800 = 1,400 < 2,400)", () => {
    const alex = rec(2800, 67, 32);
    const sam = rec(2400, 67, 34);
    for (const i of [33, 35, 50, 63]) {
      expect(spousalExcessInYear({ member: sam, spouse: alex, yearIndex: i, ...FLAT })).toBe(0);
      expect(spousalExcessInYear({ member: alex, spouse: sam, yearIndex: i, ...FLAT })).toBe(0);
    }
  });

  it("own at 62 (420); A files when B is 65 → 800 × 0.8333 = 666.67 → 1,086.67", () => {
    const a = rec(2800, 67, 62); // claims at index 5
    const b = rec(600, 62, 60); // claims at index 2; is 65 at index 5
    expect(monthly(b, a, 3)).toBeCloseTo(420, 9);
    expect(monthly(b, a, 5)).toBeCloseTo(420 + 800 * (1 - (24 * 25) / 3600), 9);
    expect(monthly(b, a, 5)).toBeCloseTo(1086.67, 2);
  });

  it("a member already claiming at the plan start — the stored check is the check, no excess", () => {
    expect(spousalExcessInYear({ member: rec(600, 67, 70), spouse: rec(2800, 67, 60), yearIndex: 10, ...FLAT })).toBe(0);
    expect(spousalExcessInYear({ member: rec(600, 67, 60), spouse: rec(2800, 67, 70), yearIndex: 10, ...FLAT })).toBe(0);
  });
});

describe("survivor — the worked example (the arm, never the base)", () => {
  const surv = (survivor: SocialSecurityRecord, deceased: SocialSecurityRecord, deathYearIndex: number, yearIndex: number) =>
    survivorBenefitInYear({ survivor, deceased, deathYearIndex, yearIndex, ...FLAT }) / 12;

  it("A 2,800 · B 2,400, both claimed at 67; A dies → the household 5,200 → 2,800", () => {
    const a = rec(2800, 67, 60);
    const b = rec(2400, 67, 60);
    expect(monthly(a, b, 9) + monthly(b, a, 9)).toBeCloseTo(5200, 9);
    expect(surv(b, a, 10, 11)).toBeCloseTo(2800, 9);
  });

  it("A claimed at 70 (credits) and dies → B is paid 2,800 × 1.24 = 3,472", () => {
    expect(surv(rec(2400, 67, 60), rec(2800, 70, 60), 12, 13)).toBeCloseTo(3472, 9);
  });

  it("A claimed at 62 (1,960); B's own 1,500; B at or past 67 → min(2,800, max(1,960, 2,310)) = 2,310", () => {
    expect(surv(rec(1500, 67, 60), rec(2800, 62, 60), 10, 11)).toBeCloseTo(2310, 9);
  });

  it("the survivor starts at 60 → 2,800 × 0.715 = 2,002 — a CAP, never a floor", () => {
    // B has no record of their own and starts the survivor benefit at 60 (the earliest,
    // 404.410(c)).
    expect(surv(rec(0, 60, 56), rec(2800, 62, 60), 3, 4)).toBeCloseTo(2002, 9);
  });

  it("A dies at 68 before claiming (planned 70) → the credits earned to death, 2,800 × 1.08 = 3,024", () => {
    expect(surv(rec(2400, 67, 60), rec(2800, 70, 60), 8, 9)).toBeCloseTo(3024, 9);
  });

  it("a deceased ALREADY CLAIMING at the start — the survivor at 62 is reduced too: 2,800 × (1 − 0.285·60/84) = 2,230", () => {
    // Survivor 58 (no record of their own, claims at 62); deceased 68, already claiming 2,800;
    // dies at index 1 → the survivor benefit starts at 62 (index 4). Red by revert: the factor
    // dropped → 2,800.
    expect(surv(rec(0, 62, 58, { noRecord: true }), rec(2800, 67, 68), 1, 4)).toBeCloseTo(2230, 9);
  });

  it("the survivor benefit starts the YEAR AFTER the death — own claim 62, aged 64 at the death → starts at 65, factor 0.9186", () => {
    // Survivor 60 (own 1,000, claims at 62); deceased 60 (2,800, claims at 67) dies at 64 (index 4),
    // before claiming → the PIA. Index 5: the survivor is 65 → 2,800 × (1 − 0.285·24/84) = 2,572.
    // Red by revert: starting in the death year (64) → 2,800 × (1 − 0.285·36/84) = 2,458.
    expect(survivorAgeFactor(65)).toBeCloseTo(0.918571, 6);
    expect(surv(rec(1000, 62, 60), rec(2800, 67, 60), 4, 5)).toBeCloseTo(2800 * (1 - (0.285 * 24) / 84), 9);
    expect(surv(rec(1000, 62, 60), rec(2800, 67, 60), 4, 5)).toBeCloseTo(2572, 6);
  });

  it("through the death year the survivor is paid their own; the smaller check stops after it", () => {
    const a = rec(2800, 67, 60);
    const b = rec(2400, 67, 60);
    const arm = survivorArm({
      members: [{ memberId: "a", ...a }, { memberId: "b", ...b }],
      whoDies: "a",
      deathYear: 2036,
      currentYear: 2026,
      years: 15,
      married: true,
      ...FLAT,
    })!;
    const y2036 = arm.years.find((y) => y.year === 2036)!;
    const y2037 = arm.years.find((y) => y.year === 2037)!;
    expect(y2036.arm).toEqual(y2036.base);
    expect(y2037.arm.deceased).toBe(0);
    expect(y2037.arm.survivor / 12).toBeCloseTo(2800, 9);
    expect(y2037.base.survivor / 12).toBeCloseTo(2400, 9);
  });

  it("one member, or a household that does not file as married → no arm", () => {
    const base = { whoDies: "a", deathYear: 2036, currentYear: 2026, years: 15, ...FLAT };
    expect(survivorArm({ ...base, members: [{ memberId: "a", ...rec(2800, 67, 60) }], married: true })).toBeNull();
    expect(
      survivorArm({ ...base, members: [{ memberId: "a", ...rec(2800, 67, 60) }, { memberId: "b", ...rec(2400, 67, 60) }], married: false }),
    ).toBeNull();
  });
});

describe("the engine's one call site (dual-earner's frozen input, constructed shapes)", () => {
  const demo = HOUSEHOLD_INPUTS["dual-earner"]!.input;
  const married = { ...demo, taxConfig: statedTaxBasis("MARRIED_FILING_JOINTLY", null) };
  const ssOf = (r: ReturnType<typeof runProjection>, year: number, memberId: string) =>
    r.years.find((y) => y.year === year)!.incomeBySource.filter((e) => e.kind === "benefit" && e.memberId === memberId).reduce((s, e) => s + e.amount, 0);

  it("in the engine: dual-earner married, 2,800 / 2,400 — the benefits are the own benefits exactly", () => {
    const withTax = runProjection(married, { currentYear: 2026 });
    const asSingle = runProjection({ ...married, taxConfig: statedTaxBasis("SINGLE", null) }, { currentYear: 2026 });
    for (const year of [2061, 2070, 2084]) {
      for (const id of ["member-alex", "member-sam"]) expect(ssOf(withTax, year, id)).toBe(ssOf(asSingle, year, id));
    }
  });

  it("a married 4:1 couple — Sam at 600 is paid the excess on Alex's record; unmarried, he is not", () => {
    const fourToOne = {
      ...married,
      members: married.members.map((m) => (m.memberId === "member-sam" ? { ...m, ssBenefitMonthly: 600 } : m)),
    };
    const year = 2061; // both past 67 (Alex b. 1994 → 67 in 2061; Sam b. 1992)
    const r = runProjection(fourToOne, { currentYear: 2026 });
    const single = runProjection({ ...fourToOne, taxConfig: statedTaxBasis("SINGLE", null) }, { currentYear: 2026 });
    const alex = fourToOne.members.find((m) => m.memberId === "member-alex")!;
    const sam = fourToOne.members.find((m) => m.memberId === "member-sam")!;
    const common = { yearIndex: year - 2026, inflationRate: fourToOne.assumptions.inflationRate, benefitReduction: fourToOne.assumptions.ssBenefitReduction };
    const own = memberBenefitInYear({ member: rec(600, sam.ssClaimingAge, sam.currentAge!), spouse: null, ...common });
    const withExcess = memberBenefitInYear({
      member: rec(600, sam.ssClaimingAge, sam.currentAge!),
      spouse: rec(alex.ssBenefitMonthly, alex.ssClaimingAge, alex.currentAge!),
      ...common,
    });
    expect(withExcess).toBeGreaterThan(own);
    expect(ssOf(r, year, "member-sam")).toBeCloseTo(withExcess, 6);
    expect(ssOf(single, year, "member-sam")).toBeCloseTo(own, 6);
  });

  it("a counted DIVORCE row ends the excess — Alex at 600 is paid it on Sam's record while married, never after Sam leaves", () => {
    // Sam (2,800) leaves in June 2028 (the row's INCOME_SHARE line); from that year the
    // household files single (`filingStatusForYear`), so Alex's benefit in 2061 is her own
    // alone. Red by revert: the year's filing read without the departures (married every year)
    // → the excess is paid.
    const divorce = {
      name: "Separating",
      type: "DIVORCE",
      milestoneId: "f3-divorce",
      triggerYear: 2028,
      triggerAge: null,
      anchor: "YEAR",
      memberId: "member-sam",
      costLines: [
        { kind: "INCOME_SHARE", label: "INCOME_SHARE", amount: null, share: 0, startsAtYear: 2028, startsAtMonth: 6, runsForMonths: null, priceYear: 2026 },
      ],
    } as unknown as (typeof married.milestones)[number];
    const lowRio = {
      ...married,
      members: married.members.map((m) =>
        m.memberId === "member-alex" ? { ...m, ssBenefitMonthly: 600 } : m.memberId === "member-sam" ? { ...m, ssBenefitMonthly: 2800 } : m,
      ),
    };
    const year = 2061; // Alex (b. 1994) claims at 67
    const alex = lowRio.members.find((m) => m.memberId === "member-alex")!;
    const sam = lowRio.members.find((m) => m.memberId === "member-sam")!;
    const common = { yearIndex: year - 2026, inflationRate: lowRio.assumptions.inflationRate, benefitReduction: lowRio.assumptions.ssBenefitReduction };
    const own = memberBenefitInYear({ member: rec(600, alex.ssClaimingAge, alex.currentAge!), spouse: null, ...common });
    const withExcess = memberBenefitInYear({
      member: rec(600, alex.ssClaimingAge, alex.currentAge!),
      spouse: rec(2800, sam.ssClaimingAge, sam.currentAge!),
      ...common,
    });
    expect(withExcess).toBeGreaterThan(own);
    expect(ssOf(runProjection(lowRio, { currentYear: 2026 }), year, "member-alex")).toBeCloseTo(withExcess, 6);
    const divorced = runProjection({ ...lowRio, milestones: [...lowRio.milestones, divorce] }, { currentYear: 2026 });
    expect(ssOf(divorced, year, "member-alex")).toBeCloseTo(own, 6);
  });

  it("the base plan never carries a death — both members are paid in every year to the plan's end", () => {
    const r = runProjection(married, { currentYear: 2026 });
    const last = r.years[r.years.length - 1]!.year;
    for (let year = 2061; year <= last; year++) {
      expect(ssOf(r, year, "member-alex"), `Alex ${year}`).toBeGreaterThan(0);
      expect(ssOf(r, year, "member-sam"), `Sam ${year}`).toBeGreaterThan(0);
    }
  });
});
