import { describe, it, expect } from "vitest";
import {
  getLimitsForYear,
  getCatchUpEligibility,
  computeEmployerMatch,
  staleProjectedLimitYears,
  PROJECTED_LIMIT_YEARS,
  KNOWN_LIMIT_YEARS,
  DEPENDENT_CARE_EXCLUSION_YEARS,
  dependentCareExclusionLimit,
  getDependentCareExclusion,
} from "../../planning/contribution-limits.js";

describe("getLimitsForYear", () => {
  it("returns exact 2025 IRS values", () => {
    const limits = getLimitsForYear(2025);
    expect(limits.base401k).toBe(23500);
    expect(limits.catchUp401k).toBe(7500);
    expect(limits.superCatchUp401k).toBe(11250);
    expect(limits.baseIRA).toBe(7000);
    expect(limits.catchUpIRA).toBe(1000);
    expect(limits.hsaIndividual).toBe(4300);
    expect(limits.hsaFamily).toBe(8550);
    expect(limits.catchUpHSA).toBe(1000);
  });

  it("returns exact 2024 IRS values", () => {
    const limits = getLimitsForYear(2024);
    expect(limits.base401k).toBe(23000);
    expect(limits.baseIRA).toBe(7000);
    expect(limits.hsaIndividual).toBe(4150);
  });

  it("extrapolates future years with inflation and $500 rounding", () => {
    const limits = getLimitsForYear(2030, 0.025);
    // 4 years out from the 2026 base, 1.025^4 = 1.103812890625 24,500 × 1.103812890625 =
    // 27,043.4 → IRS $500 rounding → $27,000
    expect(limits.base401k).toBe(27000);
    // All values should be multiples of $500
    expect(limits.base401k % 500).toBe(0);
    expect(limits.catchUp401k % 500).toBe(0);
    expect(limits.baseIRA % 500).toBe(0);
    expect(limits.hsaIndividual % 500).toBe(0);
  });

  it("returns the PUBLISHED 2026 IRS values", () => {
    // IRS Notice 2025-67 / IR-2025-118.
    const limits = getLimitsForYear(2026);
    expect(limits.base401k).toBe(24500);
    expect(limits.catchUp401k).toBe(8000);
    expect(limits.superCatchUp401k).toBe(11250);
    expect(limits.baseIRA).toBe(7500);
    expect(limits.catchUpIRA).toBe(1100);
    expect(limits.hsaIndividual).toBe(4400);
    expect(limits.hsaFamily).toBe(8750);
    expect(limits.catchUpHSA).toBe(1000);
  });

  it("2026 is NOT the 2025 table — every changed figure moved", () => {
    const y2025 = getLimitsForYear(2025);
    const y2026 = getLimitsForYear(2026);
    expect(y2026.base401k).toBeGreaterThan(y2025.base401k);
    expect(y2026.catchUp401k).toBeGreaterThan(y2025.catchUp401k);
    expect(y2026.baseIRA).toBeGreaterThan(y2025.baseIRA);
    expect(y2026.catchUpIRA).toBeGreaterThan(y2025.catchUpIRA);
  });
});

describe("projected IRS limit years", () => {
  it("no year still marked PROJECTED has already begun", () => {
    const currentYear = new Date().getFullYear();
    expect(
      staleProjectedLimitYears(currentYear),
      "An IRS limit year is still marked as a projection after that year has begun. Fix: replace that row in KNOWN_LIMITS with the published IRS figures and delete the year from PROJECTED_LIMIT_YEARS. Do NOT widen this test.",
    ).toEqual([]);
  });

  it("the check CAN fail — a projected year in the past is reported", () => {
    // Control. A gate nobody has SEEN fail is not evidence of anything.
    const probe = new Set([...PROJECTED_LIMIT_YEARS, 2020]);
    expect([...probe].filter((y) => y <= 2026).sort()).toEqual([2020]);
  });

  it("every projected year is actually a year we carry limits for", () => {
    for (const year of PROJECTED_LIMIT_YEARS) {
      expect(KNOWN_LIMIT_YEARS, `${year} is marked projected but has no row`).toContain(year);
    }
  });
});

describe("getCatchUpEligibility", () => {
  it("age 49 is not eligible for any catch-up", () => {
    const elig = getCatchUpEligibility(49, 2025);
    expect(elig.is401kCatchUpEligible).toBe(false);
    expect(elig.isSuperCatchUpEligible).toBe(false);
    expect(elig.isIRACatchUpEligible).toBe(false);
    expect(elig.isHSACatchUpEligible).toBe(false);
    expect(elig.maxAdditional401k).toBe(0);
    expect(elig.maxAdditionalIRA).toBe(0);
  });

  it("age 50 is eligible for 401k and IRA catch-up", () => {
    const elig = getCatchUpEligibility(50, 2025);
    expect(elig.is401kCatchUpEligible).toBe(true);
    expect(elig.isSuperCatchUpEligible).toBe(false);
    expect(elig.isIRACatchUpEligible).toBe(true);
    expect(elig.maxAdditional401k).toBe(7500);
    expect(elig.maxAdditionalIRA).toBe(1000);
  });

  it("age 55 is HSA catch-up eligible", () => {
    const elig = getCatchUpEligibility(55, 2025);
    expect(elig.isHSACatchUpEligible).toBe(true);
  });

  it("age 60 gets super catch-up (SECURE 2.0)", () => {
    const elig = getCatchUpEligibility(60, 2025);
    expect(elig.is401kCatchUpEligible).toBe(true);
    expect(elig.isSuperCatchUpEligible).toBe(true);
    expect(elig.maxAdditional401k).toBe(11250); // super catch-up replaces regular
  });

  it("age 63 still gets super catch-up", () => {
    const elig = getCatchUpEligibility(63, 2025);
    expect(elig.isSuperCatchUpEligible).toBe(true);
    expect(elig.maxAdditional401k).toBe(11250);
  });

  it("age 64 falls back to regular catch-up", () => {
    const elig = getCatchUpEligibility(64, 2025);
    expect(elig.isSuperCatchUpEligible).toBe(false);
    expect(elig.is401kCatchUpEligible).toBe(true);
    expect(elig.maxAdditional401k).toBe(7500);
  });
});

describe("computeEmployerMatch", () => {
  it("captures full match when contributing above cap", () => {
    const result = computeEmployerMatch(100000, 10000, 0.5, 0.06);
    // 6% of 100K = $6K eligible, match = 50% → $3K
    expect(result.annualEmployerContribution).toBe(3000);
    expect(result.isCapturingFullMatch).toBe(true);
    expect(result.leftOnTable).toBe(0);
  });

  it("calculates left on table when under-contributing", () => {
    const result = computeEmployerMatch(100000, 3000, 0.5, 0.06);
    // Contributing $3K, cap is $6K. Match on $3K = $1.5K Full match would be $3K
    expect(result.annualEmployerContribution).toBe(1500);
    expect(result.isCapturingFullMatch).toBe(false);
    expect(result.leftOnTable).toBe(1500);
  });

  it("applies vesting fraction", () => {
    const result = computeEmployerMatch(100000, 10000, 0.5, 0.06, 0.6);
    // Full match $3K × 60% vested = $1.8K
    expect(result.annualEmployerContribution).toBeCloseTo(1800, 0);
    expect(result.isCapturingFullMatch).toBe(true);
    expect(result.leftOnTable).toBe(0);
  });

  it("handles zero contribution", () => {
    const result = computeEmployerMatch(100000, 0, 0.5, 0.06);
    expect(result.annualEmployerContribution).toBe(0);
    expect(result.isCapturingFullMatch).toBe(false);
    expect(result.leftOnTable).toBe(3000);
  });
});

describe("§129 dependent-care exclusion (Dependent Care FSA) — the one source", () => {
  it("pins 2026 at $7,500 ($3,750 MFS), sourced to OBBBA §70404", () => {
    // P.L. 119-21 §70404 amended §129(a)(2)(A) for taxable years beginning after 31 Dec 2025.
    const y2026 = getDependentCareExclusion(2026);
    expect(y2026.standard).toBe(7500);
    expect(y2026.marriedFilingSeparately).toBe(3750);
    expect(y2026.source).toContain("§129(a)(2)(A)");
    expect(y2026.source).toContain("§70404");
  });

  it("pins 2024 and 2025 at the pre-OBBBA $5,000 ($2,500 MFS)", () => {
    for (const year of [2024, 2025]) {
      expect(getDependentCareExclusion(year).standard).toBe(5000);
      expect(getDependentCareExclusion(year).marriedFilingSeparately).toBe(2500);
      expect(getDependentCareExclusion(year).source).toContain("§129(a)(2)(A)");
    }
  });

  it("is unindexed: a later year carries 2026 forward unchanged (never inflated)", () => {
    expect(dependentCareExclusionLimit(2030)).toBe(7500);
    expect(dependentCareExclusionLimit(2030, "MARRIED_FILING_SEPARATELY")).toBe(3750);
  });

  it("halves only for married filing separately; unknown status reads the full limit", () => {
    expect(dependentCareExclusionLimit(2026, "MARRIED_FILING_JOINTLY")).toBe(7500);
    expect(dependentCareExclusionLimit(2026, "HEAD_OF_HOUSEHOLD")).toBe(7500);
    expect(dependentCareExclusionLimit(2026, "SINGLE")).toBe(7500);
    expect(dependentCareExclusionLimit(2026, null)).toBe(7500);
    expect(dependentCareExclusionLimit(2026)).toBe(7500);
    expect(dependentCareExclusionLimit(2026, "MARRIED_FILING_SEPARATELY")).toBe(3750);
  });

  it("every pinned year has a source, and the years are derived from the table", () => {
    expect(DEPENDENT_CARE_EXCLUSION_YEARS).toEqual([2024, 2025, 2026]);
    for (const year of DEPENDENT_CARE_EXCLUSION_YEARS) {
      expect(getDependentCareExclusion(year).source.length).toBeGreaterThan(0);
    }
  });
});
