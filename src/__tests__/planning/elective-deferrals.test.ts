import { describe, it, expect } from "vitest";
import {
  allocateElectiveDeferral,
  deferredPlanKindFor,
  electiveDeferralCap,
  wageBasisForProvenance,
  type DeferralEarner,
} from "../../planning/elective-deferrals.js";

const earner = (memberId: string, w2Wages: number, over: Partial<DeferralEarner> = {}): DeferralEarner => ({
  memberId,
  age: 40,
  w2Wages,
  grossW2Wages: w2Wages,
  ...over,
});

describe("deferredPlanKindFor — the account's name is the only signal", () => {
  it.each([
    ["Taylor IRA", "IRA"],
    ["Rollover IRA", "IRA"],
    ["SEP-IRA", "IRA"],
    ["Alex 401k", "EMPLOYER_PLAN"],
    ["Robin 401k", "EMPLOYER_PLAN"],
    ["403(b)", "EMPLOYER_PLAN"],
    ["Miracle Fund", "EMPLOYER_PLAN"], // "IRA" inside a word is not an IRA
  ])("%s → %s", (name, kind) => {
    expect(deferredPlanKindFor(name)).toBe(kind);
  });
});

describe("wageBasisForProvenance", () => {
  it("a tax return's wages are Box 1; everything else is gross", () => {
    expect(wageBasisForProvenance("TAX_RETURN")).toBe("BOX1");
    expect(wageBasisForProvenance("PAYSTUB")).toBe("GROSS");
    expect(wageBasisForProvenance("MANUAL")).toBe("GROSS");
    expect(wageBasisForProvenance(null)).toBe("GROSS");
  });
});

describe("electiveDeferralCap — 2026, IRS Notice 2025-67", () => {
  it("§402(g) and §219 with their catch-ups", () => {
    expect(electiveDeferralCap("EMPLOYER_PLAN", 40, 2026, 0.03)).toBe(24_500);
    expect(electiveDeferralCap("EMPLOYER_PLAN", 55, 2026, 0.03)).toBe(32_500);
    expect(electiveDeferralCap("EMPLOYER_PLAN", 62, 2026, 0.03)).toBe(35_750);
    expect(electiveDeferralCap("IRA", 40, 2026, 0.03)).toBe(7_500);
    expect(electiveDeferralCap("IRA", 55, 2026, 0.03)).toBe(8_600);
    expect(electiveDeferralCap("EMPLOYER_PLAN", null, 2026, 0.03)).toBe(24_500);
  });
});

describe("allocateElectiveDeferral", () => {
  it("attributes an owned holding to its owner, capped, and overflows the rest", () => {
    const a = allocateElectiveDeferral(
      31_958,
      [{ ownerId: "alex", planKind: "EMPLOYER_PLAN", balance: 150_000 }],
      [earner("alex", 144_000), earner("sam", 129_600)],
      2026,
      0.03,
    );

    expect(a.landedDeferred).toBe(24_500);
    expect(a.deductible).toBe(24_500);
    expect(a.overflowToTaxable).toBeCloseTo(7_458, 6);
  });

  it("splits a JOINT holding across W-2 earners by wages", () => {
    const a = allocateElectiveDeferral(
      9_000,
      [{ ownerId: null, planKind: "EMPLOYER_PLAN", balance: 1 }],
      [earner("a", 100_000), earner("b", 50_000), earner("c", 0)],
      2026,
      0.03,
    );
    expect(a.landedDeferred).toBeCloseTo(9_000, 9);
    expect(a.overflowToTaxable).toBeCloseTo(0, 9);
  });

  it("with no holdings named, treats the pool as a joint employer plan", () => {
    const a = allocateElectiveDeferral(60_000, undefined, [earner("a", 100_000), earner("b", 100_000)], 2026, 0.03);
    expect(a.landedDeferred).toBe(49_000);
    expect(a.overflowToTaxable).toBe(11_000);
  });

  it("no W-2 wages anywhere → nothing deferred", () => {
    const a = allocateElectiveDeferral(10_000, undefined, [earner("a", 0)], 2026, 0.03);
    expect(a).toEqual({ landedDeferred: 0, deductible: 0, overflowToTaxable: 10_000 });
  });

  it("Box 1 wages land the deferral and deduct none of it; an IRA is deducted either way", () => {
    const box1 = [earner("a", 100_000, { grossW2Wages: 0 })];
    const plan = allocateElectiveDeferral(5_000, [{ ownerId: "a", planKind: "EMPLOYER_PLAN", balance: 1 }], box1, 2026, 0.03);
    expect(plan).toEqual({ landedDeferred: 5_000, deductible: 0, overflowToTaxable: 0, landedByEarner: [{ plan: 5_000, ira: 0 }] });
    const ira = allocateElectiveDeferral(5_000, [{ ownerId: "a", planKind: "IRA", balance: 1 }], box1, 2026, 0.03);
    expect(ira).toEqual({ landedDeferred: 5_000, deductible: 5_000, overflowToTaxable: 0, landedByEarner: [{ plan: 0, ira: 5_000 }] });
  });

  it("never defers more than the member's wages", () => {
    const a = allocateElectiveDeferral(20_000, [{ ownerId: "a", planKind: "EMPLOYER_PLAN", balance: 1 }], [earner("a", 12_000)], 2026, 0.03);
    expect(a.landedDeferred).toBe(12_000);
    expect(a.overflowToTaxable).toBe(8_000);
  });

  it("never puts more into an IRA than the member's wages — landed, deducted and overflow", () => {
    const a = allocateElectiveDeferral(10_000, [{ ownerId: "a", planKind: "IRA", balance: 1 }], [earner("a", 3_000)], 2026, 0.03);
    expect(a).toEqual({ landedDeferred: 3_000, deductible: 3_000, overflowToTaxable: 7_000, landedByEarner: [{ plan: 0, ira: 3_000 }] });
  });
});
