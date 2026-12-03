/** IRC §6654 SAFE HARBOR — AUTHORITY KATs */

import { describe, it, expect } from "vitest";
import {
  evaluateSafeHarbor,
  computeSafeHarborAmount,
  isShockOnlyShortfall,
  SECTION_6654_DE_MINIMIS_USD,
  SECTION_6654_HIGH_AGI_EDGE_USD,
  SECTION_6654_HIGH_AGI_EDGE_MFS_USD,
} from "../../tax/estimated-payments.js";

describe("IRC §6654 — the three independent escapes", () => {
  /** KAT 1 — passes the $1,000 de minimis ONLY. */
  it("KAT 1 — de minimis alone protects, even with both harbors failing", () => {
    const e = evaluateSafeHarbor({
      projectedFederalTax: 5_000,
      projectedFederalPayments: 4_100,
      priorYearFederalTax: 6_000,
      priorYearAGI: 80_000,
    });

    expect(e.federalBalanceDue).toBe(900);
    expect(e.deMinimis.passes).toBe(true);
    expect(e.deMinimis.thresholdUsd).toBe(1_000);
    expect(e.currentYearLeg).toEqual({ passes: false, requiredPayments: 4_500 });
    expect(e.priorYearLeg.requiredPayments).toBe(6_000);
    expect(e.priorYearLeg.passes).toBe(false);
    expect(e.priorYearLeg.method).toBe("100_percent");
    expect(e.minimumPaymentsToProtect).toBe(4_500);
    expect(e.verdict).toBe("protected");
  });

  it("KAT 2 — the 90% leg runs against CURRENT-year tax, not the prior year", () => {
    const e = evaluateSafeHarbor({
      projectedFederalTax: 40_000,
      projectedFederalPayments: 36_500,
      priorYearFederalTax: 38_000,
      priorYearAGI: 100_000,
    });

    expect(e.federalBalanceDue).toBe(3_500);
    expect(e.deMinimis.passes).toBe(false);
    expect(e.currentYearLeg.requiredPayments).toBe(36_000); // 0.90 × CURRENT 40,000
    expect(e.currentYearLeg.requiredPayments).not.toBe(34_200); // 0.90 × PRIOR 38,000
    expect(e.currentYearLeg.passes).toBe(true);
    expect(e.priorYearLeg.passes).toBe(false);
    expect(e.minimumPaymentsToProtect).toBe(36_000);
    expect(e.verdict).toBe("protected");
  });

  it("KAT 3 — the prior-year harbor alone protects an income-spike household", () => {
    const e = evaluateSafeHarbor({
      projectedFederalTax: 60_000,
      projectedFederalPayments: 30_000,
      priorYearFederalTax: 28_000,
      priorYearAGI: 140_000,
    });

    expect(e.federalBalanceDue).toBe(30_000);
    expect(e.deMinimis.passes).toBe(false);
    expect(e.currentYearLeg).toEqual({ passes: false, requiredPayments: 54_000 });
    expect(e.priorYearLeg).toEqual({
      evaluable: true,
      passes: true,
      requiredPayments: 28_000,
      method: "100_percent",
      agiKnown: true,
    });
    expect(e.minimumPaymentsToProtect).toBe(28_000);
    expect(e.verdict).toBe("protected");

    // The old shape, reproduced, to pin the size of the correction.
    const oldThreshold = 28_000 * 0.9;
    expect(e.federalBalanceDue > oldThreshold).toBe(true); // old ⇒ "penalty-risk"
    expect(e.verdict).not.toBe("exposed"); // new ⇒ no penalty claim
  });

  /**
   * KAT 4 — the 110% variant above the AGI edge. Identical to KAT 3 except prior-year AGI, so
   * the multiplier is the ONLY thing that moves.
   */
  it("KAT 4 — 110% applies above the $150,000 prior-year AGI edge", () => {
    const e = evaluateSafeHarbor({
      projectedFederalTax: 60_000,
      projectedFederalPayments: 30_000,
      priorYearFederalTax: 28_000,
      priorYearAGI: 160_000,
    });

    expect(e.priorYearLeg.method).toBe("110_percent");
    expect(e.priorYearLeg.requiredPayments).toBe(30_800); // 1.10 × 28,000
    expect(e.priorYearLeg.passes).toBe(false);
    expect(e.minimumPaymentsToProtect).toBe(30_800);
    expect(e.verdict).toBe("exposed");

    const atEdge = computeSafeHarborAmount({
      priorYearTax: 28_000,
      priorYearAGI: SECTION_6654_HIGH_AGI_EDGE_USD,
    });
    expect(atEdge).toEqual({ amount: 28_000, method: "100_percent", agiKnown: true });
  });

  /** KAT 4b — married-filing-separately halves the edge to $75,000 (§6654(d)(1)(C)(i)). */
  it("KAT 4b — the MFS edge is $75,000 and flips the same household", () => {
    const base = {
      projectedFederalTax: 60_000,
      projectedFederalPayments: 30_000,
      priorYearFederalTax: 28_000,
      priorYearAGI: 140_000,
    };

    expect(SECTION_6654_HIGH_AGI_EDGE_MFS_USD).toBe(75_000);

    const single = evaluateSafeHarbor({ ...base, priorYearFilingStatus: "SINGLE" });
    expect(single.priorYearLeg.method).toBe("100_percent");
    expect(single.verdict).toBe("protected");

    const mfs = evaluateSafeHarbor({
      ...base,
      priorYearFilingStatus: "MARRIED_FILING_SEPARATELY",
    });
    expect(mfs.priorYearLeg.method).toBe("110_percent");
    expect(mfs.priorYearLeg.requiredPayments).toBe(30_800);
    expect(mfs.verdict).toBe("exposed");
  });

  /** KAT 5 — fails all three. THE ONLY penalty case. */
  it("KAT 5 — exposed only when all three escapes fail", () => {
    const e = evaluateSafeHarbor({
      projectedFederalTax: 30_000,
      projectedFederalPayments: 20_000,
      priorYearFederalTax: 25_000,
      priorYearAGI: 90_000,
    });

    expect(e.federalBalanceDue).toBe(10_000);
    expect(e.deMinimis.passes).toBe(false);
    expect(e.currentYearLeg).toEqual({ passes: false, requiredPayments: 27_000 });
    expect(e.priorYearLeg.passes).toBe(false);
    expect(e.priorYearLeg.requiredPayments).toBe(25_000);
    expect(e.minimumPaymentsToProtect).toBe(25_000);
    expect(e.verdict).toBe("exposed");

    // Paying the floor exactly is enough — the comparison is ≥, not >.
    const atFloor = evaluateSafeHarbor({
      projectedFederalTax: 30_000,
      projectedFederalPayments: 25_000,
      priorYearFederalTax: 25_000,
      priorYearAGI: 90_000,
    });
    expect(atFloor.priorYearLeg.passes).toBe(true);
    expect(atFloor.verdict).toBe("protected");
  });
});

describe("IRC §6654 — missing prior-year data must never fire the penalty", () => {
  /**
   * KAT 6 — no prior-year return. Same failing facts as KAT 5.
   *
   * We cannot PROVE the prior-year harbor fails, and the households missing a prior return are
   * disproportionately the ones whose income moved sharply — exactly the population that
   * harbor exists to shield. Firing here would systematically hit the protected class.
   */
  it("KAT 6 — no prior-year data yields `indeterminate`, never `exposed`", () => {
    const e = evaluateSafeHarbor({
      projectedFederalTax: 30_000,
      projectedFederalPayments: 20_000,
      priorYearFederalTax: null,
      priorYearAGI: null,
    });

    expect(e.deMinimis.passes).toBe(false);
    expect(e.currentYearLeg.passes).toBe(false);
    expect(e.priorYearLeg).toEqual({
      evaluable: false,
      passes: false,
      requiredPayments: null,
      method: null,
      agiKnown: false,
    });
    expect(e.minimumPaymentsToProtect).toBe(27_000);
    expect(e.verdict).toBe("indeterminate");
    expect(e.verdict).not.toBe("exposed");
  });

  /** A $0 / negative prior-year tax is absent data, not a harbor everyone clears. */
  it("KAT 6b — a zero prior-year tax is treated as unavailable, not as a $0 harbor", () => {
    const e = evaluateSafeHarbor({
      projectedFederalTax: 30_000,
      projectedFederalPayments: 20_000,
      priorYearFederalTax: 0,
      priorYearAGI: 90_000,
    });

    expect(e.priorYearLeg.evaluable).toBe(false);
    expect(e.verdict).toBe("indeterminate");
  });

  /**
   * KAT 6c — prior-year tax known, AGI unknown, and failure is still PROVABLE.
   *
   *   assumed floor = round(1.00 × 25,000) = 25,000 (the LOWER of 100%/110%)
   *   20,000 < 25,000 → fails the 100% floor, so it fails the 27,500 floor too.
   *   Failure is certain regardless of which multiplier applies → exposed.
   */
  it("KAT 6c — unknown AGI still proves failure when payments are below the 100% floor", () => {
    const e = evaluateSafeHarbor({
      projectedFederalTax: 30_000,
      projectedFederalPayments: 20_000,
      priorYearFederalTax: 25_000,
      priorYearAGI: null,
    });

    expect(e.priorYearLeg.evaluable).toBe(true);
    expect(e.priorYearLeg.agiKnown).toBe(false);
    expect(e.priorYearLeg.method).toBeNull();
    expect(e.priorYearLeg.requiredPayments).toBe(25_000);
    expect(e.verdict).toBe("exposed");
  });

  /**
   * KAT 6d — unknown AGI, payments clear the assumed 100% floor. Failure is NOT provable (at
   * 110% the floor would be 27,500 and this would fail), so we stay silent.
   */
  it("KAT 6d — unknown AGI clearing the 100% floor stays silent (no penalty claim)", () => {
    const e = evaluateSafeHarbor({
      projectedFederalTax: 30_000,
      projectedFederalPayments: 26_000,
      priorYearFederalTax: 25_000,
      priorYearAGI: null,
    });

    expect(e.priorYearLeg.requiredPayments).toBe(25_000);
    expect(e.priorYearLeg.passes).toBe(true);
    expect(e.verdict).toBe("protected");
    // At 110% the floor would have been 27,500 and this would have failed.
    expect(26_000 < Math.round(25_000 * 1.1)).toBe(true);
  });
});

describe("IRC §6654 is FEDERAL — a total-burden figure gives the wrong verdict", () => {
  /**
   * KAT 7 — one household, two bases.
   *
   * A state-tax household: federal tax 20,000 with 19,000 federal payments; add 10,000 of
   * state tax and 6,000 of state withholding and the TOTAL settle-up is 30,000 of tax against
   * 25,000 of payments.
   */
  it("KAT 7 — the same household is protected federally and 'exposed' on the total", () => {
    const priorYear = { priorYearFederalTax: 26_000, priorYearAGI: 120_000 };

    const federal = evaluateSafeHarbor({
      projectedFederalTax: 20_000,
      projectedFederalPayments: 19_000,
      ...priorYear,
    });
    expect(federal.federalBalanceDue).toBe(1_000);
    expect(federal.deMinimis.passes).toBe(false); // 1,000 is NOT < 1,000
    expect(federal.currentYearLeg).toEqual({ passes: true, requiredPayments: 18_000 });
    expect(federal.verdict).toBe("protected");

    const onTotalBurden = evaluateSafeHarbor({
      projectedFederalTax: 30_000, // 20,000 federal + 10,000 state — WRONG input
      projectedFederalPayments: 25_000, // 19,000 federal + 6,000 state — WRONG input
      ...priorYear,
    });
    expect(onTotalBurden.currentYearLeg.requiredPayments).toBe(27_000);
    expect(onTotalBurden.verdict).toBe("exposed");

    expect(federal.verdict).not.toBe(onTotalBurden.verdict);
  });
});

describe("shock-only band — large bill, no penalty claim", () => {
  /** KAT 8 — safe-harboured but facing a real April shock. */
  const shock = evaluateSafeHarbor({
    projectedFederalTax: 45_000,
    projectedFederalPayments: 40_000,
    priorYearFederalTax: 38_000,
    priorYearAGI: 100_000,
  });

  it("KAT 8 — a shock-magnitude shortfall can be fully safe-harboured", () => {
    expect(shock.federalBalanceDue).toBe(5_000);
    expect(shock.currentYearLeg.requiredPayments).toBe(40_500);
    expect(shock.currentYearLeg.passes).toBe(false);
    expect(shock.priorYearLeg.requiredPayments).toBe(38_000);
    expect(shock.priorYearLeg.passes).toBe(true);
    expect(shock.verdict).toBe("protected");
    expect(isShockOnlyShortfall(shock)).toBe(true);

    expect(shock.verdict).not.toBe("exposed");
  });

  it("KAT 8b — the shock band needs BOTH the dollar floor and the 10% leg", () => {
    const modest = evaluateSafeHarbor({
      projectedFederalTax: 45_000,
      projectedFederalPayments: 42_000,
      priorYearFederalTax: 38_000,
      priorYearAGI: 100_000,
    });

    expect(modest.federalBalanceDue).toBe(3_000);
    expect(modest.verdict).toBe("protected");
    expect(isShockOnlyShortfall(modest)).toBe(false); // 3,000 < 4,500
  });
});

describe("§6654 evaluator — edge cases", () => {
  it("a zero federal liability is protected by the de minimis, not by a divide-by-zero", () => {
    const e = evaluateSafeHarbor({
      projectedFederalTax: 0,
      projectedFederalPayments: 0,
      priorYearFederalTax: null,
      priorYearAGI: null,
    });
    expect(e.federalBalanceDue).toBe(0);
    expect(e.currentYearLeg.requiredPayments).toBe(0);
    expect(e.currentYearLeg.passes).toBe(true);
    expect(e.verdict).toBe("protected");
    expect(Number.isFinite(e.minimumPaymentsToProtect)).toBe(true);
  });

  it("a refund position is protected and reports a negative balance due", () => {
    const e = evaluateSafeHarbor({
      projectedFederalTax: 20_000,
      projectedFederalPayments: 24_000,
      priorYearFederalTax: 19_000,
      priorYearAGI: 90_000,
    });
    expect(e.federalBalanceDue).toBe(-4_000); // refund of 4,000
    expect(e.deMinimis.passes).toBe(true);
    expect(e.verdict).toBe("protected");
    expect(isShockOnlyShortfall(e)).toBe(false);
  });

  it("the de minimis boundary is exclusive at exactly $1,000", () => {
    const at = evaluateSafeHarbor({
      projectedFederalTax: 10_000,
      projectedFederalPayments: 9_000, // balance due exactly 1,000
      priorYearFederalTax: 12_000,
      priorYearAGI: 90_000,
    });
    expect(at.federalBalanceDue).toBe(SECTION_6654_DE_MINIMIS_USD);
    expect(at.deMinimis.passes).toBe(false);

    expect(at.currentYearLeg.passes).toBe(true);
    expect(at.verdict).toBe("protected");

    const justUnder = evaluateSafeHarbor({
      projectedFederalTax: 10_000,
      projectedFederalPayments: 9_000.01,
      priorYearFederalTax: 12_000,
      priorYearAGI: 90_000,
    });
    expect(justUnder.deMinimis.passes).toBe(true);
  });
});
