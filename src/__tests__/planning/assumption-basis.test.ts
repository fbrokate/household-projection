import { describe, expect, it } from "vitest";
import { resolveStoredAssumptions, type StoredAssumptionColumns } from "../../planning/assumption-resolution.js";
import { DEFAULT_PROJECTION_ASSUMPTIONS } from "../../planning/projection-defaults.js";

const stored: StoredAssumptionColumns = {
  ...DEFAULT_PROJECTION_ASSUMPTIONS,
  retirementSpendingPct: 0.9,
  inflationRate: 0.031,
  returnPosture: null,
  allocationStrategy: null,
  allocationMix: null,
  currentAnnualSpendingOverride: null,
  debtExtraMonthly: null,
  debtOrder: null,
  expenseBasis: null,
} as StoredAssumptionColumns;

describe("basisOf: stored or default, field by field", () => {
  it("no stored row: every field is the default", () => {
    const r = resolveStoredAssumptions(null);
    expect(new Set(Object.values(r.basisOf))).toEqual(new Set(["default"]));
    expect(Object.keys(r.basisOf).sort()).toEqual(Object.keys(r.assumptions).sort());
  });
  it("a stored row: the non-return columns are stored; the return columns under a NAMED posture the household never stated are the posture's default", () => {
    const r = resolveStoredAssumptions(stored);
    expect(r.basisOf.retirementSpendingPct).toBe("stored");
    expect(r.basisOf.inflationRate).toBe("stored");
    expect(r.posture).toBe("EXPECTED");
    expect(r.basisOf.returnUsLargeCap).toBe("default");
  });
  it("a stated posture makes the derived return columns the household's; CUSTOM reads the stored columns themselves", () => {
    expect(resolveStoredAssumptions({ ...stored, returnPosture: "CAUTIOUS" }).basisOf.returnUsLargeCap).toBe("stored");
    expect(resolveStoredAssumptions({ ...stored, returnPosture: "CUSTOM" }).basisOf.returnUsLargeCap).toBe("stored");
  });
  it("a stored row whose column is NULL reads `default` for that field (red: `storedColumn = row != null`)", () => {
    const r = resolveStoredAssumptions({ ...stored, inflationRate: null as unknown as number });
    expect(r.basisOf.inflationRate).toBe("default");
    expect(r.basisOf.retirementSpendingPct).toBe("stored");
  });
  it("an override explored in a URL reads as the household's (they are typing)", () => {
    const r = resolveStoredAssumptions(null, { assumptions: { retirementSpendingPct: 0.75 } });
    expect(r.basisOf.retirementSpendingPct).toBe("stored");
    expect(r.basisOf.inflationRate).toBe("default");
  });
});
